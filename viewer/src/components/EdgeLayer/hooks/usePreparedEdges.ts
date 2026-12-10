import { useMemo } from 'react';
import { assignEdgeKeys, formatEndpoint } from '../../../../../src/core/model/edgeKey.js';
import type {
    DetailLevel,
    Edge,
    EdgeMode,
    Point,
    StatusKind,
} from '../../../../../src/core/model/types.js';
import { type Rect, type RoutedEdge, routeEdgeBetweenRects } from '../../../geometry/edgeRouter.js';
import { type ActiveHighlightTarget, edgeMatchesTarget } from '../../../state/highlight.js';

export interface PreparedEdge {
    edge: Edge;
    key: string;
    routed: RoutedEdge;
    bendPoints: Point[];
    highlighted: boolean;
    dimmed: boolean;
    color: string;
}

interface VisibleEdgeCandidate {
    edge: Edge;
    key: string;
    fromRect: Rect;
    toRect: Rect;
    fromMemberY?: number;
    toMemberY?: number;
    laneKey: string;
    highlighted: boolean;
}

const EDGE_STATUS_COLORS: Record<StatusKind, string> = {
    unchanged: '#64748B',
    changed: '#D97706',
    new: '#10B981',
    proposed: '#8B5CF6',
    removed: '#EF4444',
    reference: '#64748B',
};

function resolveEdgeColor(edge: Edge, highlighted: boolean, darkMode: boolean): string {
    if (edge.color && edge.color.trim().length > 0) {
        return edge.color.trim();
    }
    if (edge.status && edge.status !== 'unchanged') {
        return EDGE_STATUS_COLORS[edge.status] ?? EDGE_STATUS_COLORS.unchanged;
    }
    if (highlighted) {
        return darkMode ? '#38BDF8' : '#0284C7';
    }
    return '#64748B';
}

/** Build a DOM-safe SVG marker ID prefix for an edge color string. */
export function markerIdForColor(color: string): string {
    return `dg-arrow-${color.replace(/[^a-zA-Z0-9]/g, '_')}`;
}

function resolveMemberAnchorY(
    rect: Rect,
    nodeId: string,
    memberId: string | undefined,
    collapsedGroup: string | undefined,
    detailLevel: DetailLevel,
    methodOffsets: Record<string, Record<string, number>>,
): number | undefined {
    if (collapsedGroup || detailLevel === 'classes' || !memberId) {
        return undefined;
    }
    const offset = methodOffsets[nodeId]?.[memberId];
    return offset !== undefined ? rect.y + offset : undefined;
}

function buildLaneKey(
    edge: Edge,
    fromCollapsedGroup: string | undefined,
    toCollapsedGroup: string | undefined,
    detailLevel: DetailLevel,
): string {
    const visualFrom = fromCollapsedGroup
        ? `group:${fromCollapsedGroup}`
        : formatEndpoint(
              edge.from.nodeId,
              detailLevel !== 'classes' ? edge.from.memberId : undefined,
          );
    const visualTo = toCollapsedGroup
        ? `group:${toCollapsedGroup}`
        : formatEndpoint(edge.to.nodeId, detailLevel !== 'classes' ? edge.to.memberId : undefined);
    return visualFrom <= visualTo ? `${visualFrom}|${visualTo}` : `${visualTo}|${visualFrom}`;
}

export interface UsePreparedEdgesParams {
    edges: Edge[];
    edgeMode: EdgeMode;
    detailLevel: DetailLevel;
    darkMode: boolean;
    nodeRects: Record<string, Rect>;
    methodOffsets: Record<string, Record<string, number>>;
    collapsedGroupByNode: Map<string, string>;
    groupRects: Record<string, Rect>;
    groupMembersById: Map<string, Set<string>>;
    hiddenNodes: Set<string>;
    edgeBendPoints: Record<string, { bendPoints: Point[] }>;
    activeTarget: ActiveHighlightTarget | null;
    selectedEdgeKey: string | null;
    hoveredEdgeKey: string | null;
}

function collectVisibleCandidates(
    params: UsePreparedEdgesParams,
    edgeKeysMap: Map<Edge, string>,
): { candidates: VisibleEdgeCandidate[]; laneGroups: Map<string, VisibleEdgeCandidate[]> } {
    const candidates: VisibleEdgeCandidate[] = [];
    const laneGroups = new Map<string, VisibleEdgeCandidate[]>();

    for (const edge of params.edges) {
        if (params.hiddenNodes.has(edge.from.nodeId) || params.hiddenNodes.has(edge.to.nodeId)) {
            continue;
        }
        const fromGrp = params.collapsedGroupByNode.get(edge.from.nodeId);
        const toGrp = params.collapsedGroupByNode.get(edge.to.nodeId);
        if (fromGrp && fromGrp === toGrp) continue;

        const fromRect = fromGrp ? params.groupRects[fromGrp] : params.nodeRects[edge.from.nodeId];
        const toRect = toGrp ? params.groupRects[toGrp] : params.nodeRects[edge.to.nodeId];
        if (!fromRect || !toRect) continue;

        const key = edgeKeysMap.get(edge) ?? `${edge.from.nodeId}->${edge.to.nodeId}`;
        const highlighted =
            params.selectedEdgeKey === key ||
            params.hoveredEdgeKey === key ||
            edgeMatchesTarget(
                edge,
                key,
                params.activeTarget,
                params.collapsedGroupByNode,
                params.groupMembersById,
            );
        if (params.edgeMode === 'focus' && !highlighted) continue;

        const laneKey = buildLaneKey(edge, fromGrp, toGrp, params.detailLevel);
        const candidate: VisibleEdgeCandidate = {
            edge,
            key,
            fromRect,
            toRect,
            fromMemberY: resolveMemberAnchorY(
                fromRect,
                edge.from.nodeId,
                edge.from.memberId,
                fromGrp,
                params.detailLevel,
                params.methodOffsets,
            ),
            toMemberY: resolveMemberAnchorY(
                toRect,
                edge.to.nodeId,
                edge.to.memberId,
                toGrp,
                params.detailLevel,
                params.methodOffsets,
            ),
            laneKey,
            highlighted,
        };
        candidates.push(candidate);
        const list = laneGroups.get(laneKey);
        if (list) list.push(candidate);
        else laneGroups.set(laneKey, [candidate]);
    }

    return { candidates, laneGroups };
}

/** Group visible edges into parallel lanes and memoize orthogonal edge routing. */
export function usePreparedEdges(params: UsePreparedEdgesParams): PreparedEdge[] {
    const {
        edges,
        edgeMode,
        detailLevel,
        darkMode,
        nodeRects,
        methodOffsets,
        collapsedGroupByNode,
        groupRects,
        groupMembersById,
        hiddenNodes,
        edgeBendPoints,
        activeTarget,
        selectedEdgeKey,
        hoveredEdgeKey,
    } = params;
    const edgeKeysMap = useMemo(() => assignEdgeKeys(edges), [edges]);

    return useMemo<PreparedEdge[]>(() => {
        if (edgeMode === 'none') {
            return [];
        }
        const resolvedParams: UsePreparedEdgesParams = {
            edges,
            edgeMode,
            detailLevel,
            darkMode,
            nodeRects,
            methodOffsets,
            collapsedGroupByNode,
            groupRects,
            groupMembersById,
            hiddenNodes,
            edgeBendPoints,
            activeTarget,
            selectedEdgeKey,
            hoveredEdgeKey,
        };
        const { candidates, laneGroups } = collectVisibleCandidates(resolvedParams, edgeKeysMap);
        const hasFocus = Boolean(activeTarget || selectedEdgeKey || hoveredEdgeKey);

        return candidates.map((candidate) => {
            const lane = laneGroups.get(candidate.laneKey) ?? [candidate];
            const parallelIndex = lane.indexOf(candidate);
            const bendPoints = edgeBendPoints[candidate.key]?.bendPoints ?? [];

            const routed = routeEdgeBetweenRects({
                key: candidate.key,
                fromRect: candidate.fromRect,
                toRect: candidate.toRect,
                fromMemberY: candidate.fromMemberY,
                toMemberY: candidate.toMemberY,
                bendPoints,
                parallelIndex,
                parallelCount: lane.length,
            });

            return {
                edge: candidate.edge,
                key: candidate.key,
                routed,
                bendPoints,
                highlighted: candidate.highlighted,
                dimmed: hasFocus && !candidate.highlighted,
                color: resolveEdgeColor(candidate.edge, candidate.highlighted, darkMode),
            };
        });
    }, [
        edges,
        edgeMode,
        detailLevel,
        darkMode,
        nodeRects,
        methodOffsets,
        collapsedGroupByNode,
        groupRects,
        groupMembersById,
        hiddenNodes,
        edgeBendPoints,
        activeTarget,
        selectedEdgeKey,
        hoveredEdgeKey,
        edgeKeysMap,
    ]);
}
