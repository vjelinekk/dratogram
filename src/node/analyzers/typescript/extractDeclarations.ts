import path from 'node:path';
import ts from 'typescript';
import type { Visibility } from '../../../core/model/types.js';
import {
    allocateUniqueId,
    buildQualifiedId,
    sanitizeDslText,
    sanitizeIdentSegment,
} from '../sanitize.js';
import type { AnalyzedClass, AnalyzedMethod, AnalyzedProperty } from '../types.js';

export type MethodTarget = { nodeId: string; memberId: string };

export interface ExtractedDeclEntry {
    node: ts.ClassDeclaration | ts.InterfaceDeclaration | ts.EnumDeclaration;
    sourceFile: ts.SourceFile;
    relPath: string;
    analyzed: AnalyzedClass;
    methodImplementations: Array<{
        memberId: string;
        bodyNode: ts.Block;
    }>;
    extraExecutableBodies: ts.Node[];
}

interface OverloadGroup {
    primaryId: string;
    overloads: ts.MethodDeclaration[];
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

function extractPropertyName(nameNode: ts.PropertyName, sf: ts.SourceFile): string {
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

function formatTypeNodeOrInferred(
    typeNode: ts.TypeNode | undefined,
    locationNode: ts.Node,
    sf: ts.SourceFile,
    checker: ts.TypeChecker,
): string | undefined {
    if (typeNode) {
        return sanitizeDslText(typeNode.getText(sf));
    }
    const type = checker.getTypeAtLocation(locationNode);
    const raw = checker.typeToString(
        type,
        locationNode,
        ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
    );
    const cleaned = sanitizeDslText(raw);
    return cleaned.length > 0 ? cleaned : undefined;
}

function formatParameterList(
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

function formatReturnType(
    sigDecl: ts.SignatureDeclaration,
    sf: ts.SourceFile,
    checker: ts.TypeChecker,
): string | undefined {
    if (sigDecl.type) {
        return sanitizeDslText(sigDecl.type.getText(sf));
    }
    const signature = checker.getSignatureFromDeclaration(sigDecl);
    if (!signature) return undefined;
    const retType = checker.getReturnTypeOfSignature(signature);
    const raw = checker.typeToString(
        retType,
        sigDecl,
        ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
    );
    const cleaned = sanitizeDslText(raw);
    return cleaned.length > 0 ? cleaned : undefined;
}

function computeBodySignature(body: ts.Block | undefined, sf: ts.SourceFile): string | undefined {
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
    const groupKey = `${hasStaticModifier(member) ? 'static' : 'inst'}:${name}`;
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
): void {
    ts.forEachChild(container, (node) => {
        if (
            ts.isClassDeclaration(node) ||
            ts.isInterfaceDeclaration(node) ||
            ts.isEnumDeclaration(node)
        ) {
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
            );
        }
    });
}
