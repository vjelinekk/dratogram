import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { assignEdgeKeys } from '@core/model/index.js';
import type { Edge } from '@core/model/index.js';
import { useGlobalShortcuts } from '../../../hooks/useGlobalShortcuts.js';
import { computeCanvasHighlight } from '../../../state/highlight.js';
import {
    type HoveredTarget,
    isSameHoveredTarget,
    resolveHoveredTarget,
} from '../../../state/hoverTarget.js';

export interface UseCanvasSelectionParams {
    edges: Edge[];
    hiddenSet: Set<string>;
    collapsedGroupByNode: Map<string, string>;
    groupMembersById: Map<string, Set<string>>;
    selectedNodeId: string | null;
    onSelectNode: (nodeId: string | null) => void;
}

function sanitizeHoveredTarget(
    target: HoveredTarget | null,
    hiddenSet: Set<string>,
    collapsedGroupByNode: Map<string, string>,
): HoveredTarget | null {
    if (!target) return null;
    if (target.kind === 'node') {
        if (hiddenSet.has(target.nodeId) || collapsedGroupByNode.has(target.nodeId)) {
            return null;
        }
    }
    return target;
}

function useSelectionState(
    selectedNodeId: string | null,
    onSelectNode: (nodeId: string | null) => void,
) {
    const [hoveredTarget, setHoveredTarget] = useState<HoveredTarget | null>(null);
    const [selectedMember, setSelectedMember] = useState<{
        nodeId: string;
        memberId: string;
    } | null>(null);
    const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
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

    const clearHover = useCallback(() => {
        setHoveredTarget((prev) => (prev === null ? prev : null));
    }, []);

    const handleViewportMouseOver = useCallback((e: React.MouseEvent) => {
        const resolved = resolveHoveredTarget(e.target);
        if (resolved === 'preserve') return;
        setHoveredTarget((prev) => (isSameHoveredTarget(prev, resolved) ? prev : resolved));
    }, []);

    const clearSelection = useCallback(() => {
        setSelectedEdgeKey(null);
        setSelectedGroupId(null);
        setSelectedMember(null);
        onSelectNodeRef.current(null);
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
        hoveredTarget,
        selectedMember: effectiveSelectedMember,
        selectedGroupId: effectiveSelectedGroupId,
        selectedEdgeKey: effectiveSelectedEdgeKey,
        clearHover,
        handleViewportMouseOver,
        handleViewportMouseLeave: clearHover,
        handleSelectEdge,
        selectNode,
        selectGroup,
        clearSelection,
        applyFocusSelection,
    };
}

/** Manage unified delegated hover/selection state and compute canvas highlight sets via state/highlight. */
export function useCanvasSelection(params: UseCanvasSelectionParams) {
    const state = useSelectionState(params.selectedNodeId, params.onSelectNode);
    const { clearSelection, clearHover } = state;

    const handleEscape = useCallback(
        (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented) {
                clearSelection();
            }
        },
        [clearSelection],
    );
    useGlobalShortcuts(handleEscape);

    useEffect(() => {
        window.addEventListener('blur', clearHover);
        return () => window.removeEventListener('blur', clearHover);
    }, [clearHover]);

    const effectiveHover = useMemo(
        () =>
            sanitizeHoveredTarget(
                state.hoveredTarget,
                params.hiddenSet,
                params.collapsedGroupByNode,
            ),
        [state.hoveredTarget, params.hiddenSet, params.collapsedGroupByNode],
    );
    const hoveredNode = useMemo(
        () =>
            effectiveHover?.kind === 'node'
                ? { nodeId: effectiveHover.nodeId, memberId: effectiveHover.memberId }
                : null,
        [effectiveHover],
    );
    const hoveredGroupId = effectiveHover?.kind === 'group' ? effectiveHover.groupId : null;
    const hoveredEdgeKey = effectiveHover?.kind === 'edge' ? effectiveHover.edgeKey : null;

    const edgeKeysMap = useMemo(() => assignEdgeKeys(params.edges), [params.edges]);
    const highlight = useMemo(
        () =>
            computeCanvasHighlight({
                edges: params.edges,
                edgeKeysMap,
                hiddenNodes: params.hiddenSet,
                collapsedGroupByNode: params.collapsedGroupByNode,
                groupMembersById: params.groupMembersById,
                hoveredEdgeKey,
                hoveredNode,
                hoveredGroupId,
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
            hoveredEdgeKey,
            hoveredNode,
            hoveredGroupId,
            state.selectedEdgeKey,
            params.selectedNodeId,
            state.selectedMember,
            state.selectedGroupId,
        ],
    );

    return {
        ...state,
        hoveredTarget: effectiveHover,
        hoveredNode,
        hoveredGroupId,
        hoveredEdgeKey,
        ...highlight,
    };
}
