import ts from 'typescript';
import type { AnalyzedEdge } from '../types.js';
import type { ExtractedDeclEntry, MethodTarget } from './types.js';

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

function resolveSymbolClassId(
    expr: ts.Node,
    checker: ts.TypeChecker,
    map: Map<ts.Node, string>,
): string | undefined {
    let sym = checker.getSymbolAtLocation(expr);
    if (!sym) return undefined;
    if (sym.flags & ts.SymbolFlags.Alias) {
        sym = checker.getAliasedSymbol(sym);
    }
    for (const decl of sym.declarations ?? []) {
        const found = map.get(decl);
        if (found) return found;
    }
    return undefined;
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

interface ScanCallsContext {
    from: { nodeId: string; memberId?: string };
    fromKind?: string;
    checker: ts.TypeChecker;
    declToClassId: Map<ts.Node, string>;
    declToMethodTarget: Map<ts.Node, MethodTarget>;
    serviceDeclToClassId: Map<ts.Node, string>;
    edges: AnalyzedEdge[];
}

function scanCallsInNode(root: ts.Node, scanCtx: ScanCallsContext): void {
    const {
        from,
        fromKind,
        checker,
        declToClassId,
        declToMethodTarget,
        serviceDeclToClassId,
        edges,
    } = scanCtx;
    const fromEndpoint = from.memberId
        ? { nodeId: from.nodeId, memberId: from.memberId }
        : { nodeId: from.nodeId };

    const visit = (node: ts.Node): void => {
        if (
            node !== root &&
            (ts.isClassDeclaration(node) ||
                ts.isInterfaceDeclaration(node) ||
                ts.isEnumDeclaration(node))
        ) {
            return;
        }

        if (ts.isCallExpression(node)) {
            const target = resolveCallTarget(node, checker, declToMethodTarget);
            const isSameMember =
                target?.nodeId === from.nodeId && target.memberId === from.memberId;
            const isSameModule = fromKind === 'module' && target?.nodeId === from.nodeId;
            if (target && !isSameMember && !isSameModule) {
                edges.push({
                    from: fromEndpoint,
                    to: target,
                    style: 'solid',
                    direction: 'forward',
                    kind: 'call',
                });
            }
        } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
            const targetId = resolveSymbolClassId(node.tagName, checker, declToClassId);
            if (targetId && targetId !== from.nodeId) {
                edges.push({
                    from: { nodeId: from.nodeId },
                    to: { nodeId: targetId },
                    style: 'solid',
                    direction: 'forward',
                    kind: 'render',
                    label: 'renders',
                });
            }
        } else if (ts.isNewExpression(node)) {
            const targetId = resolveSymbolClassId(node.expression, checker, declToClassId);
            if (targetId && targetId !== from.nodeId) {
                edges.push({
                    from: fromEndpoint,
                    to: { nodeId: targetId },
                    style: 'solid',
                    direction: 'forward',
                    kind: 'new',
                    label: 'new',
                });
            }
        } else if (
            serviceDeclToClassId.size > 0 &&
            ts.isIdentifier(node) &&
            !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
        ) {
            const targetId = resolveSymbolClassId(node, checker, serviceDeclToClassId);
            if (targetId && targetId !== from.nodeId) {
                edges.push({
                    from: { nodeId: from.nodeId },
                    to: { nodeId: targetId },
                    style: 'dashed',
                    direction: 'forward',
                    kind: 'uses',
                    label: 'uses',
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

/** Extract heritage, DI, property `uses`, JSX render, and call edges across TypeScript entries. */
export function extractRelationships(
    entries: ExtractedDeclEntry[],
    checker: ts.TypeChecker,
    declToClassId: Map<ts.Node, string>,
    declToMethodTarget: Map<ts.Node, MethodTarget>,
    serviceDeclToClassId: Map<ts.Node, string> = new Map(),
): AnalyzedEdge[] {
    const edges: AnalyzedEdge[] = [];

    for (const entry of entries) {
        const { node, analyzed } = entry;

        if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
            extractHeritageEdges(node, analyzed.id, checker, declToClassId, edges);
            extractDiAndUsesEdges(node, analyzed.id, checker, declToClassId, edges);
        }

        if (entry.typeAnnotation) {
            const type = checker.getTypeFromTypeNode(entry.typeAnnotation);
            for (const targetId of collectTypeClassIds(type, checker, declToClassId)) {
                if (targetId === analyzed.id) continue;
                edges.push({
                    from: { nodeId: analyzed.id },
                    to: { nodeId: targetId },
                    style: 'dashed',
                    direction: 'forward',
                    kind: 'implements',
                    label: 'implements',
                });
            }
        }

        for (const impl of entry.methodImplementations) {
            scanCallsInNode(impl.bodyNode, {
                from: { nodeId: analyzed.id, memberId: impl.memberId },
                fromKind: analyzed.kind,
                checker,
                declToClassId,
                declToMethodTarget,
                serviceDeclToClassId,
                edges,
            });
        }

        for (const body of entry.extraExecutableBodies) {
            scanCallsInNode(body, {
                from: { nodeId: analyzed.id },
                fromKind: analyzed.kind,
                checker,
                declToClassId,
                declToMethodTarget,
                serviceDeclToClassId,
                edges,
            });
        }
    }

    return edges;
}
