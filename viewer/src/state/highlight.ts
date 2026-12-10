import { assignEdgeKeys } from '../../../src/core/model/edgeKey.js';
import type { Edge } from '../../../src/core/model/types.js';

export interface ActiveHighlightTarget {
    nodeId?: string;
    memberId?: string | null;
    groupId?: string;
    edgeKey?: string;
}

export interface ComputeCanvasHighlightInput {
    edges: Edge[];
    edgeKeysMap?: Map<Edge, string>;
    hiddenNodes: Set<string>;
    collapsedGroupByNode: Map<string, string>;
    groupMembersById: Map<string, Set<string>>;
    hoveredEdgeKey: string | null;
    hoveredNode: { nodeId: string; memberId: string | null } | null;
    hoveredGroupId: string | null;
    selectedEdgeKey: string | null;
    selectedNodeId: string | null;
    selectedMember: { nodeId: string; memberId: string } | null;
    selectedGroupId: string | null;
}

export interface CanvasHighlightResult {
    activeTarget: ActiveHighlightTarget | null;
    highlightedNodeIds: Set<string>;
    highlightedEdgeKeys: Set<string>;
    highlightedGroupIds: Set<string>;
    hasAnyHighlight: boolean;
}

/** Return true if the given edge matches the active hover/selection highlight target. */
export function edgeMatchesTarget(
    edge: Edge,
    edgeKey: string,
    target: ActiveHighlightTarget | null,
    collapsedGroupByNode: Map<string, string>,
    groupMembersById: Map<string, Set<string>>,
): boolean {
    if (!target) return false;
    if (target.edgeKey) {
        return target.edgeKey === edgeKey;
    }
    if (target.groupId) {
        const members = groupMembersById.get(target.groupId);
        if (!members) return false;
        const fromIn = members.has(edge.from.nodeId);
        const toIn = members.has(edge.to.nodeId);
        const isCollapsed =
            collapsedGroupByNode.get(edge.from.nodeId) === target.groupId ||
            collapsedGroupByNode.get(edge.to.nodeId) === target.groupId;
        if (isCollapsed) {
            return fromIn !== toIn;
        }
        return fromIn || toIn;
    }
    if (target.nodeId) {
        if (target.memberId) {
            return (
                (edge.from.nodeId === target.nodeId && edge.from.memberId === target.memberId) ||
                (edge.to.nodeId === target.nodeId && edge.to.memberId === target.memberId)
            );
        }
        return edge.from.nodeId === target.nodeId || edge.to.nodeId === target.nodeId;
    }
    return false;
}

function resolveActiveTarget(input: ComputeCanvasHighlightInput): ActiveHighlightTarget | null {
    if (input.hoveredEdgeKey) return { edgeKey: input.hoveredEdgeKey };
    if (input.hoveredNode) {
        return { nodeId: input.hoveredNode.nodeId, memberId: input.hoveredNode.memberId };
    }
    if (input.hoveredGroupId) return { groupId: input.hoveredGroupId };
    if (input.selectedEdgeKey) return { edgeKey: input.selectedEdgeKey };
    if (input.selectedNodeId) {
        return {
            nodeId: input.selectedNodeId,
            memberId:
                input.selectedMember?.nodeId === input.selectedNodeId
                    ? input.selectedMember.memberId
                    : undefined,
        };
    }
    if (input.selectedGroupId) return { groupId: input.selectedGroupId };
    return null;
}

/** Compute active target and highlighted nodes, edges, and groups from hover/selection state. */
export function computeCanvasHighlight(input: ComputeCanvasHighlightInput): CanvasHighlightResult {
    const activeTarget = resolveActiveTarget(input);
    const highlightedNodeIds = new Set<string>();
    const highlightedEdgeKeys = new Set<string>();
    const highlightedGroupIds = new Set<string>();

    if (!activeTarget) {
        return {
            activeTarget: null,
            highlightedNodeIds,
            highlightedEdgeKeys,
            highlightedGroupIds,
            hasAnyHighlight: false,
        };
    }

    if (activeTarget.nodeId) {
        highlightedNodeIds.add(activeTarget.nodeId);
    }
    if (activeTarget.groupId) {
        highlightedGroupIds.add(activeTarget.groupId);
        const members = input.groupMembersById.get(activeTarget.groupId);
        if (members) {
            for (const m of members) highlightedNodeIds.add(m);
        }
    }

    const edgeKeysMap = input.edgeKeysMap ?? assignEdgeKeys(input.edges);

    for (const edge of input.edges) {
        if (input.hiddenNodes.has(edge.from.nodeId) || input.hiddenNodes.has(edge.to.nodeId)) {
            continue;
        }
        const fromGrp = input.collapsedGroupByNode.get(edge.from.nodeId);
        const toGrp = input.collapsedGroupByNode.get(edge.to.nodeId);
        if (fromGrp && fromGrp === toGrp) continue;

        const edgeKey = edgeKeysMap.get(edge) ?? `${edge.from.nodeId}->${edge.to.nodeId}`;
        const matches = edgeMatchesTarget(
            edge,
            edgeKey,
            activeTarget,
            input.collapsedGroupByNode,
            input.groupMembersById,
        );

        if (matches) {
            highlightedEdgeKeys.add(edgeKey);
            if (fromGrp) highlightedGroupIds.add(fromGrp);
            else highlightedNodeIds.add(edge.from.nodeId);

            if (toGrp) highlightedGroupIds.add(toGrp);
            else highlightedNodeIds.add(edge.to.nodeId);
        }
    }

    return {
        activeTarget,
        highlightedNodeIds,
        highlightedEdgeKeys,
        highlightedGroupIds,
        hasAnyHighlight: true,
    };
}
