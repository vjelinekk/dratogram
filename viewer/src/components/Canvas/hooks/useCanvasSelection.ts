import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { assignEdgeKeys } from '../../../../../src/core/model/edgeKey.js';
import type { Edge } from '../../../../../src/core/model/types.js';
import { useGlobalShortcuts } from '../../../hooks/useGlobalShortcuts.js';
import { computeCanvasHighlight } from '../../../state/highlight.js';

export interface UseCanvasSelectionParams {
    edges: Edge[];
    hiddenSet: Set<string>;
    collapsedGroupByNode: Map<string, string>;
    groupMembersById: Map<string, Set<string>>;
    selectedNodeId: string | null;
    onSelectNode: (nodeId: string | null) => void;
}

function useSelectionState(
    selectedNodeId: string | null,
    onSelectNode: (nodeId: string | null) => void,
) {
    const [hoveredNode, setHoveredNode] = useState<{
        nodeId: string;
        memberId: string | null;
    } | null>(null);
    const [selectedMember, setSelectedMember] = useState<{
        nodeId: string;
        memberId: string;
    } | null>(null);
    const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
    const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
    const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);
    const [selectedEdgeKey, setSelectedEdgeKey] = useState<string | null>(null);

    const onSelectNodeRef = useRef(onSelectNode);
    useLayoutEffect(() => {
        onSelectNodeRef.current = onSelectNode;
    });

    const effectiveSelectedMember =
        selectedNodeId && selectedMember && selectedMember.nodeId === selectedNodeId
            ? selectedMember
            : null;
    const effectiveSelectedEdgeKey = selectedNodeId === null ? selectedEdgeKey : null;
    const effectiveSelectedGroupId = selectedNodeId === null ? selectedGroupId : null;

    const clearSelection = useCallback(() => {
        setSelectedEdgeKey(null);
        setSelectedGroupId(null);
        setSelectedMember(null);
        onSelectNodeRef.current(null);
    }, []);

    const handleHoverNode = useCallback((nodeId: string | null, memberId?: string | null) => {
        setHoveredNode(nodeId ? { nodeId, memberId: memberId ?? null } : null);
    }, []);

    const handleSelectEdge = useCallback((edgeKey: string) => {
        setSelectedEdgeKey(edgeKey);
        onSelectNodeRef.current(null);
        setSelectedMember(null);
        setSelectedGroupId(null);
    }, []);

    const selectNode = useCallback((nodeId: string, memberId?: string) => {
        onSelectNodeRef.current(nodeId);
        setSelectedMember(memberId ? { nodeId, memberId } : null);
        setSelectedEdgeKey(null);
        setSelectedGroupId(null);
    }, []);

    const selectGroup = useCallback((groupId: string) => {
        onSelectNodeRef.current(null);
        setSelectedMember(null);
        setSelectedEdgeKey(null);
        setSelectedGroupId(groupId);
    }, []);

    const applyFocusSelection = useCallback((nodeId: string | null) => {
        setSelectedEdgeKey(null);
        setSelectedGroupId(null);
        setSelectedMember((prev) => (nodeId && prev && prev.nodeId === nodeId ? prev : null));
        onSelectNodeRef.current(nodeId);
    }, []);

    return {
        hoveredNode,
        selectedMember: effectiveSelectedMember,
        hoveredGroupId,
        selectedGroupId: effectiveSelectedGroupId,
        hoveredEdgeKey,
        selectedEdgeKey: effectiveSelectedEdgeKey,
        setHoveredGroupId,
        setHoveredEdgeKey,
        handleHoverNode,
        handleSelectEdge,
        selectNode,
        selectGroup,
        clearSelection,
        applyFocusSelection,
    };
}

/** Manage hover/selection state and compute canvas highlight sets via state/highlight. */
export function useCanvasSelection(params: UseCanvasSelectionParams) {
    const state = useSelectionState(params.selectedNodeId, params.onSelectNode);
    const { clearSelection } = state;

    const handleEscape = useCallback(
        (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented) {
                clearSelection();
            }
        },
        [clearSelection],
    );
    useGlobalShortcuts(handleEscape);

    const edgeKeysMap = useMemo(() => assignEdgeKeys(params.edges), [params.edges]);
    const highlight = useMemo(
        () =>
            computeCanvasHighlight({
                edges: params.edges,
                edgeKeysMap,
                hiddenNodes: params.hiddenSet,
                collapsedGroupByNode: params.collapsedGroupByNode,
                groupMembersById: params.groupMembersById,
                hoveredEdgeKey: state.hoveredEdgeKey,
                hoveredNode: state.hoveredNode,
                hoveredGroupId: state.hoveredGroupId,
                selectedEdgeKey: state.selectedEdgeKey,
                selectedNodeId: params.selectedNodeId,
                selectedMember: state.selectedMember,
                selectedGroupId: state.selectedGroupId,
            }),
        [
            params.edges,
            edgeKeysMap,
            params.hiddenSet,
            params.collapsedGroupByNode,
            params.groupMembersById,
            state.hoveredEdgeKey,
            state.hoveredNode,
            state.hoveredGroupId,
            state.selectedEdgeKey,
            params.selectedNodeId,
            state.selectedMember,
            state.selectedGroupId,
        ],
    );

    return { ...state, ...highlight };
}
