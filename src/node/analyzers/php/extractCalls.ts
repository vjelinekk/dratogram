import type Parser from 'web-tree-sitter';
import type { AnalyzedEdge } from '../types.js';
import {
    PHP_CLASS_LIKE_NODE_TYPES,
    extractVarName,
    stripNamespaceSlashes,
} from './extractDeclarations.js';
import type { ExtractedPhpEntry } from './types.js';

const PHP_BUILTIN_TYPES = new Set([
    'int',
    'float',
    'string',
    'bool',
    'array',
    'object',
    'callable',
    'iterable',
    'void',
    'never',
    'mixed',
    'null',
    'false',
    'true',
    'resource',
]);

function resolvePhpName(
    rawName: string,
    namespace: string,
    useAliases: Map<string, string>,
    selfFqn?: string,
    parentFqn?: string,
): string | undefined {
    const trimmed = rawName.trim();
    if (trimmed.length === 0) return undefined;

    const lower = trimmed.toLowerCase();
    if (lower === 'self' || lower === 'static') return selfFqn;
    if (lower === 'parent') return parentFqn;

    if (trimmed.startsWith('\\')) {
        const clean = stripNamespaceSlashes(trimmed);
        return clean.length > 0 && !PHP_BUILTIN_TYPES.has(clean.toLowerCase()) ? clean : undefined;
    }

    if (PHP_BUILTIN_TYPES.has(lower)) return undefined;

    const segments = trimmed.split('\\').filter((s) => s.length > 0);
    if (segments.length === 0) return undefined;

    const aliased = useAliases.get(segments[0].toLowerCase());
    if (aliased) {
        return segments.length === 1 ? aliased : `${aliased}\\${segments.slice(1).join('\\')}`;
    }

    return namespace.length > 0 ? `${namespace}\\${segments.join('\\')}` : segments.join('\\');
}

function lookupEntry(
    fqn: string,
    byFqn: Map<string, ExtractedPhpEntry>,
    byFqnLower: Map<string, ExtractedPhpEntry>,
): ExtractedPhpEntry | undefined {
    return byFqn.get(fqn) ?? byFqnLower.get(fqn.toLowerCase());
}

function resolveRefToEntry(
    rawRef: string,
    contextEntry: ExtractedPhpEntry,
    byFqn: Map<string, ExtractedPhpEntry>,
    byFqnLower: Map<string, ExtractedPhpEntry>,
): ExtractedPhpEntry | undefined {
    const parentFqn = contextEntry.extendsEntries[0]?.fqn;
    const fqn = resolvePhpName(
        rawRef,
        contextEntry.namespace,
        contextEntry.useAliases,
        contextEntry.fqn,
        parentFqn,
    );
    if (!fqn) return undefined;
    return lookupEntry(fqn, byFqn, byFqnLower);
}

function resolveMethodOnEntry(
    target: ExtractedPhpEntry,
    methodName: string,
    visited = new Set<string>(),
): { nodeId: string; memberId: string } | undefined {
    if (visited.has(target.analyzed.id)) return undefined;
    visited.add(target.analyzed.id);

    const direct = target.methodByNameLower.get(methodName.toLowerCase());
    if (direct) {
        return { nodeId: target.analyzed.id, memberId: direct };
    }

    for (const traitEntry of target.traitEntries) {
        const hit = resolveMethodOnEntry(traitEntry, methodName, visited);
        if (hit) return hit;
    }

    for (const parentEntry of target.extendsEntries) {
        const hit = resolveMethodOnEntry(parentEntry, methodName, visited);
        if (hit) return hit;
    }

    return undefined;
}

function resolvePropertyTargets(
    entry: ExtractedPhpEntry,
    propName: string,
    byFqn: Map<string, ExtractedPhpEntry>,
    byFqnLower: Map<string, ExtractedPhpEntry>,
    visited = new Set<string>(),
): ExtractedPhpEntry[] {
    if (visited.has(entry.analyzed.id)) return [];
    visited.add(entry.analyzed.id);

    const refs = entry.propTypeRefs.get(propName);
    if (refs && refs.length > 0) {
        const resolved: ExtractedPhpEntry[] = [];
        for (const ref of refs) {
            const target = resolveRefToEntry(ref, entry, byFqn, byFqnLower);
            if (target) resolved.push(target);
        }
        if (resolved.length > 0) return resolved;
    }

    for (const traitEntry of entry.traitEntries) {
        const hit = resolvePropertyTargets(traitEntry, propName, byFqn, byFqnLower, visited);
        if (hit.length > 0) return hit;
    }

    for (const parentEntry of entry.extendsEntries) {
        const hit = resolvePropertyTargets(parentEntry, propName, byFqn, byFqnLower, visited);
        if (hit.length > 0) return hit;
    }

    return [];
}

function resolveMethodsAcrossEntries(
    entries: ExtractedPhpEntry[],
    methodName: string,
): Array<{ nodeId: string; memberId: string }> {
    const targets: Array<{ nodeId: string; memberId: string }> = [];
    for (const targetEntry of entries) {
        const resolvedMethod = resolveMethodOnEntry(targetEntry, methodName);
        if (resolvedMethod) targets.push(resolvedMethod);
    }
    return targets;
}

function resolveMemberCallTargets(
    callNode: Parser.SyntaxNode,
    entry: ExtractedPhpEntry,
    localParamTypes: Map<string, string[]>,
    byFqn: Map<string, ExtractedPhpEntry>,
    byFqnLower: Map<string, ExtractedPhpEntry>,
): Array<{ nodeId: string; memberId: string }> {
    const nameNode = callNode.childForFieldName('name');
    if (nameNode?.type !== 'name') return [];
    const objNode = callNode.childForFieldName('object');
    if (!objNode) return [];

    const targetEntries: ExtractedPhpEntry[] = [];

    if (objNode.type === 'variable_name') {
        const varName = extractVarName(objNode);
        if (varName === 'this') {
            targetEntries.push(entry);
        } else {
            const paramRefs = localParamTypes.get(varName);
            if (!paramRefs) return [];
            for (const ref of paramRefs) {
                const resolved = resolveRefToEntry(ref, entry, byFqn, byFqnLower);
                if (resolved) targetEntries.push(resolved);
            }
        }
    } else if (
        objNode.type === 'member_access_expression' ||
        objNode.type === 'nullsafe_member_access_expression'
    ) {
        const innerObj = objNode.childForFieldName('object');
        const propNode = objNode.childForFieldName('name');
        if (
            innerObj?.type !== 'variable_name' ||
            extractVarName(innerObj) !== 'this' ||
            propNode?.type !== 'name'
        ) {
            return [];
        }
        targetEntries.push(...resolvePropertyTargets(entry, propNode.text, byFqn, byFqnLower));
    } else {
        return [];
    }

    return resolveMethodsAcrossEntries(targetEntries, nameNode.text);
}

function resolveScopedCallTargets(
    callNode: Parser.SyntaxNode,
    entry: ExtractedPhpEntry,
    byFqn: Map<string, ExtractedPhpEntry>,
    byFqnLower: Map<string, ExtractedPhpEntry>,
): Array<{ nodeId: string; memberId: string }> {
    const scopeNode = callNode.childForFieldName('scope');
    const nameNode = callNode.childForFieldName('name');
    if (!scopeNode || nameNode?.type !== 'name') return [];

    const targetEntries: ExtractedPhpEntry[] = [];
    if (scopeNode.type === 'relative_scope') {
        const scopeText = scopeNode.text.trim().toLowerCase();
        if (scopeText === 'self' || scopeText === 'static') {
            targetEntries.push(entry);
        } else if (scopeText === 'parent') {
            targetEntries.push(...entry.extendsEntries);
        }
    } else if (scopeNode.type === 'name' || scopeNode.type === 'qualified_name') {
        const resolved = resolveRefToEntry(scopeNode.text, entry, byFqn, byFqnLower);
        if (resolved) targetEntries.push(resolved);
    } else {
        return [];
    }

    return resolveMethodsAcrossEntries(targetEntries, nameNode.text);
}

function scanCallsInMethodBody(
    bodyNode: Parser.SyntaxNode,
    fromMemberId: string,
    entry: ExtractedPhpEntry,
    localParamTypes: Map<string, string[]>,
    byFqn: Map<string, ExtractedPhpEntry>,
    byFqnLower: Map<string, ExtractedPhpEntry>,
    addEdge: (edge: AnalyzedEdge) => void,
): void {
    const emitCalls = (targets: Array<{ nodeId: string; memberId: string }>): void => {
        for (const target of targets) {
            if (target.nodeId === entry.analyzed.id && target.memberId === fromMemberId) continue;
            addEdge({
                from: { nodeId: entry.analyzed.id, memberId: fromMemberId },
                to: target,
                style: 'solid',
                direction: 'forward',
                kind: 'call',
            });
        }
    };

    const visit = (node: Parser.SyntaxNode): void => {
        if (PHP_CLASS_LIKE_NODE_TYPES.has(node.type)) return;
        if (
            (node.type === 'declaration_list' || node.type === 'enum_declaration_list') &&
            node.parent?.type === 'object_creation_expression'
        ) {
            return;
        }

        if (
            node.type === 'member_call_expression' ||
            node.type === 'nullsafe_member_call_expression'
        ) {
            emitCalls(resolveMemberCallTargets(node, entry, localParamTypes, byFqn, byFqnLower));
        } else if (node.type === 'scoped_call_expression') {
            emitCalls(resolveScopedCallTargets(node, entry, byFqn, byFqnLower));
        }

        for (const child of node.namedChildren) {
            visit(child);
        }
    };

    visit(bodyNode);
}

function linkInheritanceEntries(
    entries: ExtractedPhpEntry[],
    byFqn: Map<string, ExtractedPhpEntry>,
    byFqnLower: Map<string, ExtractedPhpEntry>,
): void {
    for (const entry of entries) {
        for (const rawExtends of entry.extendsRaw) {
            const target = resolveRefToEntry(rawExtends, entry, byFqn, byFqnLower);
            if (target && target.analyzed.id !== entry.analyzed.id) {
                entry.extendsEntries.push(target);
            }
        }
        for (const rawTrait of entry.traitsRaw) {
            const target = resolveRefToEntry(rawTrait, entry, byFqn, byFqnLower);
            if (target && target.analyzed.id !== entry.analyzed.id) {
                entry.traitEntries.push(target);
            }
        }
    }
}

function extractEntryStructuralEdges(
    entry: ExtractedPhpEntry,
    byFqn: Map<string, ExtractedPhpEntry>,
    byFqnLower: Map<string, ExtractedPhpEntry>,
    addEdge: (edge: AnalyzedEdge) => void,
): void {
    const fromId = entry.analyzed.id;

    for (const parentEntry of entry.extendsEntries) {
        addEdge({
            from: { nodeId: fromId },
            to: { nodeId: parentEntry.analyzed.id },
            style: 'dashed',
            direction: 'forward',
            kind: 'extends',
            label: 'extends',
        });
    }

    for (const rawImplements of entry.implementsRaw) {
        const target = resolveRefToEntry(rawImplements, entry, byFqn, byFqnLower);
        if (target && target.analyzed.id !== fromId) {
            addEdge({
                from: { nodeId: fromId },
                to: { nodeId: target.analyzed.id },
                style: 'dashed',
                direction: 'forward',
                kind: 'implements',
                label: 'implements',
            });
        }
    }

    for (const traitEntry of entry.traitEntries) {
        addEdge({
            from: { nodeId: fromId },
            to: { nodeId: traitEntry.analyzed.id },
            style: 'dashed',
            direction: 'forward',
            kind: 'uses',
            label: 'uses',
        });
    }

    const diTargets = new Set<string>();
    const addDiTargets = (refGroups: string[][]): void => {
        for (const refs of refGroups) {
            for (const ref of refs) {
                const target = resolveRefToEntry(ref, entry, byFqn, byFqnLower);
                if (!target || target.analyzed.id === fromId || diTargets.has(target.analyzed.id)) {
                    continue;
                }
                diTargets.add(target.analyzed.id);
                addEdge({
                    from: { nodeId: fromId },
                    to: { nodeId: target.analyzed.id },
                    style: 'dashed',
                    direction: 'forward',
                    kind: 'di',
                    label: 'DI',
                });
            }
        }
    };

    addDiTargets(entry.ctorParamTypesRaw);
    addDiTargets(entry.injectPropTargetsRaw);

    for (const refs of entry.nonInjectPropTargetsRaw) {
        for (const ref of refs) {
            const target = resolveRefToEntry(ref, entry, byFqn, byFqnLower);
            if (!target || target.analyzed.id === fromId || diTargets.has(target.analyzed.id)) {
                continue;
            }
            addEdge({
                from: { nodeId: fromId },
                to: { nodeId: target.analyzed.id },
                style: 'dashed',
                direction: 'forward',
                kind: 'uses',
                label: 'uses',
            });
        }
    }
}

/** Resolve inheritance, traits, DI, property uses, and method call edges across PHP entries. */
export function buildRelationships(entries: ExtractedPhpEntry[]): AnalyzedEdge[] {
    const byFqn = new Map<string, ExtractedPhpEntry>();
    const byFqnLower = new Map<string, ExtractedPhpEntry>();

    for (const entry of entries) {
        if (!byFqn.has(entry.fqn)) byFqn.set(entry.fqn, entry);
        const lower = entry.fqn.toLowerCase();
        if (!byFqnLower.has(lower)) byFqnLower.set(lower, entry);
    }

    linkInheritanceEntries(entries, byFqn, byFqnLower);

    const edges: AnalyzedEdge[] = [];
    const seenEdgeKeys = new Set<string>();
    const addEdge = (edge: AnalyzedEdge): void => {
        const key = [
            edge.from.nodeId,
            edge.from.memberId ?? '',
            edge.to.nodeId,
            edge.to.memberId ?? '',
            edge.style,
            edge.kind,
        ].join('|');
        if (seenEdgeKeys.has(key)) return;
        seenEdgeKeys.add(key);
        edges.push(edge);
    };

    for (const entry of entries) {
        extractEntryStructuralEdges(entry, byFqn, byFqnLower, addEdge);
        for (const impl of entry.methodImpls) {
            scanCallsInMethodBody(
                impl.bodyNode,
                impl.memberId,
                entry,
                impl.localParamTypes,
                byFqn,
                byFqnLower,
                addEdge,
            );
        }
    }

    return edges;
}
