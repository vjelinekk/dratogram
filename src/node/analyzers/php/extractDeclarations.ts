import path from 'node:path';
import type Parser from 'web-tree-sitter';
import type { Visibility } from '../../../core/model/index.js';
import {
    allocateUniqueId,
    buildQualifiedId,
    sanitizeDslText,
    sanitizeIdentSegment,
} from '../sanitize.js';
import type { AnalyzedProperty } from '../types.js';
import type { ExtractedPhpEntry, MemberExtractionContext } from './types.js';

export const PHP_CLASS_LIKE_NODE_TYPES = new Set([
    'class_declaration',
    'interface_declaration',
    'trait_declaration',
    'enum_declaration',
]);

/** Remove leading and trailing backslashes from a PHP namespace or FQN string. */
export function stripNamespaceSlashes(raw: string): string {
    return raw.trim().replace(/^\\+|\\+$/g, '');
}

/** Extract the bare variable identifier (without leading `$`) from a PHP variable node. */
export function extractVarName(varNode: Parser.SyntaxNode): string {
    const nameChild =
        varNode.childForFieldName('name') ?? varNode.namedChildren.find((c) => c.type === 'name');
    if (nameChild) return nameChild.text;
    return varNode.text.replace(/^\$+/, '');
}

function extractVisibility(node: Parser.SyntaxNode): Visibility {
    for (const child of node.namedChildren) {
        if (child.type === 'visibility_modifier') {
            const mod = child.text.trim().toLowerCase();
            if (mod === 'private') return '-';
            if (mod === 'protected') return '#';
            return '+';
        }
    }
    return '+';
}

function hasStaticModifier(node: Parser.SyntaxNode): boolean {
    return node.namedChildren.some((child) => child.type === 'static_modifier');
}

function hasInjectAttribute(node: Parser.SyntaxNode): boolean {
    const attrList = node.childForFieldName('attributes');
    if (!attrList) return false;
    for (const attr of attrList.descendantsOfType('attribute')) {
        const nameNode = attr.namedChildren.find(
            (c) => c.type === 'name' || c.type === 'qualified_name',
        );
        if (!nameNode) continue;
        const segments = stripNamespaceSlashes(nameNode.text).split('\\');
        if (segments[segments.length - 1]?.toLowerCase() === 'inject') {
            return true;
        }
    }
    return false;
}

function collectTypeRefs(typeNode: Parser.SyntaxNode | null): string[] {
    if (!typeNode) return [];
    const refs: string[] = [];
    for (const named of typeNode.descendantsOfType('named_type')) {
        const raw = named.text.trim();
        if (raw.length > 0) refs.push(raw);
    }
    if (typeNode.type === 'named_type' && refs.length === 0) {
        const raw = typeNode.text.trim();
        if (raw.length > 0) refs.push(raw);
    }
    return refs;
}

function extractClauseTypeNames(clauseNode: Parser.SyntaxNode): string[] {
    const names: string[] = [];
    for (const child of clauseNode.namedChildren) {
        if (child.type === 'name' || child.type === 'qualified_name') {
            const text = child.text.trim();
            if (text.length > 0) names.push(text);
        }
    }
    return names;
}

function hasFunctionOrConstKeyword(node: Parser.SyntaxNode): boolean {
    return node.children.some((c) => !c.isNamed && (c.type === 'function' || c.type === 'const'));
}

function findUseTargetNode(node: Parser.SyntaxNode): Parser.SyntaxNode | undefined {
    return node.namedChildren.find(
        (c) => c.type === 'qualified_name' || c.type === 'namespace_name' || c.type === 'name',
    );
}

function registerUseClause(
    clauseNode: Parser.SyntaxNode,
    prefix: string,
    useAliases: Map<string, string>,
): void {
    const targetNode = findUseTargetNode(clauseNode);
    if (!targetNode) return;

    const rawTarget = stripNamespaceSlashes(targetNode.text);
    if (rawTarget.length === 0) return;

    const fqn = prefix.length > 0 ? `${prefix}\\${rawTarget}` : rawTarget;
    const aliasClause = clauseNode.namedChildren.find(
        (c) => c.type === 'namespace_aliasing_clause',
    );
    const aliasName =
        aliasClause?.namedChildren.find((c) => c.type === 'name')?.text ??
        rawTarget.split('\\').pop() ??
        rawTarget;
    useAliases.set(aliasName.toLowerCase(), fqn);
}

function extractUseDeclaration(useDecl: Parser.SyntaxNode, useAliases: Map<string, string>): void {
    if (hasFunctionOrConstKeyword(useDecl)) return;

    const groupNode = useDecl.namedChildren.find((c) => c.type === 'namespace_use_group');
    if (groupNode) {
        const prefixNode = findUseTargetNode(useDecl);
        const prefix = prefixNode ? stripNamespaceSlashes(prefixNode.text) : '';
        for (const clause of groupNode.namedChildren) {
            if (
                clause.type === 'namespace_use_group_clause' &&
                !hasFunctionOrConstKeyword(clause)
            ) {
                registerUseClause(clause, prefix, useAliases);
            }
        }
        return;
    }

    for (const clause of useDecl.namedChildren) {
        if (clause.type === 'namespace_use_clause') {
            registerUseClause(clause, '', useAliases);
        }
    }
}

function recordCtorBodyPropertyAssignments(
    bodyNode: Parser.SyntaxNode,
    paramTypes: Map<string, string[]>,
    propTypeRefs: Map<string, string[]>,
): void {
    for (const assign of bodyNode.descendantsOfType('assignment_expression')) {
        const left = assign.childForFieldName('left');
        const right = assign.childForFieldName('right');
        if (left?.type !== 'member_access_expression' || right?.type !== 'variable_name') {
            continue;
        }
        const obj = left.childForFieldName('object');
        const prop = left.childForFieldName('name');
        if (
            obj?.type !== 'variable_name' ||
            extractVarName(obj) !== 'this' ||
            prop?.type !== 'name'
        ) {
            continue;
        }
        const propName = prop.text;
        const existing = propTypeRefs.get(propName);
        if (existing && existing.length > 0) continue;
        const rhsTypes = paramTypes.get(extractVarName(right));
        if (rhsTypes && rhsTypes.length > 0) {
            propTypeRefs.set(propName, rhsTypes);
            propTypeRefs.set(sanitizeIdentSegment(propName), rhsTypes);
        }
    }
}

function parseFormalParameters(
    paramsNode: Parser.SyntaxNode | null,
    ctx: MemberExtractionContext,
    isConstructor: boolean,
): { paramsText: string; localParamTypes: Map<string, string[]> } {
    const formatted: string[] = [];
    const localParamTypes = new Map<string, string[]>();
    if (!paramsNode) {
        return { paramsText: '', localParamTypes };
    }

    for (const param of paramsNode.namedChildren) {
        if (
            param.type !== 'simple_parameter' &&
            param.type !== 'property_promotion_parameter' &&
            param.type !== 'variadic_parameter'
        ) {
            continue;
        }

        const typeNode = param.childForFieldName('type');
        const typeText = typeNode ? sanitizeDslText(typeNode.text) : undefined;
        const typeRefs = collectTypeRefs(typeNode);

        const varNode = param.childForFieldName('name');
        const rawName = varNode ? extractVarName(varNode) : '';
        const cleanName = sanitizeIdentSegment(rawName);
        const hasDefault = param.childForFieldName('default_value') !== null;
        const isVariadic = param.type === 'variadic_parameter';
        const hasRef = param.childForFieldName('reference_modifier') !== null;

        const prefix = `${isVariadic ? '...' : ''}${hasRef ? '&' : ''}`;
        const optional = hasDefault ? '?' : '';
        formatted.push(
            typeText && typeText.length > 0
                ? `${prefix}${cleanName}${optional}: ${typeText}`
                : `${prefix}${cleanName}${optional}`,
        );

        if (typeRefs.length > 0 && rawName.length > 0) {
            localParamTypes.set(rawName, typeRefs);
        }

        if (isConstructor) {
            if (typeRefs.length > 0) {
                ctx.ctorParamTypesRaw.push(typeRefs);
            }
            if (param.type === 'property_promotion_parameter' && rawName.length > 0) {
                const visibility = extractVisibility(param);
                ctx.addProp({
                    visibility,
                    name: cleanName,
                    ...(typeText && typeText.length > 0 ? { type: typeText } : {}),
                });
                if (typeRefs.length > 0) {
                    ctx.propTypeRefs.set(rawName, typeRefs);
                    ctx.propTypeRefs.set(cleanName, typeRefs);
                }
            }
        }
    }

    return { paramsText: formatted.join(', '), localParamTypes };
}

function extractEnumCase(member: Parser.SyntaxNode, ctx: MemberExtractionContext): void {
    const caseNameRaw = member.childForFieldName('name')?.text.trim() ?? '';
    if (caseNameRaw.length === 0) return;
    const caseName = sanitizeIdentSegment(caseNameRaw);
    const valueNode = member.childForFieldName('value');
    const caseType = valueNode ? sanitizeDslText(valueNode.text) : undefined;
    ctx.addProp({
        visibility: '',
        name: caseName,
        ...(caseType && caseType.length > 0 ? { type: caseType } : {}),
    });
}

function extractPropertyMember(member: Parser.SyntaxNode, ctx: MemberExtractionContext): void {
    const visibility = extractVisibility(member);
    const typeNode = member.childForFieldName('type');
    const typeText = typeNode ? sanitizeDslText(typeNode.text) : undefined;
    const typeRefs = collectTypeRefs(typeNode);
    const isInject = hasInjectAttribute(member);

    for (const elem of member.namedChildren) {
        if (elem.type !== 'property_element') continue;
        const varNode = elem.namedChildren.find((c) => c.type === 'variable_name');
        if (!varNode) continue;
        const rawPropName = extractVarName(varNode);
        const cleanPropName = sanitizeIdentSegment(rawPropName);
        ctx.addProp({
            visibility,
            name: cleanPropName,
            ...(typeText && typeText.length > 0 ? { type: typeText } : {}),
        });
        if (typeRefs.length > 0) {
            ctx.propTypeRefs.set(rawPropName, typeRefs);
            ctx.propTypeRefs.set(cleanPropName, typeRefs);
            if (isInject) {
                ctx.injectPropTargetsRaw.push(typeRefs);
            } else {
                ctx.nonInjectPropTargetsRaw.push(typeRefs);
            }
        }
    }
}

function extractMethodMember(member: Parser.SyntaxNode, ctx: MemberExtractionContext): void {
    const rawMethodName = member.childForFieldName('name')?.text.trim() ?? '';
    if (rawMethodName.length === 0) return;

    const cleanMethodName = sanitizeIdentSegment(rawMethodName);
    const methodId = allocateUniqueId(cleanMethodName, ctx.usedMethodIds);
    if (!ctx.methodByNameLower.has(rawMethodName.toLowerCase())) {
        ctx.methodByNameLower.set(rawMethodName.toLowerCase(), methodId);
    }

    const visibility = extractVisibility(member);
    const isStatic = hasStaticModifier(member);
    const isConstructor = rawMethodName.toLowerCase() === '__construct';
    const { paramsText, localParamTypes } = parseFormalParameters(
        member.childForFieldName('parameters'),
        ctx,
        isConstructor,
    );

    const returnNode = member.childForFieldName('return_type');
    const returnType = returnNode ? sanitizeDslText(returnNode.text) : undefined;
    const methodBody = member.childForFieldName('body');
    const bodySignature = methodBody ? methodBody.text.replace(/\s+/g, ' ').trim() : undefined;

    if (isConstructor && methodBody) {
        recordCtorBodyPropertyAssignments(methodBody, localParamTypes, ctx.propTypeRefs);
    }

    ctx.methods.push({
        id: methodId,
        visibility,
        ...(isStatic ? { isStatic: true } : {}),
        name: cleanMethodName,
        params: paramsText,
        ...(returnType && returnType.length > 0 ? { returnType } : {}),
        ...(bodySignature ? { bodySignature } : {}),
    });

    if (methodBody) {
        ctx.methodImpls.push({
            memberId: methodId,
            bodyNode: methodBody,
            localParamTypes,
        });
    }
}

function extractClassLikeEntry(
    decl: Parser.SyntaxNode,
    relPath: string,
    namespace: string,
    useAliases: Map<string, string>,
    usedClassIds: Set<string>,
): ExtractedPhpEntry | undefined {
    const title = decl.childForFieldName('name')?.text.trim() ?? '';
    if (title.length === 0) return undefined;

    const kind = decl.type.replace(/_declaration$/, '');
    const fqn = namespace.length > 0 ? `${namespace}\\${title}` : title;
    const dirPart = path.posix.dirname(relPath);
    const idBase =
        namespace.length > 0
            ? buildQualifiedId(namespace, title)
            : buildQualifiedId(dirPart === '.' ? '' : dirPart, title);
    const classId = allocateUniqueId(idBase, usedClassIds);

    const extendsRaw: string[] = [];
    const implementsRaw: string[] = [];
    const traitsRaw: string[] = [];
    for (const child of decl.namedChildren) {
        if (child.type === 'base_clause') extendsRaw.push(...extractClauseTypeNames(child));
        else if (child.type === 'class_interface_clause') {
            implementsRaw.push(...extractClauseTypeNames(child));
        }
    }

    const props: AnalyzedProperty[] = [];
    const seenPropNames = new Set<string>();
    const ctx: MemberExtractionContext = {
        addProp: (prop) => {
            if (seenPropNames.has(prop.name)) return;
            seenPropNames.add(prop.name);
            props.push(prop);
        },
        methods: [],
        usedMethodIds: new Set<string>(),
        methodByNameLower: new Map<string, string>(),
        methodImpls: [],
        ctorParamTypesRaw: [],
        injectPropTargetsRaw: [],
        nonInjectPropTargetsRaw: [],
        propTypeRefs: new Map<string, string[]>(),
    };

    const bodyList = decl.childForFieldName('body');
    if (bodyList) {
        for (const member of bodyList.namedChildren) {
            if (member.type === 'use_declaration')
                traitsRaw.push(...extractClauseTypeNames(member));
            else if (member.type === 'enum_case') extractEnumCase(member, ctx);
            else if (member.type === 'property_declaration') extractPropertyMember(member, ctx);
            else if (member.type === 'method_declaration') extractMethodMember(member, ctx);
        }
    }

    return {
        analyzed: {
            id: classId,
            title,
            kind,
            file: relPath,
            namespace,
            props,
            methods: ctx.methods,
        },
        fqn,
        namespace,
        useAliases,
        extendsRaw,
        implementsRaw,
        traitsRaw,
        ctorParamTypesRaw: ctx.ctorParamTypesRaw,
        injectPropTargetsRaw: ctx.injectPropTargetsRaw,
        nonInjectPropTargetsRaw: ctx.nonInjectPropTargetsRaw,
        propTypeRefs: ctx.propTypeRefs,
        methodByNameLower: ctx.methodByNameLower,
        methodImpls: ctx.methodImpls,
        extendsEntries: [],
        traitEntries: [],
    };
}

/** Walk top-level PHP namespaces, `use` imports, and class-like declarations in a syntax tree. */
export function collectScopeDeclarations(
    nodes: Parser.SyntaxNode[],
    relPath: string,
    initialNamespace: string,
    initialAliases: Map<string, string>,
    usedClassIds: Set<string>,
    entries: ExtractedPhpEntry[],
): void {
    let currentNamespace = initialNamespace;
    let currentAliases = initialAliases;

    const visitStatement = (node: Parser.SyntaxNode): void => {
        if (node.type === 'namespace_definition') {
            const nsNameNode = node.childForFieldName('name');
            const nsName = nsNameNode ? stripNamespaceSlashes(nsNameNode.text) : '';
            const body = node.childForFieldName('body');
            if (body) {
                collectScopeDeclarations(
                    body.namedChildren,
                    relPath,
                    nsName,
                    new Map<string, string>(),
                    usedClassIds,
                    entries,
                );
            } else {
                currentNamespace = nsName;
                currentAliases = new Map<string, string>();
            }
            return;
        }

        if (node.type === 'namespace_use_declaration') {
            extractUseDeclaration(node, currentAliases);
            return;
        }

        if (PHP_CLASS_LIKE_NODE_TYPES.has(node.type)) {
            const entry = extractClassLikeEntry(
                node,
                relPath,
                currentNamespace,
                currentAliases,
                usedClassIds,
            );
            if (entry) entries.push(entry);
            return;
        }

        if (
            node.type === 'compound_statement' ||
            node.type === 'if_statement' ||
            node.type === 'else_clause' ||
            node.type === 'else_if_clause'
        ) {
            for (const child of node.namedChildren) {
                visitStatement(child);
            }
        }
    };

    for (const node of nodes) {
        visitStatement(node);
    }
}
