import path from 'node:path';
import ts from 'typescript';
import type { Visibility } from '../../../core/model/index.js';
import {
    allocateUniqueId,
    buildQualifiedId,
    sanitizeDslText,
    sanitizeIdentSegment,
} from '../sanitize.js';
import type { AnalyzedMethod, AnalyzedProperty } from '../types.js';
import type { ExtractedDeclEntry, MethodTarget } from './types.js';

interface OverloadGroup {
    primaryId: string;
    overloads: ts.MethodDeclaration[];
}

const PASSIVE_INTERFACE_SUFFIX_RE = /(?:Props|Params|Options|Result|Input)$/;

export function hasExportModifier(node: ts.Node): boolean {
    if (!ts.canHaveModifiers(node)) return false;
    return Boolean(ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function getMemberVisibility(node: ts.Node, nameNode?: ts.PropertyName): Visibility {
    if (nameNode && ts.isPrivateIdentifier(nameNode)) {
        return '-';
    }
    if (ts.canHaveModifiers(node)) {
        const mods = ts.getModifiers(node);
        if (mods) {
            for (const mod of mods) {
                if (mod.kind === ts.SyntaxKind.PrivateKeyword) return '-';
                if (mod.kind === ts.SyntaxKind.ProtectedKeyword) return '#';
                if (mod.kind === ts.SyntaxKind.PublicKeyword) return '+';
            }
        }
    }
    return '+';
}

export function extractPropertyName(nameNode: ts.PropertyName, sf: ts.SourceFile): string {
    if (ts.isPrivateIdentifier(nameNode)) {
        return sanitizeIdentSegment(nameNode.text.replace(/^#/, ''));
    }
    if (ts.isIdentifier(nameNode)) {
        return sanitizeIdentSegment(nameNode.text);
    }
    if (ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode)) {
        return sanitizeIdentSegment(nameNode.text);
    }
    return sanitizeIdentSegment(nameNode.getText(sf));
}

function isBalancedTypeDelimiters(text: string): boolean {
    const stack: string[] = [];
    const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
    let quote: '"' | "'" | null = null;
    let escaped = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quote !== null) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '(' || ch === '[' || ch === '{') {
            stack.push(ch);
        } else if (ch === ')' || ch === ']' || ch === '}') {
            if (stack.pop() !== pairs[ch]) return false;
        }
    }
    return quote === null && stack.length === 0;
}

function normalizeInferredType(raw: string): string | undefined {
    const cleaned = sanitizeDslText(raw);
    if (cleaned.length === 0) return undefined;
    if (!isBalancedTypeDelimiters(cleaned)) {
        return cleaned.startsWith('{') ? 'object' : 'unknown';
    }
    if (cleaned.startsWith('{') && cleaned.length > 60) {
        return 'object';
    }
    return cleaned;
}

export function formatTypeNodeOrInferred(
    typeNode: ts.TypeNode | undefined,
    locationNode: ts.Node,
    sf: ts.SourceFile,
    checker: ts.TypeChecker,
): string | undefined {
    if (typeNode) {
        const cleaned = sanitizeDslText(typeNode.getText(sf));
        if (!cleaned) return undefined;
        return isBalancedTypeDelimiters(cleaned) ? cleaned : 'unknown';
    }
    const type = checker.getTypeAtLocation(locationNode);
    const raw = checker.typeToString(
        type,
        locationNode,
        ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
    );
    return normalizeInferredType(raw);
}

export function formatParameterList(
    params: readonly ts.ParameterDeclaration[],
    sf: ts.SourceFile,
    checker: ts.TypeChecker,
): string {
    const formatted: string[] = [];
    for (const param of params) {
        const rest = param.dotDotDotToken ? '...' : '';
        const nameText = sanitizeDslText(param.name.getText(sf));
        const optional = param.questionToken || param.initializer ? '?' : '';
        const typeText = formatTypeNodeOrInferred(param.type, param, sf, checker);
        formatted.push(
            typeText
                ? `${rest}${nameText}${optional}: ${typeText}`
                : `${rest}${nameText}${optional}`,
        );
    }
    return formatted.join(', ');
}

export function formatReturnType(
    sigDecl: ts.SignatureDeclaration,
    sf: ts.SourceFile,
    checker: ts.TypeChecker,
): string | undefined {
    if (sigDecl.type) {
        const cleaned = sanitizeDslText(sigDecl.type.getText(sf));
        if (!cleaned) return undefined;
        return isBalancedTypeDelimiters(cleaned) ? cleaned : 'unknown';
    }
    const signature = checker.getSignatureFromDeclaration(sigDecl);
    if (!signature) return undefined;
    const retType = checker.getReturnTypeOfSignature(signature);
    const raw = checker.typeToString(
        retType,
        sigDecl,
        ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
    );
    return normalizeInferredType(raw);
}

export function computeBodySignature(
    body: ts.Node | undefined,
    sf: ts.SourceFile,
): string | undefined {
    if (!body) return undefined;
    return body.getText(sf).replace(/\s+/g, ' ').trim();
}

function hasStaticModifier(node: ts.Node): boolean {
    if (!ts.canHaveModifiers(node)) return false;
    return Boolean(ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword));
}

function isParameterProperty(param: ts.ParameterDeclaration): boolean {
    if (!ts.canHaveModifiers(param)) return false;
    const mods = ts.getModifiers(param);
    if (!mods) return false;
    return mods.some(
        (m) =>
            m.kind === ts.SyntaxKind.PrivateKeyword ||
            m.kind === ts.SyntaxKind.ProtectedKeyword ||
            m.kind === ts.SyntaxKind.PublicKeyword ||
            m.kind === ts.SyntaxKind.ReadonlyKeyword,
    );
}

function extractInterfaceMembers(
    decl: ts.InterfaceDeclaration,
    sf: ts.SourceFile,
    checker: ts.TypeChecker,
    classId: string,
    addProp: (prop: AnalyzedProperty) => void,
    methods: AnalyzedMethod[],
    usedMethodIds: Set<string>,
    declToMethodTarget: Map<ts.Node, MethodTarget>,
): void {
    for (const member of decl.members) {
        if (ts.isPropertySignature(member)) {
            const name = extractPropertyName(member.name, sf);
            const type = formatTypeNodeOrInferred(member.type, member, sf, checker);
            addProp({ visibility: '+', name, ...(type ? { type } : {}) });
        } else if (ts.isMethodSignature(member)) {
            const name = extractPropertyName(member.name, sf);
            const methodId = allocateUniqueId(sanitizeIdentSegment(name), usedMethodIds);
            const params = formatParameterList(member.parameters, sf, checker);
            const returnType = formatReturnType(member, sf, checker);
            methods.push({
                id: methodId,
                visibility: '+',
                name,
                params,
                ...(returnType ? { returnType } : {}),
            });
            declToMethodTarget.set(member, { nodeId: classId, memberId: methodId });
        }
    }
}

function extractEnumMembers(
    decl: ts.EnumDeclaration,
    sf: ts.SourceFile,
    addProp: (prop: AnalyzedProperty) => void,
): void {
    for (const member of decl.members) {
        const name = extractPropertyName(member.name, sf);
        let type: string | undefined;
        if (
            member.initializer &&
            (ts.isStringLiteral(member.initializer) || ts.isNumericLiteral(member.initializer))
        ) {
            type = sanitizeDslText(member.initializer.getText(sf));
        }
        addProp({ visibility: '', name, ...(type ? { type } : {}) });
    }
}

function extractClassMethod(
    member: ts.MethodDeclaration,
    sf: ts.SourceFile,
    checker: ts.TypeChecker,
    classId: string,
    methods: AnalyzedMethod[],
    usedMethodIds: Set<string>,
    methodImplementations: Array<{ memberId: string; bodyNode: ts.Block }>,
    overloadGroups: Map<string, OverloadGroup>,
    declToMethodTarget: Map<ts.Node, MethodTarget>,
): void {
    const name = extractPropertyName(member.name, sf);
    const visibility = getMemberVisibility(member, member.name);
    const isStatic = hasStaticModifier(member);
    const groupKey = `${isStatic ? 'static' : 'inst'}:${name}`;
    const existingGroup = overloadGroups.get(groupKey);

    if (member.body && existingGroup && existingGroup.overloads.length > 0) {
        // Overload implementation body belongs to the primary overload signature.
        const primaryId = existingGroup.primaryId;
        declToMethodTarget.set(member, { nodeId: classId, memberId: primaryId });
        const primaryMethod = methods.find((m) => m.id === primaryId);
        if (primaryMethod) {
            primaryMethod.bodySignature = computeBodySignature(member.body, sf);
        }
        methodImplementations.push({ memberId: primaryId, bodyNode: member.body });
        overloadGroups.delete(groupKey);
        return;
    }

    const methodId = allocateUniqueId(sanitizeIdentSegment(name), usedMethodIds);
    const params = formatParameterList(member.parameters, sf, checker);
    const returnType = formatReturnType(member, sf, checker);
    const bodySignature = computeBodySignature(member.body, sf);
    methods.push({
        id: methodId,
        visibility,
        ...(isStatic ? { isStatic: true } : {}),
        name,
        params,
        ...(returnType ? { returnType } : {}),
        ...(bodySignature ? { bodySignature } : {}),
    });
    declToMethodTarget.set(member, { nodeId: classId, memberId: methodId });

    if (!member.body) {
        if (existingGroup) {
            existingGroup.overloads.push(member);
        } else {
            overloadGroups.set(groupKey, { primaryId: methodId, overloads: [member] });
        }
    } else {
        methodImplementations.push({ memberId: methodId, bodyNode: member.body });
    }
}

function extractClassMembers(
    decl: ts.ClassDeclaration,
    sf: ts.SourceFile,
    checker: ts.TypeChecker,
    classId: string,
    addProp: (prop: AnalyzedProperty) => void,
    methods: AnalyzedMethod[],
    usedMethodIds: Set<string>,
    methodImplementations: Array<{ memberId: string; bodyNode: ts.Block }>,
    extraExecutableBodies: ts.Node[],
    declToMethodTarget: Map<ts.Node, MethodTarget>,
): void {
    const overloadGroups = new Map<string, OverloadGroup>();

    for (const member of decl.members) {
        if (ts.isConstructorDeclaration(member)) {
            for (const param of member.parameters) {
                if (isParameterProperty(param) && ts.isIdentifier(param.name)) {
                    const name = sanitizeIdentSegment(param.name.text);
                    const visibility = getMemberVisibility(param);
                    const type = formatTypeNodeOrInferred(param.type, param, sf, checker);
                    addProp({ visibility, name, ...(type ? { type } : {}) });
                }
            }
            if (member.body) extraExecutableBodies.push(member.body);
        } else if (ts.isPropertyDeclaration(member)) {
            const name = extractPropertyName(member.name, sf);
            const visibility = getMemberVisibility(member, member.name);
            const type = formatTypeNodeOrInferred(member.type, member, sf, checker);
            addProp({ visibility, name, ...(type ? { type } : {}) });
            if (member.initializer) extraExecutableBodies.push(member.initializer);
        } else if (ts.isMethodDeclaration(member)) {
            extractClassMethod(
                member,
                sf,
                checker,
                classId,
                methods,
                usedMethodIds,
                methodImplementations,
                overloadGroups,
                declToMethodTarget,
            );
        } else if (
            (ts.isGetAccessorDeclaration(member) ||
                ts.isSetAccessorDeclaration(member) ||
                ts.isClassStaticBlockDeclaration(member)) &&
            member.body
        ) {
            extraExecutableBodies.push(member.body);
        }
    }
}

function extractDeclaration(
    decl: ts.ClassDeclaration | ts.InterfaceDeclaration | ts.EnumDeclaration,
    sf: ts.SourceFile,
    relPath: string,
    nsChain: string[],
    checker: ts.TypeChecker,
    usedClassIds: Set<string>,
    declToClassId: Map<ts.Node, string>,
    declToMethodTarget: Map<ts.Node, MethodTarget>,
): ExtractedDeclEntry {
    const fileDir = path.posix.dirname(relPath);
    const baseDir = fileDir === '.' ? '' : fileDir;
    const namespace =
        nsChain.length > 0 ? [baseDir, ...nsChain].filter(Boolean).join('/') : baseDir;

    const fallbackStem = path.posix.basename(relPath, path.posix.extname(relPath));
    const title = decl.name?.text ?? (fallbackStem || 'DefaultExport');
    const classId = allocateUniqueId(buildQualifiedId(namespace, title), usedClassIds);
    declToClassId.set(decl, classId);

    const props: AnalyzedProperty[] = [];
    const propNames = new Set<string>();
    const methods: AnalyzedMethod[] = [];
    const usedMethodIds = new Set<string>();
    const methodImplementations: Array<{ memberId: string; bodyNode: ts.Block }> = [];
    const extraExecutableBodies: ts.Node[] = [];

    const addProp = (prop: AnalyzedProperty): void => {
        if (propNames.has(prop.name)) return;
        propNames.add(prop.name);
        props.push(prop);
    };

    let kind = 'class';
    if (ts.isInterfaceDeclaration(decl)) {
        kind = 'interface';
        extractInterfaceMembers(
            decl,
            sf,
            checker,
            classId,
            addProp,
            methods,
            usedMethodIds,
            declToMethodTarget,
        );
    } else if (ts.isEnumDeclaration(decl)) {
        kind = 'enum';
        extractEnumMembers(decl, sf, addProp);
    } else {
        extractClassMembers(
            decl,
            sf,
            checker,
            classId,
            addProp,
            methods,
            usedMethodIds,
            methodImplementations,
            extraExecutableBodies,
            declToMethodTarget,
        );
    }

    return {
        node: decl,
        sourceFile: sf,
        relPath,
        analyzed: { id: classId, title, kind, file: relPath, namespace, props, methods },
        methodImplementations,
        extraExecutableBodies,
    };
}

export function shouldSkipInterfaceDeclaration(
    node: ts.InterfaceDeclaration,
    relPath: string,
): boolean {
    if (!hasExportModifier(node)) return true;
    const hasMethods = node.members.some((m) => ts.isMethodSignature(m));
    if (hasMethods) return false;
    const stem = path.posix.basename(relPath, path.posix.extname(relPath));
    if (stem === 'types') return true;
    if (!node.heritageClauses?.length && PASSIVE_INTERFACE_SUFFIX_RE.test(node.name.text)) {
        return true;
    }
    return false;
}

/** Recursively extract class, interface, and enum declarations from a TypeScript file or namespace. */
export function collectClassDeclarations(
    container: ts.SourceFile | ts.ModuleBlock,
    sf: ts.SourceFile,
    relPath: string,
    nsChain: string[],
    checker: ts.TypeChecker,
    usedClassIds: Set<string>,
    declToClassId: Map<ts.Node, string>,
    declToMethodTarget: Map<ts.Node, MethodTarget>,
    entries: ExtractedDeclEntry[],
    skipNonExportedClasses = false,
): void {
    ts.forEachChild(container, (node) => {
        if (ts.isInterfaceDeclaration(node)) {
            if (shouldSkipInterfaceDeclaration(node, relPath)) return;
            entries.push(
                extractDeclaration(
                    node,
                    sf,
                    relPath,
                    nsChain,
                    checker,
                    usedClassIds,
                    declToClassId,
                    declToMethodTarget,
                ),
            );
        } else if (ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) {
            if (skipNonExportedClasses && ts.isClassDeclaration(node) && !hasExportModifier(node)) {
                return;
            }
            entries.push(
                extractDeclaration(
                    node,
                    sf,
                    relPath,
                    nsChain,
                    checker,
                    usedClassIds,
                    declToClassId,
                    declToMethodTarget,
                ),
            );
        } else if (ts.isModuleDeclaration(node) && node.body && ts.isModuleBlock(node.body)) {
            collectClassDeclarations(
                node.body,
                sf,
                relPath,
                [...nsChain, node.name.text],
                checker,
                usedClassIds,
                declToClassId,
                declToMethodTarget,
                entries,
                skipNonExportedClasses,
            );
        }
    });
}
