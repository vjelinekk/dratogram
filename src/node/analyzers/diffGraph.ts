import type {
    AnalyzedClass,
    AnalyzedEdge,
    AnalyzedGraph,
    AnalyzedMethod,
    AnalyzedProperty,
} from './types.js';

export interface ComputeDiffGraphOptions {
    baseGraph: AnalyzedGraph;
    headGraph: AnalyzedGraph;
    /** Optional changed repo-relative paths; when omitted, all classes are compared. */
    changedRelPaths?: Set<string>;
    contextDepth: number;
}

interface DiffClassResult {
    diffed: AnalyzedClass;
    isDiff: boolean;
    isNewClass: boolean;
    newMethodIds: string[];
}

/** Deterministic comparison key identifying an edge across graph snapshots. */
export function edgeComparisonKey(edge: AnalyzedEdge): string {
    return [
        `${edge.from.nodeId}.${edge.from.memberId ?? ''}`,
        `${edge.to.nodeId}.${edge.to.memberId ?? ''}`,
        edge.style,
        edge.direction ?? 'forward',
        edge.kind,
        edge.label ?? '',
    ].join('|');
}

function isMethodChanged(base: AnalyzedMethod, head: AnalyzedMethod): boolean {
    return (
        base.visibility !== head.visibility ||
        base.params !== head.params ||
        (base.returnType ?? '') !== (head.returnType ?? '') ||
        (base.bodySignature ?? '') !== (head.bodySignature ?? '')
    );
}

function areStringSetsEqual(a: Set<string>, b: Set<string>): boolean {
    if (a.size !== b.size) return false;
    for (const item of a) {
        if (!b.has(item)) return false;
    }
    return true;
}

function buildOutgoingClassRelMap(edges: AnalyzedEdge[]): Map<string, Set<string>> {
    const map = new Map<string, Set<string>>();
    for (const edge of edges) {
        if (edge.from.memberId !== undefined || edge.kind === 'call') continue;
        let set = map.get(edge.from.nodeId);
        if (!set) {
            set = new Set<string>();
            map.set(edge.from.nodeId, set);
        }
        set.add(edgeComparisonKey(edge));
    }
    return map;
}

function arePropsEqual(a: AnalyzedProperty[], b: AnalyzedProperty[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (
            a[i].visibility !== b[i].visibility ||
            a[i].name !== b[i].name ||
            (a[i].type ?? '') !== (b[i].type ?? '')
        ) {
            return false;
        }
    }
    return true;
}

function cloneClassWithMethods(
    cls: AnalyzedClass,
    status: AnalyzedClass['status'],
    methods: AnalyzedMethod[],
): AnalyzedClass {
    return {
        ...cls,
        props: cls.props.map((p) => ({ ...p })),
        methods,
        status,
    };
}

function diffSingleClass(
    headCls: AnalyzedClass,
    baseCls: AnalyzedClass | undefined,
    fileChanged: boolean,
    baseClassRels: Set<string>,
    headClassRels: Set<string>,
): DiffClassResult {
    if (!baseCls) {
        if (!fileChanged) {
            return {
                diffed: cloneClassWithMethods(
                    headCls,
                    'unchanged',
                    headCls.methods.map((m) => ({ ...m })),
                ),
                isDiff: false,
                isNewClass: false,
                newMethodIds: [],
            };
        }
        const newMethodIds: string[] = [];
        const methods = headCls.methods.map((m) => {
            newMethodIds.push(m.id);
            return { ...m, status: 'new' as const, tag: 'NOVÁ' };
        });
        return {
            diffed: cloneClassWithMethods(headCls, 'new', methods),
            isDiff: true,
            isNewClass: true,
            newMethodIds,
        };
    }

    if (!fileChanged) {
        return {
            diffed: cloneClassWithMethods(
                headCls,
                'unchanged',
                headCls.methods.map((m) => ({ ...m })),
            ),
            isDiff: false,
            isNewClass: false,
            newMethodIds: [],
        };
    }

    const baseMethodById = new Map<string, AnalyzedMethod>(baseCls.methods.map((m) => [m.id, m]));
    const headMethodIds = new Set<string>(headCls.methods.map((m) => m.id));
    const mergedMethods: AnalyzedMethod[] = [];
    const newMethodIds: string[] = [];
    let hasChanges =
        headCls.kind !== baseCls.kind ||
        !arePropsEqual(baseCls.props, headCls.props) ||
        !areStringSetsEqual(baseClassRels, headClassRels);

    for (const headMethod of headCls.methods) {
        const baseMethod = baseMethodById.get(headMethod.id);
        if (!baseMethod) {
            hasChanges = true;
            newMethodIds.push(headMethod.id);
            mergedMethods.push({ ...headMethod, status: 'new', tag: 'NOVÁ' });
        } else if (isMethodChanged(baseMethod, headMethod)) {
            hasChanges = true;
            mergedMethods.push({ ...headMethod, status: 'changed', tag: 'ZMĚNA' });
        } else {
            mergedMethods.push({ ...headMethod });
        }
    }

    for (const baseMethod of baseCls.methods) {
        if (!headMethodIds.has(baseMethod.id)) {
            hasChanges = true;
            mergedMethods.push({ ...baseMethod, status: 'removed', tag: 'ODEBRÁNA' });
        }
    }

    const status = hasChanges ? 'changed' : 'unchanged';
    return {
        diffed: cloneClassWithMethods(headCls, status, mergedMethods),
        isDiff: status === 'changed',
        isNewClass: false,
        newMethodIds,
    };
}

function runContextBfs(seeds: Set<string>, edges: AnalyzedEdge[], maxDepth: number): Set<string> {
    const visited = new Set<string>(seeds);
    if (maxDepth <= 0 || seeds.size === 0) {
        return visited;
    }

    const adj = new Map<string, Set<string>>();
    const link = (a: string, b: string): void => {
        let set = adj.get(a);
        if (!set) {
            set = new Set<string>();
            adj.set(a, set);
        }
        set.add(b);
    };

    for (const edge of edges) {
        if (edge.from.nodeId === edge.to.nodeId) continue;
        link(edge.from.nodeId, edge.to.nodeId);
        link(edge.to.nodeId, edge.from.nodeId);
    }

    const queue: Array<{ id: string; depth: number }> = [];
    for (const seed of seeds) {
        queue.push({ id: seed, depth: 0 });
    }

    let headIdx = 0;
    while (headIdx < queue.length) {
        const { id, depth } = queue[headIdx++];
        if (depth >= maxDepth) continue;
        const neighbors = adj.get(id);
        if (!neighbors) continue;
        for (const neighbor of neighbors) {
            if (!visited.has(neighbor)) {
                visited.add(neighbor);
                queue.push({ id: neighbor, depth: depth + 1 });
            }
        }
    }

    return visited;
}

function filterAndAnnotateEdges(
    headEdges: AnalyzedEdge[],
    includedClassIds: Set<string>,
    baseEdgeKeys: Set<string>,
    newClassIds: Set<string>,
    newMethodKeys: Set<string>,
): AnalyzedEdge[] {
    const includedEdges: AnalyzedEdge[] = [];
    for (const edge of headEdges) {
        if (!includedClassIds.has(edge.from.nodeId) || !includedClassIds.has(edge.to.nodeId)) {
            continue;
        }

        const isNewEdge =
            !baseEdgeKeys.has(edgeComparisonKey(edge)) ||
            newClassIds.has(edge.from.nodeId) ||
            newClassIds.has(edge.to.nodeId) ||
            (edge.from.memberId !== undefined &&
                newMethodKeys.has(`${edge.from.nodeId}.${edge.from.memberId}`)) ||
            (edge.to.memberId !== undefined &&
                newMethodKeys.has(`${edge.to.nodeId}.${edge.to.memberId}`));

        includedEdges.push({
            ...edge,
            from: { ...edge.from },
            to: { ...edge.to },
            ...(isNewEdge ? { status: 'new' as const } : {}),
        });
    }
    return includedEdges;
}

/**
 * Compute a pure diffed `AnalyzedGraph` between `baseGraph` and `headGraph`,
 * tagging `new`/`changed`/`removed` classes, methods, and edges and expanding
 * `unchanged` context neighbors up to undirected BFS `contextDepth`.
 */
export function computeDiffGraph(options: ComputeDiffGraphOptions): AnalyzedGraph {
    const { baseGraph, headGraph, changedRelPaths, contextDepth } = options;
    if (changedRelPaths !== undefined && changedRelPaths.size === 0) {
        return { classes: [], edges: [] };
    }

    const isFileChanged = (relPath: string): boolean =>
        changedRelPaths === undefined || changedRelPaths.has(relPath);

    const baseClassById = new Map<string, AnalyzedClass>(
        baseGraph.classes.map((cls) => [cls.id, cls]),
    );
    const headClassById = new Map<string, AnalyzedClass>(
        headGraph.classes.map((cls) => [cls.id, cls]),
    );

    const baseEdgeKeys = new Set<string>(baseGraph.edges.map(edgeComparisonKey));
    const baseClassRelMap = buildOutgoingClassRelMap(baseGraph.edges);
    const headClassRelMap = buildOutgoingClassRelMap(headGraph.edges);
    const emptyRelSet = new Set<string>();

    const diffClassIds = new Set<string>();
    const newClassIds = new Set<string>();
    const newMethodKeys = new Set<string>();
    const diffedHeadClasses: AnalyzedClass[] = [];

    for (const headCls of headGraph.classes) {
        const res = diffSingleClass(
            headCls,
            baseClassById.get(headCls.id),
            isFileChanged(headCls.file),
            baseClassRelMap.get(headCls.id) ?? emptyRelSet,
            headClassRelMap.get(headCls.id) ?? emptyRelSet,
        );
        diffedHeadClasses.push(res.diffed);
        if (res.isDiff) diffClassIds.add(headCls.id);
        if (res.isNewClass) newClassIds.add(headCls.id);
        for (const mId of res.newMethodIds) {
            newMethodKeys.add(`${headCls.id}.${mId}`);
        }
    }

    const removedClasses: AnalyzedClass[] = [];
    for (const baseCls of baseGraph.classes) {
        if (!headClassById.has(baseCls.id) && isFileChanged(baseCls.file)) {
            diffClassIds.add(baseCls.id);
            const removedMethods: AnalyzedMethod[] = baseCls.methods.map((m) => ({
                ...m,
                status: 'removed',
                tag: 'ODEBRÁNA',
            }));
            removedClasses.push(cloneClassWithMethods(baseCls, 'removed', removedMethods));
        }
    }

    if (diffClassIds.size === 0) {
        return { classes: [], edges: [] };
    }

    const visibleNodeIds = runContextBfs(diffClassIds, headGraph.edges, Math.max(0, contextDepth));
    const includedClasses: AnalyzedClass[] = [
        ...diffedHeadClasses.filter((cls) => visibleNodeIds.has(cls.id)),
        ...removedClasses,
    ];
    const includedClassIds = new Set<string>(includedClasses.map((cls) => cls.id));
    const includedEdges = filterAndAnnotateEdges(
        headGraph.edges,
        includedClassIds,
        baseEdgeKeys,
        newClassIds,
        newMethodKeys,
    );

    return { classes: includedClasses, edges: includedEdges };
}
