import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type {
  DetailLevel,
  EdgeMode,
  LayoutFile,
  Point,
  ViewerPayload,
} from '../../src/model/types.js';
import { Canvas } from './components/Canvas.js';
import './styles.css';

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
          props: [
            { visibility: '-', name: 'orderRepo', type: 'OrderRepository' },
          ],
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
          content: '**Stavy tříd**\n- oranžová: mění se\n- zelená: nová třída\n- břidlicová: beze změny',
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
  return JSON.parse(el.textContent) as ViewerPayload;
}

function ViewerShell(): React.ReactElement {
  const [payload] = useState<ViewerPayload>(() => readEmbeddedPayload());
  const [layout, setLayout] = useState<LayoutFile>(() => payload.layout);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [fitNonce, setFitNonce] = useState(0);

  const activeViewKey = layout.views[layout.currentView]
    ? layout.currentView
    : Object.keys(layout.views)[0];
  const activeView = layout.views[activeViewKey];

  useEffect(() => {
    document.documentElement.setAttribute(
      'data-theme',
      layout.darkMode ? 'dark' : 'light',
    );
  }, [layout.darkMode]);

  const updateActiveView = useCallback(
    (updater: (prev: LayoutFile['views'][string]) => LayoutFile['views'][string]) => {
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
      updateActiveView((v) => ({ ...v, viewport }));
    },
    [updateActiveView],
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

  const cycleDetailLevel = useCallback(() => {
    const order: DetailLevel[] = ['all', 'methods', 'classes'];
    updateActiveView((v) => ({
      ...v,
      detailLevel: order[(order.indexOf(v.detailLevel) + 1) % order.length],
    }));
  }, [updateActiveView]);

  const cycleEdgeMode = useCallback(() => {
    const order: EdgeMode[] = ['all', 'focus', 'none'];
    updateActiveView((v) => ({
      ...v,
      edgeMode: order[(order.indexOf(v.edgeMode) + 1) % order.length],
    }));
  }, [updateActiveView]);

  return (
    <div className="dg-app" data-theme={layout.darkMode ? 'dark' : 'light'}>
      <header className="dg-minimal-header">
        <span className="dg-minimal-title">{payload.diagram.title}</span>
        <div className="dg-minimal-controls">
          {payload.diagram.kind === 'classes' ? (
            <button
              type="button"
              className="dg-control-btn"
              onClick={cycleDetailLevel}
            >
              Detail: {activeView.detailLevel}
            </button>
          ) : null}
          <button type="button" className="dg-control-btn" onClick={cycleEdgeMode}>
            Hrany: {activeView.edgeMode}
          </button>
          <button
            type="button"
            className={`dg-control-btn${layout.showGrid ? ' is-active' : ''}`}
            onClick={() => setLayout((prev) => ({ ...prev, showGrid: !prev.showGrid }))}
          >
            Mřížka
          </button>
          <button
            type="button"
            className="dg-control-btn"
            onClick={() => setLayout((prev) => ({ ...prev, darkMode: !prev.darkMode }))}
          >
            {layout.darkMode ? 'Světlý' : 'Tmavý'}
          </button>
          <button
            type="button"
            className="dg-control-btn"
            onClick={() => setFitNonce((n) => n + 1)}
          >
            Fit
          </button>
        </div>
      </header>

      <Canvas
        diagram={payload.diagram}
        view={activeView}
        darkMode={layout.darkMode}
        showGrid={layout.showGrid}
        assets={payload.assets}
        selectedNodeId={selectedNodeId}
        onSelectNode={setSelectedNodeId}
        fitNonce={fitNonce}
        onMoveNode={handleMoveNode}
        onMoveNodesBatch={handleMoveNodesBatch}
        onMoveNote={handleMoveNote}
        onResizeNote={handleResizeNote}
        onToggleGroupCollapse={handleToggleGroupCollapse}
        onUpdateEdgeBendPoints={handleUpdateEdgeBendPoints}
        onChangeViewport={handleChangeViewport}
        onHideNode={handleHideNode}
      />
    </div>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <ViewerShell />
    </React.StrictMode>,
  );
}
