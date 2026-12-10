import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeInitialLayout } from '../../src/core/layout/autoLayout.js';
import { mergeLayout } from '../../src/core/layout/merge.js';
import { parseLayoutJson, serializeLayoutJson } from '../../src/core/layout/schema.js';
import type {
  DetailLevel,
  EdgeMode,
  LayoutFile,
  Point,
  ViewerPayload,
} from '../../src/core/model/types.js';
import { Canvas, type CanvasHandle } from './components/Canvas.js';
import { PageLightbox } from './components/PageLightbox.js';
import { SearchModal } from './components/SearchModal.js';
import { TopBar } from './components/TopBar.js';
import {
  type DraftSessionState,
  advanceDraftSession,
  canUseFileSystemAccess,
  getSafeStorage,
  makeDraftStorageKey,
  pruneLayoutForExport,
  safeClearDraft,
  safeReadDraft,
  safeWriteDraft,
  saveLayoutExport,
  shouldPersistDraft,
} from './persistence.js';
import {
  createView,
  deleteView,
  duplicateView,
  renameView,
  setNodesVisibility,
  toggleNodeVisibility,
  unhideNewNodes,
} from './viewsState.js';

function createDevFallbackPayload(): ViewerPayload {
  return {
    diagram: {
      kind: 'classes',
      title: 'dratogram viewer (dev)',
      classes: [
        {
          id: 'OrderFacade',
          title: 'OrderFacade',
          kind: 'service',
          status: 'changed',
          file: 'src/Order/OrderFacade.php',
          props: [{ visibility: '-', name: 'orderRepo', type: 'OrderRepository' }],
          methods: [
            {
              id: 'createOrder',
              visibility: '+',
              name: 'createOrder',
              params: 'dto: OrderDto',
              returnType: 'Order',
              status: 'new',
              tag: 'NOVÁ',
              note: 'Zakládá objednávku včetně položek.',
            },
            {
              id: 'cancelOrder',
              visibility: '+',
              name: 'cancelOrder',
              params: 'id: int',
              returnType: 'void',
              status: 'changed',
              tag: 'ZMĚNA',
            },
          ],
          note: 'Hlavní vstupní bod pro správu objednávek.',
        },
        {
          id: 'OrderRepository',
          title: 'OrderRepository',
          kind: 'repository',
          status: 'unchanged',
          file: 'src/Order/OrderRepository.php',
          props: [],
          methods: [
            {
              id: 'save',
              visibility: '+',
              name: 'save',
              params: 'order: Order',
              returnType: 'void',
            },
          ],
        },
      ],
      pages: [],
      edges: [
        {
          from: { nodeId: 'OrderFacade', memberId: 'createOrder' },
          to: { nodeId: 'OrderRepository', memberId: 'save' },
          style: 'solid',
          direction: 'forward',
          label: 'uloží objednávku',
          status: 'new',
        },
      ],
      groups: [
        {
          id: 'obchod',
          title: 'Obchodní logika',
          color: '#3B4761',
          members: ['OrderFacade', 'OrderRepository'],
        },
      ],
      notes: [
        {
          id: 'legenda',
          title: 'Legenda',
          content:
            '**Stavy tříd**\n- oranžová: mění se\n- zelená: nová třída\n- břidlicová: beze změny',
        },
      ],
    },
    layout: {
      version: '1.0',
      darkMode: true,
      showGrid: true,
      currentView: 'default',
      views: {
        default: {
          label: 'Výchozí',
          detailLevel: 'all',
          edgeMode: 'all',
          viewport: { x: 0, y: 0, zoom: 1 },
          nodes: {
            OrderFacade: { x: 80, y: 120 },
            OrderRepository: { x: 540, y: 140 },
          },
          notes: {
            legenda: { x: 860, y: 100, width: 250 },
          },
          groups: {
            obchod: { collapsed: false },
          },
          edges: {},
          hiddenNodes: [],
        },
      },
    },
    newNodesByView: {},
    assets: {},
    suggestedLayoutFilename: 'diagram.dg.layout.json',
  };
}

function readEmbeddedPayload(): ViewerPayload {
  const el = document.getElementById('dratogram-data');
  if (!el || !el.textContent) {
    return createDevFallbackPayload();
  }
  try {
    return JSON.parse(el.textContent) as ViewerPayload;
  } catch {
    return createDevFallbackPayload();
  }
}

export function App(): React.ReactElement {
  const [payload] = useState<ViewerPayload>(() => readEmbeddedPayload());
  const draftKey = useMemo(
    () => makeDraftStorageKey(payload.suggestedLayoutFilename, payload.diagram.title),
    [payload.suggestedLayoutFilename, payload.diagram.title],
  );
  const bakedSerialized = useMemo(
    () => serializeLayoutJson(payload.layout),
    [payload.layout],
  );

  const [layout, setLayout] = useState<LayoutFile>(() => payload.layout);
  const [newNodesByView, setNewNodesByView] = useState<Record<string, string[]>>(
    () => payload.newNodesByView ?? {},
  );
  const [baselineJson, setBaselineJson] = useState<string>(() => bakedSerialized);
  const [draftSession, setDraftSession] = useState<DraftSessionState>(() => {
    const draft = safeReadDraft(getSafeStorage(), draftKey);
    const pendingDraft =
      draft && serializeLayoutJson(draft) !== bakedSerialized ? draft : null;
    return {
      pendingDraft,
      hasStructuralEdit: false,
    };
  });
  const pendingDraft = draftSession.pendingDraft;

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ id: string; nonce: number } | null>(
    null,
  );
  const [fitNonce, setFitNonce] = useState(0);
  const [lightboxPageId, setLightboxPageId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [isAutoLayoutRunning, setIsAutoLayoutRunning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const canvasRef = useRef<CanvasHandle | null>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canUseFsaa = useMemo(
    () => typeof window !== 'undefined' && canUseFileSystemAccess(window),
    [],
  );

  const activeViewId = layout.views[layout.currentView]
    ? layout.currentView
    : Object.keys(layout.views)[0];
  const activeView = layout.views[activeViewId];

  const isDirty = useMemo(
    () => serializeLayoutJson(layout) !== baselineJson,
    [layout, baselineJson],
  );

  const showToast = useCallback((message: string) => {
    setStatusMessage(message);
    if (statusTimerRef.current) {
      clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = setTimeout(() => {
      setStatusMessage(null);
      statusTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute(
      'data-theme',
      layout.darkMode ? 'dark' : 'light',
    );
  }, [layout.darkMode]);

  // Persist local draft best-effort (debounced so 60fps drag stays smooth)
  useEffect(() => {
    if (!shouldPersistDraft(draftSession)) {
      return;
    }
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
    }
    draftTimerRef.current = setTimeout(() => {
      const storage = getSafeStorage();
      if (serializeLayoutJson(layout) === baselineJson) {
        safeClearDraft(storage, draftKey);
      } else {
        safeWriteDraft(storage, draftKey, layout);
      }
      draftTimerRef.current = null;
    }, 250);
  }, [layout, baselineJson, draftKey, draftSession]);

  const applyActiveViewUpdate = useCallback(
    (
      updater: (prev: LayoutFile['views'][string]) => LayoutFile['views'][string],
      markStructuralEdit: boolean,
    ) => {
      if (markStructuralEdit) {
        setDraftSession((prev) => advanceDraftSession(prev, 'structural'));
      }
      setLayout((prev) => {
        const key = prev.views[prev.currentView]
          ? prev.currentView
          : Object.keys(prev.views)[0];
        const current = prev.views[key];
        if (!current) return prev;
        return {
          ...prev,
          views: {
            ...prev.views,
            [key]: updater(current),
          },
        };
      });
    },
    [],
  );

  const mutateLayout = useCallback(
    (updater: (prev: LayoutFile) => LayoutFile) => {
      setDraftSession((prev) => advanceDraftSession(prev, 'structural'));
      setLayout(updater);
    },
    [],
  );

  const updateActiveView = useCallback(
    (updater: (prev: LayoutFile['views'][string]) => LayoutFile['views'][string]) => {
      applyActiveViewUpdate(updater, true);
    },
    [applyActiveViewUpdate],
  );

  const handleMoveNode = useCallback(
    (nodeId: string, pos: Point) => {
      updateActiveView((v) => ({
        ...v,
        nodes: { ...v.nodes, [nodeId]: pos },
      }));
    },
    [updateActiveView],
  );

  const handleMoveNodesBatch = useCallback(
    (updates: Record<string, Point>) => {
      updateActiveView((v) => ({
        ...v,
        nodes: { ...v.nodes, ...updates },
      }));
    },
    [updateActiveView],
  );

  const handleMoveNote = useCallback(
    (noteId: string, pos: Point) => {
      updateActiveView((v) => ({
        ...v,
        notes: {
          ...v.notes,
          [noteId]: { ...v.notes[noteId], x: pos.x, y: pos.y },
        },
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
          [noteId]: {
            ...(v.notes[noteId] ?? { x: 80, y: fallbackY }),
            width,
          },
        },
      }));
    },
    [payload.diagram.notes, updateActiveView],
  );

  const handleToggleGroupCollapse = useCallback(
    (groupId: string) => {
      updateActiveView((v) => ({
        ...v,
        groups: {
          ...v.groups,
          [groupId]: { collapsed: !v.groups[groupId]?.collapsed },
        },
      }));
    },
    [updateActiveView],
  );

  const handleUpdateEdgeBendPoints = useCallback(
    (edgeKey: string, bendPoints: Point[]) => {
      updateActiveView((v) => {
        const nextEdges = { ...v.edges };
        if (bendPoints.length === 0) {
          delete nextEdges[edgeKey];
        } else {
          nextEdges[edgeKey] = { bendPoints };
        }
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
    [updateActiveView],
  );

  const handleExportLayout = useCallback(
    async (mode: 'download' | 'copy' | 'fsaa') => {
      try {
        const pruned = pruneLayoutForExport(layout, payload.diagram);
        const outcome = await saveLayoutExport(
          pruned,
          payload.suggestedLayoutFilename,
          mode,
        );
        if (outcome === 'downloaded' || outcome === 'saved') {
          if (draftTimerRef.current) {
            clearTimeout(draftTimerRef.current);
            draftTimerRef.current = null;
          }
          safeClearDraft(getSafeStorage(), draftKey);
          setDraftSession((prev) => advanceDraftSession(prev, 'saved'));
          setLayout(pruned);
          setBaselineJson(serializeLayoutJson(pruned));
          showToast(outcome === 'saved' ? 'Layout uložen' : 'Layout stažen');
        } else if (outcome === 'copied') {
          showToast('Layout JSON zkopírován');
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const msg = err instanceof Error ? err.message : 'Uložení layoutu selhalo.';
        showToast(msg);
      }
    },
    [layout, payload.diagram, payload.suggestedLayoutFilename, draftKey, showToast],
  );

  const handleExportRef = useRef(handleExportLayout);
  handleExportRef.current = handleExportLayout;

  // Global shortcuts: Cmd/Ctrl+K (search), Cmd/Ctrl+S (download layout)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey)) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setLightboxPageId(null);
        setSearchOpen((prev) => !prev);
      } else if (key === 's') {
        e.preventDefault();
        void handleExportRef.current('download');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleRestoreDraft = useCallback(async () => {
    if (!pendingDraft) return;
    try {
      const merged = await mergeLayout(payload.diagram, pendingDraft);
      setDraftSession((prev) => advanceDraftSession(prev, 'structural'));
      setLayout(merged.layout);
      setNewNodesByView((prev) => ({ ...prev, ...merged.newNodesByView }));
      setSelectedNodeId(null);
      showToast('Lokální úpravy obnoveny');
    } catch {
      safeClearDraft(getSafeStorage(), draftKey);
      setDraftSession((prev) => advanceDraftSession(prev, 'discard'));
      showToast('Koncept nebylo možné obnovit');
    }
  }, [pendingDraft, payload.diagram, draftKey, showToast]);

  const handleDiscardDraft = useCallback(() => {
    safeClearDraft(getSafeStorage(), draftKey);
    setDraftSession((prev) => advanceDraftSession(prev, 'discard'));
    showToast('Lokální úpravy zahozeny');
  }, [draftKey, showToast]);

  const handleImportLayoutFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = parseLayoutJson(text);
        const merged = await mergeLayout(payload.diagram, parsed);
        setDraftSession((prev) => advanceDraftSession(prev, 'structural'));
        setLayout(merged.layout);
        setNewNodesByView(merged.newNodesByView);
        setSelectedNodeId(null);
        showToast('Layout JSON načten');
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Neplatný soubor s layoutem.';
        showToast(msg);
      }
    },
    [payload.diagram, showToast],
  );

  const handleRunAutoLayout = useCallback(async () => {
    if (isAutoLayoutRunning) return;
    setIsAutoLayoutRunning(true);
    try {
      const measuredSizes = canvasRef.current?.getMeasuredSizes();
      const computed = await computeInitialLayout(
        payload.diagram,
        activeView.detailLevel,
        measuredSizes,
      );
      updateActiveView((v) => ({
        ...v,
        nodes: computed.nodes,
        notes: computed.notes,
        edges: {},
      }));
      requestAnimationFrame(() => {
        setFitNonce((n) => n + 1);
      });
      showToast('Rozložení přepočítáno');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Přepočet rozložení selhal.';
      showToast(msg);
    } finally {
      setIsAutoLayoutRunning(false);
    }
  }, [isAutoLayoutRunning, payload.diagram, activeView.detailLevel, updateActiveView, showToast]);

  const handleSwitchView = useCallback(
    (viewId: string) => {
      mutateLayout((prev) => {
        if (!Object.hasOwn(prev.views, viewId)) return prev;
        return { ...prev, currentView: viewId };
      });
      setSelectedNodeId(null);
    },
    [mutateLayout],
  );

  const handleCreateView = useCallback(
    (label: string) => {
      mutateLayout((prev) => createView(prev, label));
      setSelectedNodeId(null);
    },
    [mutateLayout],
  );

  const handleDuplicateView = useCallback(
    (viewId: string) => {
      mutateLayout((prev) => duplicateView(prev, viewId));
      setSelectedNodeId(null);
    },
    [mutateLayout],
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
    [mutateLayout],
  );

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
    [mutateLayout, newNodesByView],
  );

  const handleToggleNodeVisibility = useCallback(
    (nodeId: string) => {
      mutateLayout((prev) => toggleNodeVisibility(prev, nodeId, activeViewId));
      setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    },
    [mutateLayout, activeViewId],
  );

  const handleSetNodesVisibility = useCallback(
    (nodeIds: string[], visible: boolean) => {
      mutateLayout((prev) =>
        setNodesVisibility(prev, nodeIds, visible, activeViewId),
      );
      if (!visible) {
        const hiddenNow = new Set(nodeIds);
        setSelectedNodeId((prev) => (prev && hiddenNow.has(prev) ? null : prev));
      }
    },
    [mutateLayout, activeViewId],
  );

  const handleSelectSearchTarget = useCallback(
    (targetId: string, isHiddenNode: boolean) => {
      if (isHiddenNode) {
        mutateLayout((prev) => toggleNodeVisibility(prev, targetId, activeViewId));
      }
      setFocusTarget((prev) => ({ id: targetId, nonce: (prev?.nonce ?? 0) + 1 }));
    },
    [mutateLayout, activeViewId],
  );

  const lightboxPage = useMemo(() => {
    if (!lightboxPageId) return null;
    return payload.diagram.pages.find((p) => p.id === lightboxPageId) ?? null;
  }, [lightboxPageId, payload.diagram.pages]);

  return (
    <div className="dg-app" data-theme={layout.darkMode ? 'dark' : 'light'}>
      <TopBar
        diagram={payload.diagram}
        layout={layout}
        activeViewId={activeViewId}
        activeView={activeView}
        newNodesByView={newNodesByView}
        isDirty={isDirty}
        isAutoLayoutRunning={isAutoLayoutRunning}
        canUseFsaa={canUseFsaa}
        statusMessage={statusMessage}
        onSwitchView={handleSwitchView}
        onCreateView={handleCreateView}
        onDuplicateView={handleDuplicateView}
        onRenameView={handleRenameView}
        onDeleteView={handleDeleteView}
        onRevealNewNodes={handleRevealNewNodes}
        onToggleNodeVisibility={handleToggleNodeVisibility}
        onSetNodesVisibility={handleSetNodesVisibility}
        onChangeDetailLevel={(detailLevel: DetailLevel) =>
          updateActiveView((v) => ({ ...v, detailLevel }))
        }
        onChangeEdgeMode={(edgeMode: EdgeMode) =>
          updateActiveView((v) => ({ ...v, edgeMode }))
        }
        onOpenSearch={() => setSearchOpen(true)}
        onToggleGrid={() =>
          mutateLayout((prev) => ({ ...prev, showGrid: !prev.showGrid }))
        }
        onToggleLayers={() =>
          mutateLayout((prev) => ({ ...prev, showLayers: prev.showLayers === false }))
        }
        onToggleTheme={() =>
          mutateLayout((prev) => ({ ...prev, darkMode: !prev.darkMode }))
        }
        onRunAutoLayout={() => void handleRunAutoLayout()}
        onExportLayout={(mode) => void handleExportLayout(mode)}
        onImportLayoutFile={(file) => void handleImportLayoutFile(file)}
      />

      {pendingDraft ? (
        <div className="dg-draft-banner" role="status">
          <span>Máš neuložené lokální úpravy</span>
          <div className="dg-draft-actions">
            <button
              type="button"
              className="dg-draft-btn is-primary"
              onClick={() => void handleRestoreDraft()}
            >
              Obnovit
            </button>
            <button
              type="button"
              className="dg-draft-btn"
              onClick={handleDiscardDraft}
            >
              Zahodit
            </button>
          </div>
        </div>
      ) : null}

      <Canvas
        ref={canvasRef}
        diagram={payload.diagram}
        view={activeView}
        darkMode={layout.darkMode}
        showGrid={layout.showGrid}
        showLayers={layout.showLayers !== false}
        assets={payload.assets}
        selectedNodeId={selectedNodeId}
        onSelectNode={setSelectedNodeId}
        focusNodeId={focusTarget?.id}
        focusNonce={focusTarget?.nonce}
        fitNonce={fitNonce}
        onMoveNode={handleMoveNode}
        onMoveNodesBatch={handleMoveNodesBatch}
        onMoveNote={handleMoveNote}
        onResizeNote={handleResizeNote}
        onToggleGroupCollapse={handleToggleGroupCollapse}
        onUpdateEdgeBendPoints={handleUpdateEdgeBendPoints}
        onChangeViewport={handleChangeViewport}
        onHideNode={handleHideNode}
        onOpenPageLightbox={(pageId) => setLightboxPageId(pageId)}
      />

      <PageLightbox
        page={lightboxPage}
        asset={lightboxPage ? payload.assets[lightboxPage.id] : undefined}
        darkMode={layout.darkMode}
        onClose={() => setLightboxPageId(null)}
      />

      <SearchModal
        open={searchOpen}
        diagram={payload.diagram}
        hiddenNodes={activeView.hiddenNodes}
        darkMode={layout.darkMode}
        onClose={() => setSearchOpen(false)}
        onSelectTarget={handleSelectSearchTarget}
      />
    </div>
  );
}
