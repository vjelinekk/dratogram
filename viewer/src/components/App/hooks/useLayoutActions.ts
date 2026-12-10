import type React from 'react';
import { useCallback, useState } from 'react';
import { computeInitialLayout } from '../../../../../src/core/layout/autoLayout.js';
import { mergeLayout } from '../../../../../src/core/layout/merge.js';
import { parseLayoutJson, serializeLayoutJson } from '../../../../../src/core/layout/schema.js';
import type {
    DetailLevel,
    EdgeMode,
    LayoutFile,
    Point,
} from '../../../../../src/core/model/types.js';
import {
    advanceDraftSession,
    getSafeStorage,
    pruneLayoutForExport,
    safeClearDraft,
    saveLayoutExport,
} from '../../../state/persistence.js';
import {
    createView,
    deleteView,
    duplicateView,
    renameView,
    setNodesVisibility,
    toggleNodeVisibility,
    unhideNewNodes,
} from '../../../state/viewsState.js';
import type { CanvasHandle } from '../../Canvas/Canvas.js';
import type { useLayoutDocument } from './useLayoutDocument.js';

type LayoutDoc = ReturnType<typeof useLayoutDocument>;

function useCanvasItemActions(
    doc: LayoutDoc,
    setSelectedNodeId: React.Dispatch<React.SetStateAction<string | null>>,
) {
    const { payload, applyActiveViewUpdate, updateActiveView } = doc;

    const handleMoveNode = useCallback(
        (nodeId: string, pos: Point) => {
            updateActiveView((v) => ({ ...v, nodes: { ...v.nodes, [nodeId]: pos } }));
        },
        [updateActiveView],
    );

    const handleMoveNodesBatch = useCallback(
        (updates: Record<string, Point>) => {
            updateActiveView((v) => ({ ...v, nodes: { ...v.nodes, ...updates } }));
        },
        [updateActiveView],
    );

    const handleMoveNote = useCallback(
        (noteId: string, pos: Point) => {
            updateActiveView((v) => ({
                ...v,
                notes: { ...v.notes, [noteId]: { ...v.notes[noteId], x: pos.x, y: pos.y } },
            }));
        },
        [updateActiveView],
    );

    const handleResizeNote = useCallback(
        (noteId: string, width: number) => {
            const idx = payload.diagram.notes.findIndex((n) => n.id === noteId);
            const fallbackY = idx >= 0 ? 80 + idx * 140 : 80;
            updateActiveView((v) => ({
                ...v,
                notes: {
                    ...v.notes,
                    [noteId]: { ...(v.notes[noteId] ?? { x: 80, y: fallbackY }), width },
                },
            }));
        },
        [payload.diagram.notes, updateActiveView],
    );

    const handleToggleGroupCollapse = useCallback(
        (groupId: string) => {
            updateActiveView((v) => ({
                ...v,
                groups: { ...v.groups, [groupId]: { collapsed: !v.groups[groupId]?.collapsed } },
            }));
        },
        [updateActiveView],
    );

    const handleUpdateEdgeBendPoints = useCallback(
        (edgeKey: string, bendPoints: Point[]) => {
            updateActiveView((v) => {
                const nextEdges = { ...v.edges };
                if (bendPoints.length === 0) delete nextEdges[edgeKey];
                else nextEdges[edgeKey] = { bendPoints };
                return { ...v, edges: nextEdges };
            });
        },
        [updateActiveView],
    );

    const handleChangeViewport = useCallback(
        (viewport: LayoutFile['views'][string]['viewport']) => {
            applyActiveViewUpdate((v) => ({ ...v, viewport }), false);
        },
        [applyActiveViewUpdate],
    );

    const handleHideNode = useCallback(
        (nodeId: string) => {
            updateActiveView((v) =>
                v.hiddenNodes.includes(nodeId)
                    ? v
                    : { ...v, hiddenNodes: [...v.hiddenNodes, nodeId] },
            );
            setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
        },
        [updateActiveView, setSelectedNodeId],
    );

    return {
        handleMoveNode,
        handleMoveNodesBatch,
        handleMoveNote,
        handleResizeNote,
        handleToggleGroupCollapse,
        handleUpdateEdgeBendPoints,
        handleChangeViewport,
        handleHideNode,
    };
}

function useNodeVisibilityActions(
    doc: LayoutDoc,
    setSelectedNodeId: React.Dispatch<React.SetStateAction<string | null>>,
    setFocusTarget: React.Dispatch<React.SetStateAction<{ id: string; nonce: number } | null>>,
) {
    const { activeViewId, newNodesByView, setNewNodesByView, mutateLayout } = doc;

    const handleRevealNewNodes = useCallback(
        (viewId: string) => {
            const ids = newNodesByView[viewId] ?? [];
            if (ids.length === 0) return;
            mutateLayout((prev) => unhideNewNodes(prev, ids, viewId));
            setNewNodesByView((prev) => {
                const next = { ...prev };
                delete next[viewId];
                return next;
            });
        },
        [mutateLayout, newNodesByView, setNewNodesByView],
    );

    const handleToggleNodeVisibility = useCallback(
        (nodeId: string) => {
            mutateLayout((prev) => toggleNodeVisibility(prev, nodeId, activeViewId));
            setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
        },
        [mutateLayout, activeViewId, setSelectedNodeId],
    );

    const handleSetNodesVisibility = useCallback(
        (nodeIds: string[], visible: boolean) => {
            mutateLayout((prev) => setNodesVisibility(prev, nodeIds, visible, activeViewId));
            if (!visible) {
                const hiddenNow = new Set(nodeIds);
                setSelectedNodeId((prev) => (prev && hiddenNow.has(prev) ? null : prev));
            }
        },
        [mutateLayout, activeViewId, setSelectedNodeId],
    );

    const handleSelectSearchTarget = useCallback(
        (targetId: string, isHiddenNode: boolean) => {
            if (isHiddenNode) {
                mutateLayout((prev) => toggleNodeVisibility(prev, targetId, activeViewId));
            }
            setFocusTarget((prev) => ({ id: targetId, nonce: (prev?.nonce ?? 0) + 1 }));
        },
        [mutateLayout, activeViewId, setFocusTarget],
    );

    return {
        handleRevealNewNodes,
        handleToggleNodeVisibility,
        handleSetNodesVisibility,
        handleSelectSearchTarget,
    };
}

function useViewActions(
    doc: LayoutDoc,
    setSelectedNodeId: React.Dispatch<React.SetStateAction<string | null>>,
    setFocusTarget: React.Dispatch<React.SetStateAction<{ id: string; nonce: number } | null>>,
) {
    const { setNewNodesByView, mutateLayout } = doc;

    const handleSwitchView = useCallback(
        (viewId: string) => {
            mutateLayout((prev) =>
                Object.hasOwn(prev.views, viewId) ? { ...prev, currentView: viewId } : prev,
            );
            setSelectedNodeId(null);
        },
        [mutateLayout, setSelectedNodeId],
    );

    const handleCreateView = useCallback(
        (label: string) => {
            mutateLayout((prev) => createView(prev, label));
            setSelectedNodeId(null);
        },
        [mutateLayout, setSelectedNodeId],
    );

    const handleDuplicateView = useCallback(
        (viewId: string) => {
            mutateLayout((prev) => duplicateView(prev, viewId));
            setSelectedNodeId(null);
        },
        [mutateLayout, setSelectedNodeId],
    );

    const handleRenameView = useCallback(
        (viewId: string, label: string) => {
            mutateLayout((prev) => renameView(prev, viewId, label));
        },
        [mutateLayout],
    );

    const handleDeleteView = useCallback(
        (viewId: string) => {
            if (viewId === 'default') return;
            mutateLayout((prev) => deleteView(prev, viewId));
            setNewNodesByView((prev) => {
                if (!Object.hasOwn(prev, viewId)) return prev;
                const next = { ...prev };
                delete next[viewId];
                return next;
            });
            setSelectedNodeId(null);
        },
        [mutateLayout, setNewNodesByView, setSelectedNodeId],
    );

    const visibility = useNodeVisibilityActions(doc, setSelectedNodeId, setFocusTarget);

    return {
        handleSwitchView,
        handleCreateView,
        handleDuplicateView,
        handleRenameView,
        handleDeleteView,
        ...visibility,
    };
}

function useLayoutIoActions(params: {
    doc: LayoutDoc;
    canvasRef: React.RefObject<CanvasHandle | null>;
    showToast: (message: string) => void;
    setSelectedNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setFitNonce: React.Dispatch<React.SetStateAction<number>>;
}) {
    const { doc, canvasRef, showToast, setSelectedNodeId, setFitNonce } = params;
    const [isAutoLayoutRunning, setIsAutoLayoutRunning] = useState(false);

    const handleExportLayout = useCallback(
        async (mode: 'download' | 'copy' | 'fsaa') => {
            try {
                const pruned = pruneLayoutForExport(doc.layout, doc.payload.diagram);
                const outcome = await saveLayoutExport(
                    pruned,
                    doc.payload.suggestedLayoutFilename,
                    mode,
                );
                if (outcome === 'downloaded' || outcome === 'saved') {
                    doc.clearPendingDraftWrite();
                    safeClearDraft(getSafeStorage(), doc.draftKey);
                    doc.setDraftSession((prev) => advanceDraftSession(prev, 'saved'));
                    doc.setLayout(pruned);
                    doc.setBaselineJson(serializeLayoutJson(pruned));
                    showToast(outcome === 'saved' ? 'Layout uložen' : 'Layout stažen');
                } else if (outcome === 'copied') {
                    showToast('Layout JSON zkopírován');
                }
            } catch (err) {
                if (err instanceof DOMException && err.name === 'AbortError') return;
                showToast(err instanceof Error ? err.message : 'Uložení layoutu selhalo.');
            }
        },
        [doc, showToast],
    );

    const handleImportLayoutFile = useCallback(
        async (file: File) => {
            try {
                const text = await file.text();
                const parsed = parseLayoutJson(text);
                const merged = await mergeLayout(doc.payload.diagram, parsed);
                doc.setDraftSession((prev) => advanceDraftSession(prev, 'structural'));
                doc.setLayout(merged.layout);
                doc.setNewNodesByView(merged.newNodesByView);
                setSelectedNodeId(null);
                showToast('Layout JSON načten');
            } catch (err) {
                showToast(err instanceof Error ? err.message : 'Neplatný soubor s layoutem.');
            }
        },
        [doc, setSelectedNodeId, showToast],
    );

    const handleRunAutoLayout = useCallback(async () => {
        if (isAutoLayoutRunning) return;
        setIsAutoLayoutRunning(true);
        try {
            const measuredSizes = canvasRef.current?.getMeasuredSizes();
            const computed = await computeInitialLayout(
                doc.payload.diagram,
                doc.activeView.detailLevel,
                measuredSizes,
            );
            doc.updateActiveView((v) => ({
                ...v,
                nodes: computed.nodes,
                notes: computed.notes,
                edges: {},
            }));
            requestAnimationFrame(() => setFitNonce((n) => n + 1));
            showToast('Rozložení přepočítáno');
        } catch (err) {
            showToast(err instanceof Error ? err.message : 'Přepočet rozložení selhal.');
        } finally {
            setIsAutoLayoutRunning(false);
        }
    }, [isAutoLayoutRunning, canvasRef, doc, setFitNonce, showToast]);

    return {
        isAutoLayoutRunning,
        handleExportLayout,
        handleImportLayoutFile,
        handleRunAutoLayout,
    };
}

/** Combine canvas item, view CRUD, ELK auto-layout, and export/import callbacks for App. */
export function useLayoutActions(params: {
    doc: LayoutDoc;
    canvasRef: React.RefObject<CanvasHandle | null>;
    showToast: (message: string) => void;
    setSelectedNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setFocusTarget: React.Dispatch<React.SetStateAction<{ id: string; nonce: number } | null>>;
    setFitNonce: React.Dispatch<React.SetStateAction<number>>;
}) {
    const { doc, canvasRef, showToast, setSelectedNodeId, setFocusTarget, setFitNonce } = params;
    const itemActions = useCanvasItemActions(doc, setSelectedNodeId);
    const viewActions = useViewActions(doc, setSelectedNodeId, setFocusTarget);
    const ioActions = useLayoutIoActions({
        doc,
        canvasRef,
        showToast,
        setSelectedNodeId,
        setFitNonce,
    });

    const handleChangeDetailLevel = useCallback(
        (detailLevel: DetailLevel) => doc.updateActiveView((v) => ({ ...v, detailLevel })),
        [doc],
    );
    const handleChangeEdgeMode = useCallback(
        (edgeMode: EdgeMode) => doc.updateActiveView((v) => ({ ...v, edgeMode })),
        [doc],
    );
    const handleToggleGrid = useCallback(
        () => doc.mutateLayout((prev) => ({ ...prev, showGrid: !prev.showGrid })),
        [doc],
    );
    const handleToggleLayers = useCallback(
        () => doc.mutateLayout((prev) => ({ ...prev, showLayers: prev.showLayers === false })),
        [doc],
    );
    const handleToggleTheme = useCallback(
        () => doc.mutateLayout((prev) => ({ ...prev, darkMode: !prev.darkMode })),
        [doc],
    );

    return {
        topBarHandlers: {
            onSwitchView: viewActions.handleSwitchView,
            onCreateView: viewActions.handleCreateView,
            onDuplicateView: viewActions.handleDuplicateView,
            onRenameView: viewActions.handleRenameView,
            onDeleteView: viewActions.handleDeleteView,
            onRevealNewNodes: viewActions.handleRevealNewNodes,
            onToggleNodeVisibility: viewActions.handleToggleNodeVisibility,
            onSetNodesVisibility: viewActions.handleSetNodesVisibility,
            onChangeDetailLevel: handleChangeDetailLevel,
            onChangeEdgeMode: handleChangeEdgeMode,
            onToggleGrid: handleToggleGrid,
            onToggleLayers: handleToggleLayers,
            onToggleTheme: handleToggleTheme,
            onRunAutoLayout: () => void ioActions.handleRunAutoLayout(),
            onExportLayout: (mode: 'download' | 'copy' | 'fsaa') =>
                void ioActions.handleExportLayout(mode),
            onImportLayoutFile: (file: File) => void ioActions.handleImportLayoutFile(file),
        },
        canvasHandlers: {
            onMoveNode: itemActions.handleMoveNode,
            onMoveNodesBatch: itemActions.handleMoveNodesBatch,
            onMoveNote: itemActions.handleMoveNote,
            onResizeNote: itemActions.handleResizeNote,
            onToggleGroupCollapse: itemActions.handleToggleGroupCollapse,
            onUpdateEdgeBendPoints: itemActions.handleUpdateEdgeBendPoints,
            onChangeViewport: itemActions.handleChangeViewport,
            onHideNode: itemActions.handleHideNode,
        },
        isAutoLayoutRunning: ioActions.isAutoLayoutRunning,
        handleExportLayout: ioActions.handleExportLayout,
        handleSelectSearchTarget: viewActions.handleSelectSearchTarget,
    };
}
