import ts from 'typescript';
import type { AnalyzedEdge } from '../types.js';
import type { ExtractedDeclEntry, MethodTarget } from './extractDeclarations.js';

function collectTypeClassIds(
    type: ts.Type,
    checker: ts.TypeChecker,
    declToClassId: Map<ts.Node, string>,
    visited = new Set<ts.Type>(),
    out = new Set<string>(),
): Set<string> {
    if (visited.has(type)) return out;
    visited.add(type);

    const checkSymbol = (sym: ts.Symbol | undefined): void => {
        if (!sym) return;
        const resolved = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
        for (const decl of resolved.declarations ?? []) {
            const classId = declToClassId.get(decl);
            if (classId) out.add(classId);
        }
    };

    checkSymbol(type.getSymbol());
    checkSymbol(type.aliasSymbol);

    if (type.isUnionOrIntersection()) {
        for (const member of type.types) {
            collectTypeClassIds(member, checker, declToClassId, visited, out);
        }
    }

    const typeArgs =
        (type as ts.TypeReference).typeArguments ??
        checker.getTypeArguments(type as ts.TypeReference);
    if (typeArgs && typeArgs.length > 0) {
        for (const arg of typeArgs) {
            collectTypeClassIds(arg, checker, declToClassId, visited, out);
        }
    }

    return out;
}

function resolveCallTarget(
    callExpr: ts.CallExpression,
    checker: ts.TypeChecker,
    declToMethodTarget: Map<ts.Node, MethodTarget>,
): MethodTarget | undefined {
    const candidates: ts.Node[] = [];

    const resolvedSig = checker.getResolvedSignature(callExpr);
    const sigDecl = resolvedSig?.getDeclaration();
    if (sigDecl) candidates.push(sigDecl);

    let sym = checker.getSymbolAtLocation(callExpr.expression);
    if (sym) {
        if (sym.flags & ts.SymbolFlags.Alias) {
            sym = checker.getAliasedSymbol(sym);
        }
        for (const decl of sym.declarations ?? []) {
            candidates.push(decl);
        }
    }

    for (const candidate of candidates) {
        const target = declToMethodTarget.get(candidate);
        if (target) return target;
    }
    return undefined;
}

function scanCallsInNode(
    root: ts.Node,
    from: { nodeId: string; memberId?: string },
    checker: ts.TypeChecker,
    declToMethodTarget: Map<ts.Node, MethodTarget>,
    edges: AnalyzedEdge[],
): void {
    const visit = (node: ts.Node): void => {
        if (
            ts.isClassDeclaration(node) ||
            ts.isInterfaceDeclaration(node) ||
            ts.isEnumDeclaration(node)
        ) {
            return;
        }

        if (ts.isCallExpression(node)) {
            const target = resolveCallTarget(node, checker, declToMethodTarget);
            if (target && !(target.nodeId === from.nodeId && target.memberId === from.memberId)) {
                edges.push({
                    from: from.memberId
                        ? { nodeId: from.nodeId, memberId: from.memberId }
                        : { nodeId: from.nodeId },
                    to: target,
                    style: 'solid',
                    direction: 'forward',
                    kind: 'call',
                });
            }
        }

        ts.forEachChild(node, visit);
    };

    visit(root);
}

function extractHeritageEdges(
    node: ts.ClassDeclaration | ts.InterfaceDeclaration,
    fromId: string,
    checker: ts.TypeChecker,
    declToClassId: Map<ts.Node, string>,
    edges: AnalyzedEdge[],
): void {
    for (const clause of node.heritageClauses ?? []) {
        const kind = clause.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
        for (const exprType of clause.types) {
            const type = checker.getTypeAtLocation(exprType.expression);
            for (const targetId of collectTypeClassIds(type, checker, declToClassId)) {
                if (targetId === fromId) continue;
                edges.push({
                    from: { nodeId: fromId },
                    to: { nodeId: targetId },
                    style: 'dashed',
                    direction: 'forward',
                    kind,
                    label: kind,
                });
            }
        }
    }
}

function extractDiAndUsesEdges(
    node: ts.ClassDeclaration | ts.InterfaceDeclaration,
    fromId: string,
    checker: ts.TypeChecker,
    declToClassId: Map<ts.Node, string>,
    edges: AnalyzedEdge[],
): void {
    const diTargets = new Set<string>();

    if (ts.isClassDeclaration(node)) {
        for (const member of node.members) {
            if (!ts.isConstructorDeclaration(member)) continue;
            for (const param of member.parameters) {
                const paramType = param.type
                    ? checker.getTypeFromTypeNode(param.type)
                    : checker.getTypeAtLocation(param);
                for (const targetId of collectTypeClassIds(paramType, checker, declToClassId)) {
                    if (targetId === fromId || diTargets.has(targetId)) continue;
                    diTargets.add(targetId);
                    edges.push({
                        from: { nodeId: fromId },
                        to: { nodeId: targetId },
                        style: 'dashed',
                        direction: 'forward',
                        kind: 'di',
                        label: 'DI',
                    });
                }
            }
        }
    }

    for (const member of node.members) {
        if (!ts.isPropertyDeclaration(member) && !ts.isPropertySignature(member)) continue;
        const propType = member.type
            ? checker.getTypeFromTypeNode(member.type)
            : checker.getTypeAtLocation(member);
        for (const targetId of collectTypeClassIds(propType, checker, declToClassId)) {
            if (targetId === fromId || diTargets.has(targetId)) continue;
            edges.push({
                from: { nodeId: fromId },
                to: { nodeId: targetId },
                style: 'dashed',
                direction: 'forward',
                kind: 'uses',
                label: 'uses',
            });
        }
    }
}

/** Extract heritage, DI, property `uses`, and method call edges across TypeScript declarations. */
export function extractRelationships(
    entries: ExtractedDeclEntry[],
    checker: ts.TypeChecker,
    declToClassId: Map<ts.Node, string>,
    declToMethodTarget: Map<ts.Node, MethodTarget>,
): AnalyzedEdge[] {
    const edges: AnalyzedEdge[] = [];

    for (const entry of entries) {
        const { node, analyzed } = entry;

        if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
            extractHeritageEdges(node, analyzed.id, checker, declToClassId, edges);
            extractDiAndUsesEdges(node, analyzed.id, checker, declToClassId, edges);
        }

        for (const impl of entry.methodImplementations) {
            scanCallsInNode(
                impl.bodyNode,
                { nodeId: analyzed.id, memberId: impl.memberId },
                checker,
                declToMethodTarget,
                edges,
            );
        }

        for (const body of entry.extraExecutableBodies) {
            scanCallsInNode(body, { nodeId: analyzed.id }, checker, declToMethodTarget, edges);
        }
    }

    return edges;
}
