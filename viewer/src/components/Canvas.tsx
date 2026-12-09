import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { assignEdgeKeys } from '../../../src/model/edgeKey.js';
import { resolveHeaderColor } from '../../../src/model/status.js';
import type {
  BundledPageAsset,
  DetailLevel,
  Diagram,
  PageNode,
  Point,
  ViewLayout,
} from '../../../src/model/types.js';
import type { Rect } from '../edgeRouter.js';
import { ClassCard, type ClassCardMeasurement } from './ClassCard.js';
import {
  type ActiveHighlightTarget,
  EdgeLayer,
  edgeMatchesTarget,
} from './EdgeLayer.js';
import { GroupBox } from './GroupBox.js';
import { NoteCard } from './NoteCard.js';

export interface PageNodeRenderProps {
  page: PageNode;
  asset?: BundledPageAsset;
  position: Point;
  darkMode: boolean;
  detailLevel: DetailLevel;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
  onPointerDown: (e: React.PointerEvent) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onHideNode?: (nodeId: string) => void;
  onOpenLightbox?: (pageId: string) => void;
  registerElement: (el: HTMLDivElement | null) => void;
}

export interface CanvasHandle {
  fitToScreen: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  focusNode: (nodeId: string) => void;
}

export interface CanvasProps {
  diagram: Diagram;
  view: ViewLayout;
  darkMode: boolean;
  showGrid: boolean;
  assets?: Record<string, BundledPageAsset>;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  focusNodeId?: string | null;
  focusNonce?: number;
  fitNonce?: number;
  onMoveNode: (nodeId: string, pos: Point) => void;
  onMoveNodesBatch: (updates: Record<string, Point>) => void;
  onMoveNote: (noteId: string, pos: Point) => void;
  onResizeNote: (noteId: string, width: number) => void;
  onToggleGroupCollapse: (groupId: string) => void;
  onUpdateEdgeBendPoints: (edgeKey: string, bendPoints: Point[]) => void;
  onChangeViewport: (viewport: ViewLayout['viewport']) => void;
  onHideNode?: (nodeId: string) => void;
  onOpenPageLightbox?: (pageId: string) => void;
  renderPageNode?: (props: PageNodeRenderProps) => React.ReactNode;
  topOffsetPx?: number;
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 3.0;
const GROUP_PAD = { top: 44, left: 22, right: 22, bottom: 22 };
const NOTE_DEFAULT_WIDTH = 250;
const NOTE_MIN_WIDTH = 160;
const NOTE_MAX_WIDTH = 600;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function estimateFallbackNodeSize(page?: PageNode): { width: number; height: number } {
  if (page) {
    switch (page.viewport) {
      case 'tablet':
        return { width: 280, height: 438 };
      case 'mobile':
        return { width: 280, height: 670 };
      case 'desktop':
      default:
        return { width: 280, height: 240 };
    }
  }
  return { width: 260, height: 140 };
}

function shallowEqualOffsets(
  a: Record<string, number> | undefined,
  b: Record<string, number>,
): boolean {
  if (!a) return Object.keys(b).length === 0;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of bKeys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

type DragSession =
  | {
      type: 'pan';
      startClientX: number;
      startClientY: number;
      startViewport: ViewLayout['viewport'];
      moved: boolean;
      startedOnEdge: boolean;
    }
  | {
      type: 'node';
      nodeId: string;
      memberId?: string;
      startClientX: number;
      startClientY: number;
      startPos: Point;
      moved: boolean;
    }
  | {
      type: 'group';
      groupId: string;
      startClientX: number;
      startClientY: number;
      memberStartPositions: Record<string, Point>;
      moved: boolean;
    }
  | {
      type: 'note';
      noteId: string;
      startClientX: number;
      startClientY: number;
      startPos: Point;
      moved: boolean;
    }
  | {
      type: 'note-resize';
      noteId: string;
      startClientX: number;
      startWidth: number;
    }
  | {
      type: 'bend';
      edgeKey: string;
      bendIndex: number;
      startClientX: number;
      startClientY: number;
      startBendPos: Point;
      bendPoints: Point[];
    };

export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas(props, ref) {
  const {
    diagram,
    view,
    darkMode,
    showGrid,
    assets,
    selectedNodeId,
    onSelectNode,
    focusNodeId,
    focusNonce,
    fitNonce,
    onMoveNode,
    onMoveNodesBatch,
    onMoveNote,
    onResizeNote,
    onToggleGroupCollapse,
    onUpdateEdgeBendPoints,
    onChangeViewport,
    onHideNode,
    onOpenPageLightbox,
    renderPageNode,
    topOffsetPx = 0,
  } = props;

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const latestViewportRef = useRef(view.viewport);
  latestViewportRef.current = view.viewport;

  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const spacePressedRef = useRef(false);

  const [hoveredNode, setHoveredNode] = useState<{ nodeId: string; memberId: string | null } | null>(
    null,
  );
  const [selectedMember, setSelectedMember] = useState<{ nodeId: string; memberId: string } | null>(
    null,
  );
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);
  const [selectedEdgeKey, setSelectedEdgeKey] = useState<string | null>(null);

  const [nodeSizes, setNodeSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [methodOffsets, setMethodOffsets] = useState<Record<string, Record<string, number>>>({});
  const [collapsedGroupSizes, setCollapsedGroupSizes] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [noteSizes, setNoteSizes] = useState<Record<string, { width: number; height: number }>>({});

  const dragSessionRef = useRef<DragSession | null>(null);

  const callbacksRef = useRef({
    onSelectNode,
    onMoveNode,
    onMoveNodesBatch,
    onMoveNote,
    onResizeNote,
    onUpdateEdgeBendPoints,
    onChangeViewport,
  });
  callbacksRef.current = {
    onSelectNode,
    onMoveNode,
    onMoveNodesBatch,
    onMoveNote,
    onResizeNote,
    onUpdateEdgeBendPoints,
    onChangeViewport,
  };

  useEffect(() => {
    if (selectedNodeId === null) {
      setSelectedMember(null);
      return;
    }
    setSelectedEdgeKey(null);
    setSelectedGroupId(null);
    setSelectedMember((prev) => (prev && prev.nodeId === selectedNodeId ? prev : null));
  }, [selectedNodeId]);

  useEffect(() => {
    const isEditable = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Space' && !isEditable(e.target)) {
        if (!spacePressedRef.current) {
          spacePressedRef.current = true;
          setSpacePressed(true);
        }
        e.preventDefault();
      } else if (e.key === 'Escape' && !e.defaultPrevented) {
        setSelectedEdgeKey(null);
        setSelectedGroupId(null);
        setSelectedMember(null);
        callbacksRef.current.onSelectNode(null);
      }
    };

    const handleKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Space') {
        spacePressedRef.current = false;
        setSpacePressed(false);
      }
    };

    const handleBlur = (): void => {
      spacePressedRef.current = false;
      setSpacePressed(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  // Wheel / trackpad zoom around cursor (non-passive so preventDefault stops browser zoom)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const vp = latestViewportRef.current;
      const sensitivity = e.ctrlKey ? 0.006 : 0.0018;
      const factor = Math.exp(-e.deltaY * sensitivity);
      const nextZoom = clamp(vp.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;
      const worldX = (cursorX - vp.x) / vp.zoom;
      const worldY = (cursorY - vp.y) / vp.zoom;

      callbacksRef.current.onChangeViewport({
        x: Math.round((cursorX - worldX * nextZoom) * 100) / 100,
        y: Math.round((cursorY - worldY * nextZoom) * 100) / 100,
        zoom: Math.round(nextZoom * 1000) / 1000,
      });
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  // Global pointer move / up for active drag session
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent): void => {
      const session = dragSessionRef.current;
      if (!session) return;

      const zoom = latestViewportRef.current.zoom;

      if (session.type === 'pan') {
        const dx = e.clientX - session.startClientX;
        const dy = e.clientY - session.startClientY;
        if (!session.moved && Math.hypot(dx, dy) > 3) {
          session.moved = true;
        }
        if (session.moved) {
          callbacksRef.current.onChangeViewport({
            x: Math.round(session.startViewport.x + dx),
            y: Math.round(session.startViewport.y + dy),
            zoom: session.startViewport.zoom,
          });
        }
        return;
      }

      if (session.type === 'node') {
        const dx = e.clientX - session.startClientX;
        const dy = e.clientY - session.startClientY;
        if (!session.moved && Math.hypot(dx, dy) > 3) {
          session.moved = true;
        }
        if (session.moved) {
          callbacksRef.current.onMoveNode(session.nodeId, {
            x: Math.round(session.startPos.x + dx / zoom),
            y: Math.round(session.startPos.y + dy / zoom),
          });
        }
        return;
      }

      if (session.type === 'group') {
        const dx = e.clientX - session.startClientX;
        const dy = e.clientY - session.startClientY;
        if (!session.moved && Math.hypot(dx, dy) > 3) {
          session.moved = true;
        }
        if (session.moved) {
          const wdx = Math.round(dx / zoom);
          const wdy = Math.round(dy / zoom);
          const updates: Record<string, Point> = {};
          for (const [memberId, startPos] of Object.entries(session.memberStartPositions)) {
            updates[memberId] = {
              x: startPos.x + wdx,
              y: startPos.y + wdy,
            };
          }
          callbacksRef.current.onMoveNodesBatch(updates);
        }
        return;
      }

      if (session.type === 'note') {
        const dx = e.clientX - session.startClientX;
        const dy = e.clientY - session.startClientY;
        if (!session.moved && Math.hypot(dx, dy) > 3) {
          session.moved = true;
        }
        if (session.moved) {
          callbacksRef.current.onMoveNote(session.noteId, {
            x: Math.round(session.startPos.x + dx / zoom),
            y: Math.round(session.startPos.y + dy / zoom),
          });
        }
        return;
      }

      if (session.type === 'note-resize') {
        const dx = (e.clientX - session.startClientX) / zoom;
        const nextWidth = Math.round(clamp(session.startWidth + dx, NOTE_MIN_WIDTH, NOTE_MAX_WIDTH));
        callbacksRef.current.onResizeNote(session.noteId, nextWidth);
        return;
      }

      if (session.type === 'bend') {
        const wdx = (e.clientX - session.startClientX) / zoom;
        const wdy = (e.clientY - session.startClientY) / zoom;
        const nextBends = session.bendPoints.map((pt, idx) =>
          idx === session.bendIndex
            ? {
                x: Math.round(session.startBendPos.x + wdx),
                y: Math.round(session.startBendPos.y + wdy),
              }
            : pt,
        );
        callbacksRef.current.onUpdateEdgeBendPoints(session.edgeKey, nextBends);
      }
    };

    const handlePointerUp = (): void => {
      const session = dragSessionRef.current;
      if (!session) return;
      dragSessionRef.current = null;
      setIsPanning(false);

      if (session.type === 'pan' && !session.moved && !session.startedOnEdge) {
        callbacksRef.current.onSelectNode(null);
        setSelectedMember(null);
        setSelectedEdgeKey(null);
        setSelectedGroupId(null);
      } else if (session.type === 'node' && !session.moved) {
        callbacksRef.current.onSelectNode(session.nodeId);
        setSelectedMember(
          session.memberId ? { nodeId: session.nodeId, memberId: session.memberId } : null,
        );
        setSelectedEdgeKey(null);
        setSelectedGroupId(null);
      } else if (session.type === 'group' && !session.moved) {
        callbacksRef.current.onSelectNode(null);
        setSelectedMember(null);
        setSelectedEdgeKey(null);
        setSelectedGroupId(session.groupId);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, []);

  const hiddenSet = useMemo(() => new Set(view.hiddenNodes), [view.hiddenNodes]);

  const nodePositions = useMemo(() => {
    const positions: Record<string, Point> = {};
    const allNodes = [...diagram.classes, ...diagram.pages];
    allNodes.forEach((node, idx) => {
      positions[node.id] = view.nodes[node.id] ?? { x: 80 + idx * 320, y: 80 };
    });
    return positions;
  }, [diagram.classes, diagram.pages, view.nodes]);

  const notePositions = useMemo(() => {
    const positions: Record<string, Point & { width: number }> = {};
    diagram.notes.forEach((note, idx) => {
      const stored = view.notes[note.id];
      positions[note.id] = {
        x: stored?.x ?? 80,
        y: stored?.y ?? 80 + idx * 140,
        width: stored?.width ?? NOTE_DEFAULT_WIDTH,
      };
    });
    return positions;
  }, [diagram.notes, view.notes]);

  const nodeRects = useMemo(() => {
    const rects: Record<string, Rect> = {};
    for (const cls of diagram.classes) {
      const pos = nodePositions[cls.id] ?? { x: 0, y: 0 };
      const size = nodeSizes[cls.id] ?? estimateFallbackNodeSize();
      rects[cls.id] = { x: pos.x, y: pos.y, width: size.width, height: size.height };
    }
    for (const page of diagram.pages) {
      const pos = nodePositions[page.id] ?? { x: 0, y: 0 };
      const size = nodeSizes[page.id] ?? estimateFallbackNodeSize(page);
      rects[page.id] = { x: pos.x, y: pos.y, width: size.width, height: size.height };
    }
    return rects;
  }, [diagram.classes, diagram.pages, nodePositions, nodeSizes]);

  const {
    renderedGroups,
    collapsedGroupByNode,
    groupRects,
    groupMembersById,
  } = useMemo(() => {
    const ownedNodes = new Set<string>();
    const collapsedMap = new Map<string, string>();
    const rects: Record<string, Rect> = {};
    const membersById = new Map<string, Set<string>>();
    const existingNodeIds = new Set<string>([
      ...diagram.classes.map((c) => c.id),
      ...diagram.pages.map((p) => p.id),
    ]);

    interface RenderedGroupInfo {
      group: (typeof diagram.groups)[number];
      bounds: Rect;
      collapsed: boolean;
      visibleMembers: string[];
      allMembers: string[];
    }

    const list: RenderedGroupInfo[] = [];

    for (const group of diagram.groups) {
      const allMembers: string[] = [];
      for (const memberId of group.members) {
        if (existingNodeIds.has(memberId) && !ownedNodes.has(memberId)) {
          ownedNodes.add(memberId);
          allMembers.push(memberId);
        }
      }

      const visibleMembers = allMembers.filter((id) => !hiddenSet.has(id));
      membersById.set(group.id, new Set(allMembers));

      if (visibleMembers.length === 0) {
        continue;
      }

      const collapsed = Boolean(view.groups[group.id]?.collapsed);

      let minX = Infinity;
      let minY = Infinity;
      let maxRight = -Infinity;
      let maxBottom = -Infinity;

      for (const memberId of visibleMembers) {
        const r = nodeRects[memberId];
        if (!r) continue;
        minX = Math.min(minX, r.x);
        minY = Math.min(minY, r.y);
        maxRight = Math.max(maxRight, r.x + r.width);
        maxBottom = Math.max(maxBottom, r.y + r.height);
      }

      if (!Number.isFinite(minX)) {
        continue;
      }

      const anchorX = minX - GROUP_PAD.left;
      const anchorY = minY - GROUP_PAD.top;

      let bounds: Rect;
      if (collapsed) {
        const cSize = collapsedGroupSizes[group.id] ?? { width: 240, height: 50 };
        bounds = {
          x: anchorX,
          y: anchorY,
          width: cSize.width,
          height: cSize.height,
        };
        for (const memberId of visibleMembers) {
          collapsedMap.set(memberId, group.id);
        }
      } else {
        bounds = {
          x: anchorX,
          y: anchorY,
          width: maxRight - minX + GROUP_PAD.left + GROUP_PAD.right,
          height: maxBottom - minY + GROUP_PAD.top + GROUP_PAD.bottom,
        };
      }

      rects[group.id] = bounds;
      list.push({
        group,
        bounds,
        collapsed,
        visibleMembers,
        allMembers,
      });
    }

    return {
      renderedGroups: list,
      collapsedGroupByNode: collapsedMap,
      groupRects: rects,
      groupMembersById: membersById,
    };
  }, [
    diagram.classes,
    diagram.pages,
    diagram.groups,
    hiddenSet,
    view.groups,
    nodeRects,
    collapsedGroupSizes,
  ]);

  const activeTarget = useMemo<ActiveHighlightTarget | null>(() => {
    if (hoveredEdgeKey) return { edgeKey: hoveredEdgeKey };
    if (hoveredNode) return { nodeId: hoveredNode.nodeId, memberId: hoveredNode.memberId };
    if (hoveredGroupId) return { groupId: hoveredGroupId };
    if (selectedEdgeKey) return { edgeKey: selectedEdgeKey };
    if (selectedNodeId) {
      return {
        nodeId: selectedNodeId,
        memberId: selectedMember?.nodeId === selectedNodeId ? selectedMember.memberId : undefined,
      };
    }
    if (selectedGroupId) return { groupId: selectedGroupId };
    return null;
  }, [
    hoveredEdgeKey,
    hoveredNode,
    hoveredGroupId,
    selectedEdgeKey,
    selectedNodeId,
    selectedMember,
    selectedGroupId,
  ]);

  const edgeKeysMap = useMemo(() => assignEdgeKeys(diagram.edges), [diagram.edges]);

  const { highlightedNodeIds, highlightedGroupIds } = useMemo(() => {
    const hNodes = new Set<string>();
    const hGroups = new Set<string>();
    if (!activeTarget) {
      return { highlightedNodeIds: hNodes, highlightedGroupIds: hGroups };
    }

    if (activeTarget.nodeId) {
      hNodes.add(activeTarget.nodeId);
    }
    if (activeTarget.groupId) {
      hGroups.add(activeTarget.groupId);
      const members = groupMembersById.get(activeTarget.groupId);
      if (members) {
        for (const m of members) hNodes.add(m);
      }
    }

    for (const edge of diagram.edges) {
      if (hiddenSet.has(edge.from.nodeId) || hiddenSet.has(edge.to.nodeId)) {
        continue;
      }
      const fromGrp = collapsedGroupByNode.get(edge.from.nodeId);
      const toGrp = collapsedGroupByNode.get(edge.to.nodeId);
      if (fromGrp && fromGrp === toGrp) continue;

      const edgeKey = edgeKeysMap.get(edge) ?? `${edge.from.nodeId}->${edge.to.nodeId}`;
      const matches = edgeMatchesTarget(
        edge,
        edgeKey,
        activeTarget,
        collapsedGroupByNode,
        groupMembersById,
      );

      if (matches) {
        if (fromGrp) hGroups.add(fromGrp);
        else hNodes.add(edge.from.nodeId);

        if (toGrp) hGroups.add(toGrp);
        else hNodes.add(edge.to.nodeId);
      }
    }

    return { highlightedNodeIds: hNodes, highlightedGroupIds: hGroups };
  }, [activeTarget, diagram.edges, edgeKeysMap, hiddenSet, collapsedGroupByNode, groupMembersById]);

  const hasAnyHighlight = Boolean(activeTarget);

  const clientToWorld = useCallback((clientX: number, clientY: number): Point => {
    const rect = viewportRef.current?.getBoundingClientRect();
    const vp = latestViewportRef.current;
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - vp.x) / vp.zoom,
      y: (clientY - rect.top - vp.y) / vp.zoom,
    };
  }, []);

  const fitToScreen = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const availW = Math.max(100, rect.width - 80);
    const availH = Math.max(100, rect.height - 80 - topOffsetPx);

    let minX = Infinity;
    let minY = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;

    for (const cls of diagram.classes) {
      if (hiddenSet.has(cls.id) || collapsedGroupByNode.has(cls.id)) continue;
      const r = nodeRects[cls.id];
      if (!r) continue;
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxRight = Math.max(maxRight, r.x + r.width);
      maxBottom = Math.max(maxBottom, r.y + r.height);
    }

    for (const page of diagram.pages) {
      if (hiddenSet.has(page.id) || collapsedGroupByNode.has(page.id)) continue;
      const r = nodeRects[page.id];
      if (!r) continue;
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxRight = Math.max(maxRight, r.x + r.width);
      maxBottom = Math.max(maxBottom, r.y + r.height);
    }

    for (const grp of renderedGroups) {
      minX = Math.min(minX, grp.bounds.x);
      minY = Math.min(minY, grp.bounds.y);
      maxRight = Math.max(maxRight, grp.bounds.x + grp.bounds.width);
      maxBottom = Math.max(maxBottom, grp.bounds.y + grp.bounds.height);
    }

    for (const note of diagram.notes) {
      const np = notePositions[note.id];
      if (!np) continue;
      const nSize = noteSizes[note.id] ?? { width: np.width, height: 120 };
      minX = Math.min(minX, np.x);
      minY = Math.min(minY, np.y);
      maxRight = Math.max(maxRight, np.x + nSize.width);
      maxBottom = Math.max(maxBottom, np.y + nSize.height);
    }

    if (!Number.isFinite(minX)) {
      callbacksRef.current.onChangeViewport({ x: 0, y: 0, zoom: 1 });
      return;
    }

    const contentW = Math.max(1, maxRight - minX);
    const contentH = Math.max(1, maxBottom - minY);
    const nextZoom = clamp(Math.min(availW / contentW, availH / contentH), MIN_ZOOM, 1.35);
    const roundedZoom = Math.round(nextZoom * 1000) / 1000;
    const centerX = (minX + maxRight) / 2;
    const centerY = (minY + maxBottom) / 2;

    callbacksRef.current.onChangeViewport({
      x: Math.round(rect.width / 2 - centerX * roundedZoom),
      y: Math.round((rect.height + topOffsetPx) / 2 - centerY * roundedZoom),
      zoom: roundedZoom,
    });
  }, [
    diagram.classes,
    diagram.pages,
    diagram.notes,
    hiddenSet,
    collapsedGroupByNode,
    nodeRects,
    renderedGroups,
    notePositions,
    noteSizes,
    topOffsetPx,
  ]);

  const zoomBy = useCallback((factor: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vp = latestViewportRef.current;
    const nextZoom = clamp(vp.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const wx = (cx - vp.x) / vp.zoom;
    const wy = (cy - vp.y) / vp.zoom;
    callbacksRef.current.onChangeViewport({
      x: Math.round(cx - wx * nextZoom),
      y: Math.round(cy - wy * nextZoom),
      zoom: Math.round(nextZoom * 1000) / 1000,
    });
  }, []);

  const focusNode = useCallback(
    (nodeId: string) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const collapsedGroup = collapsedGroupByNode.get(nodeId);
      const targetRect = collapsedGroup
        ? groupRects[collapsedGroup]
        : nodeRects[nodeId] ??
          (notePositions[nodeId]
            ? {
                x: notePositions[nodeId].x,
                y: notePositions[nodeId].y,
                width: notePositions[nodeId].width,
                height: noteSizes[nodeId]?.height ?? 120,
              }
            : undefined);

      if (!targetRect) return;

      const nextZoom = Math.max(latestViewportRef.current.zoom, 0.85);
      const cx = targetRect.x + targetRect.width / 2;
      const cy = targetRect.y + targetRect.height / 2;

      callbacksRef.current.onChangeViewport({
        x: Math.round(rect.width / 2 - cx * nextZoom),
        y: Math.round((rect.height + topOffsetPx) / 2 - cy * nextZoom),
        zoom: Math.round(nextZoom * 1000) / 1000,
      });
      setSelectedEdgeKey(null);
      setSelectedGroupId(null);
      setSelectedMember((prev) => (prev && prev.nodeId === nodeId ? prev : null));
      callbacksRef.current.onSelectNode(nodeId);
    },
    [collapsedGroupByNode, groupRects, nodeRects, notePositions, noteSizes, topOffsetPx],
  );

  useImperativeHandle(
    ref,
    () => ({
      fitToScreen,
      zoomIn: () => zoomBy(1.2),
      zoomOut: () => zoomBy(1 / 1.2),
      focusNode,
    }),
    [fitToScreen, zoomBy, focusNode],
  );

  const lastFocusRef = useRef<{ id: string | null | undefined; nonce: number | undefined }>({
    id: undefined,
    nonce: undefined,
  });
  useEffect(() => {
    if (!focusNodeId) return;
    if (
      lastFocusRef.current.id === focusNodeId &&
      lastFocusRef.current.nonce === focusNonce
    ) {
      return;
    }
    lastFocusRef.current = { id: focusNodeId, nonce: focusNonce };
    focusNode(focusNodeId);
  }, [focusNodeId, focusNonce, focusNode]);

  const lastFitNonceRef = useRef(fitNonce);
  useEffect(() => {
    if (fitNonce !== undefined && fitNonce !== lastFitNonceRef.current) {
      lastFitNonceRef.current = fitNonce;
      fitToScreen();
    }
  }, [fitNonce, fitToScreen]);

  const handleMeasureClass = useCallback(
    (nodeId: string, measurement: ClassCardMeasurement) => {
      setNodeSizes((prev) => {
        const cur = prev[nodeId];
        if (cur && cur.width === measurement.width && cur.height === measurement.height) {
          return prev;
        }
        return {
          ...prev,
          [nodeId]: { width: measurement.width, height: measurement.height },
        };
      });
      setMethodOffsets((prev) => {
        if (shallowEqualOffsets(prev[nodeId], measurement.methodOffsets)) {
          return prev;
        }
        return {
          ...prev,
          [nodeId]: measurement.methodOffsets,
        };
      });
    },
    [],
  );

  const pageObserversRef = useRef<Map<string, ResizeObserver>>(new Map());
  const pageElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const pageRefCallbacksRef = useRef<Map<string, (el: HTMLDivElement | null) => void>>(new Map());

  const registerPageElement = useCallback((pageId: string, el: HTMLDivElement | null) => {
    if (pageElementsRef.current.get(pageId) === (el ?? undefined)) {
      return;
    }

    const existingObserver = pageObserversRef.current.get(pageId);
    if (existingObserver) {
      existingObserver.disconnect();
      pageObserversRef.current.delete(pageId);
    }

    if (!el) {
      pageElementsRef.current.delete(pageId);
      return;
    }

    pageElementsRef.current.set(pageId, el);

    const updateSize = (): void => {
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      setNodeSizes((prev) => {
        const cur = prev[pageId];
        if (cur && cur.width === width && cur.height === height) return prev;
        return { ...prev, [pageId]: { width, height } };
      });
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(updateSize);
      obs.observe(el);
      pageObserversRef.current.set(pageId, obs);
    }
  }, []);

  const getPageRefCallback = useCallback(
    (pageId: string): ((el: HTMLDivElement | null) => void) => {
      let cb = pageRefCallbacksRef.current.get(pageId);
      if (!cb) {
        cb = (el) => registerPageElement(pageId, el);
        pageRefCallbacksRef.current.set(pageId, cb);
      }
      return cb;
    },
    [registerPageElement],
  );

  useEffect(() => {
    const observers = pageObserversRef.current;
    const elements = pageElementsRef.current;
    const refCallbacks = pageRefCallbacksRef.current;
    return () => {
      for (const obs of observers.values()) {
        obs.disconnect();
      }
      observers.clear();
      elements.clear();
      refCallbacks.clear();
    };
  }, []);

  const handleMeasureCollapsedGroup = useCallback(
    (groupId: string, size: { width: number; height: number }) => {
      setCollapsedGroupSizes((prev) => {
        const cur = prev[groupId];
        if (cur && cur.width === size.width && cur.height === size.height) return prev;
        return { ...prev, [groupId]: size };
      });
    },
    [],
  );

  const handleMeasureNote = useCallback(
    (noteId: string, size: { width: number; height: number }) => {
      setNoteSizes((prev) => {
        const cur = prev[noteId];
        if (cur && cur.width === size.width && cur.height === size.height) return prev;
        return { ...prev, [noteId]: size };
      });
    },
    [],
  );

  const handleViewportPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const isMiddle = e.button === 1;
    const isLeft = e.button === 0;
    if (!isLeft && !isMiddle) return;

    const targetEl = e.target instanceof Element ? e.target : null;
    const isEdgeTarget = Boolean(targetEl?.closest('.dg-edge-hit, .dg-edge-label-pill'));
    const isBackgroundClick =
      e.target === e.currentTarget ||
      Boolean(targetEl?.classList.contains('dg-canvas-world')) ||
      isEdgeTarget;

    if (!isBackgroundClick && !spacePressedRef.current && !isMiddle) {
      return;
    }

    e.preventDefault();
    setIsPanning(true);
    dragSessionRef.current = {
      type: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startViewport: { ...latestViewportRef.current },
      moved: false,
      startedOnEdge: isEdgeTarget,
    };
  }, []);

  const handleNodePointerDown = useCallback(
    (e: React.PointerEvent, nodeId: string, memberId?: string) => {
      if (spacePressedRef.current || e.button === 1) {
        return;
      }
      if (e.button !== 0) return;
      e.stopPropagation();

      const startPos = nodePositions[nodeId] ?? { x: 0, y: 0 };
      dragSessionRef.current = {
        type: 'node',
        nodeId,
        memberId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPos: { ...startPos },
        moved: false,
      };
    },
    [nodePositions],
  );

  const handleGroupPointerDown = useCallback(
    (e: React.PointerEvent, groupId: string) => {
      if (spacePressedRef.current || e.button === 1) {
        return;
      }
      if (e.button !== 0) return;
      e.stopPropagation();

      const group = diagram.groups.find((g) => g.id === groupId);
      if (!group) return;

      const memberStartPositions: Record<string, Point> = {};
      for (const memberId of group.members) {
        if (nodePositions[memberId]) {
          memberStartPositions[memberId] = { ...nodePositions[memberId] };
        }
      }

      dragSessionRef.current = {
        type: 'group',
        groupId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        memberStartPositions,
        moved: false,
      };
    },
    [diagram.groups, nodePositions],
  );

  const handleNotePointerDown = useCallback(
    (e: React.PointerEvent, noteId: string) => {
      if (spacePressedRef.current || e.button === 1) {
        return;
      }
      if (e.button !== 0) return;
      e.stopPropagation();

      const pos = notePositions[noteId] ?? { x: 0, y: 0, width: NOTE_DEFAULT_WIDTH };
      dragSessionRef.current = {
        type: 'note',
        noteId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPos: { x: pos.x, y: pos.y },
        moved: false,
      };
    },
    [notePositions],
  );

  const handleNoteResizePointerDown = useCallback(
    (e: React.PointerEvent, noteId: string, initialWidth: number) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      dragSessionRef.current = {
        type: 'note-resize',
        noteId,
        startClientX: e.clientX,
        startWidth: initialWidth,
      };
    },
    [],
  );

  const handleStartDragBendPoint = useCallback(
    (e: React.PointerEvent, edgeKey: string, bendIndex: number) => {
      if (spacePressedRef.current || e.button === 1) return;
      if (e.button !== 0) return;
      e.stopPropagation();
      const bendPoints = view.edges[edgeKey]?.bendPoints ?? [];
      const targetPt = bendPoints[bendIndex];
      if (!targetPt) return;

      setSelectedEdgeKey(edgeKey);
      callbacksRef.current.onSelectNode(null);
      setSelectedMember(null);
      setSelectedGroupId(null);

      dragSessionRef.current = {
        type: 'bend',
        edgeKey,
        bendIndex,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startBendPos: { ...targetPt },
        bendPoints: bendPoints.map((pt) => ({ ...pt })),
      };
    },
    [view.edges],
  );

  const handleHoverNode = useCallback((nodeId: string | null, memberId?: string | null) => {
    if (!nodeId) {
      setHoveredNode(null);
      return;
    }
    setHoveredNode({ nodeId, memberId: memberId ?? null });
  }, []);

  const handleSelectEdge = useCallback((edgeKey: string) => {
    setSelectedEdgeKey(edgeKey);
    callbacksRef.current.onSelectNode(null);
    setSelectedMember(null);
    setSelectedGroupId(null);
  }, []);

  const gridStep = 24 * view.viewport.zoom;
  const gridStyle: React.CSSProperties = showGrid
    ? {
        backgroundImage: 'radial-gradient(circle, var(--dg-grid-dot) 1px, transparent 1px)',
        backgroundSize: `${gridStep}px ${gridStep}px`,
        backgroundPosition: `${view.viewport.x}px ${view.viewport.y}px`,
      }
    : {};

  const viewportClasses = [
    'dg-canvas-viewport',
    isPanning ? 'is-panning' : '',
    spacePressed ? 'is-space-pan' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={viewportRef}
      className={viewportClasses}
      style={gridStyle}
      onPointerDown={handleViewportPointerDown}
    >
      <div
        className="dg-canvas-world"
        style={{
          transform: `translate(${view.viewport.x}px, ${view.viewport.y}px) scale(${view.viewport.zoom})`,
        }}
      >
        {/* Groups (expanded & collapsed) */}
        {renderedGroups.map(({ group, bounds, collapsed, visibleMembers }) => {
          const isSelected = selectedGroupId === group.id;
          const isHighlighted =
            highlightedGroupIds.has(group.id) ||
            (!collapsed && visibleMembers.some((id) => highlightedNodeIds.has(id)));
          const isDimmed = hasAnyHighlight && !isHighlighted;

          return (
            <GroupBox
              key={group.id}
              group={group}
              bounds={bounds}
              memberCount={visibleMembers.length}
              collapsed={collapsed}
              selected={isSelected}
              highlighted={isHighlighted}
              dimmed={isDimmed}
              onToggleCollapse={onToggleGroupCollapse}
              onPointerDown={handleGroupPointerDown}
              onHoverGroup={setHoveredGroupId}
              onMeasureCollapsed={handleMeasureCollapsedGroup}
            />
          );
        })}

        {/* Orthogonal SVG Edges */}
        <EdgeLayer
          edges={diagram.edges}
          edgeMode={view.edgeMode}
          detailLevel={view.detailLevel}
          darkMode={darkMode}
          nodeRects={nodeRects}
          methodOffsets={methodOffsets}
          collapsedGroupByNode={collapsedGroupByNode}
          groupRects={groupRects}
          groupMembersById={groupMembersById}
          hiddenNodes={hiddenSet}
          edgeBendPoints={view.edges}
          activeTarget={activeTarget}
          selectedEdgeKey={selectedEdgeKey}
          hoveredEdgeKey={hoveredEdgeKey}
          clientToWorld={clientToWorld}
          onHoverEdge={setHoveredEdgeKey}
          onSelectEdge={handleSelectEdge}
          onUpdateBendPoints={onUpdateEdgeBendPoints}
          onStartDragBendPoint={handleStartDragBendPoint}
        />

        {/* Class Cards */}
        {diagram.classes.map((cls) => {
          if (hiddenSet.has(cls.id) || collapsedGroupByNode.has(cls.id)) {
            return null;
          }
          const isSelected = selectedNodeId === cls.id;
          const isHighlighted = highlightedNodeIds.has(cls.id);
          const isDimmed = hasAnyHighlight && !isHighlighted;

          return (
            <ClassCard
              key={cls.id}
              node={cls}
              position={nodePositions[cls.id] ?? { x: 0, y: 0 }}
              darkMode={darkMode}
              detailLevel={view.detailLevel}
              selected={isSelected}
              highlighted={isHighlighted}
              dimmed={isDimmed}
              hoveredMemberId={hoveredNode?.nodeId === cls.id ? hoveredNode.memberId : null}
              selectedMemberId={
                selectedMember?.nodeId === cls.id ? selectedMember.memberId : null
              }
              onPointerDown={handleNodePointerDown}
              onHoverNode={handleHoverNode}
              onHideNode={onHideNode}
              onMeasure={handleMeasureClass}
            />
          );
        })}

        {/* Page Cards (uses renderPageNode from Task 7 when provided, otherwise clean fallback) */}
        {diagram.pages.map((page) => {
          if (hiddenSet.has(page.id) || collapsedGroupByNode.has(page.id)) {
            return null;
          }
          const pos = nodePositions[page.id] ?? { x: 0, y: 0 };
          const isSelected = selectedNodeId === page.id;
          const isHighlighted = highlightedNodeIds.has(page.id);
          const isDimmed = hasAnyHighlight && !isHighlighted;
          const asset = assets?.[page.id];

          if (renderPageNode) {
            return (
              <React.Fragment key={page.id}>
                {renderPageNode({
                  page,
                  asset,
                  position: pos,
                  darkMode,
                  detailLevel: view.detailLevel,
                  selected: isSelected,
                  highlighted: isHighlighted,
                  dimmed: isDimmed,
                  onPointerDown: (e) => handleNodePointerDown(e, page.id),
                  onMouseEnter: () => handleHoverNode(page.id, null),
                  onMouseLeave: () => handleHoverNode(null, null),
                  onHideNode,
                  onOpenLightbox: onOpenPageLightbox,
                  registerElement: getPageRefCallback(page.id),
                })}
              </React.Fragment>
            );
          }

          const headerColor = resolveHeaderColor(page.status, page.color, darkMode);
          const fallbackClasses = [
            'dg-page-card-fallback',
            isSelected ? 'is-selected' : '',
            isHighlighted ? 'is-highlighted' : '',
            isDimmed ? 'is-dimmed' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <div
              key={page.id}
              ref={getPageRefCallback(page.id)}
              className={fallbackClasses}
              data-node-id={page.id}
              style={{ left: pos.x, top: pos.y }}
              onPointerDown={(e) => handleNodePointerDown(e, page.id)}
              onMouseEnter={() => handleHoverNode(page.id, null)}
              onMouseLeave={() => handleHoverNode(null, null)}
            >
              <div className="dg-card-header" style={{ backgroundColor: headerColor }}>
                <div className="dg-card-title-group">
                  <span className="dg-card-title" title={page.id}>
                    {page.title}
                  </span>
                </div>
                {onHideNode ? (
                  <button
                    type="button"
                    className="dg-card-hide-btn"
                    title="Skrýt v pohledu"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onHideNode(page.id);
                    }}
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <div className="dg-page-route-bar">
                <span>{page.route ?? page.id}</span>
                <button
                  type="button"
                  className="dg-page-lightbox-btn"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenPageLightbox?.(page.id);
                  }}
                >
                  1:1 ↗
                </button>
              </div>
              <div className="dg-page-preview-placeholder">{page.viewport} náhled</div>
              {page.note ? <div className="dg-card-note-footer">{page.note}</div> : null}
            </div>
          );
        })}

        {/* Sticky Notes */}
        {diagram.notes.map((note) => {
          const np = notePositions[note.id] ?? { x: 80, y: 80, width: NOTE_DEFAULT_WIDTH };
          return (
            <NoteCard
              key={note.id}
              note={note}
              position={{ x: np.x, y: np.y }}
              width={np.width}
              onDragStart={handleNotePointerDown}
              onResizeStart={handleNoteResizePointerDown}
              onMeasure={handleMeasureNote}
            />
          );
        })}
      </div>

      {/* Bottom-right Zoom & Fit HUD */}
      <div
        className="dg-canvas-hud"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="dg-hud-btn"
          title="Oddálit"
          aria-label="Oddálit"
          onClick={() => zoomBy(1 / 1.2)}
        >
          −
        </button>
        <span className="dg-hud-zoom">{Math.round(view.viewport.zoom * 100)}%</span>
        <button
          type="button"
          className="dg-hud-btn"
          title="Přiblížit"
          aria-label="Přiblížit"
          onClick={() => zoomBy(1.2)}
        >
          +
        </button>
        <span className="dg-hud-sep" />
        <button
          type="button"
          className="dg-hud-btn"
          title="Přizpůsobit obrazovce"
          onClick={fitToScreen}
        >
          Fit
        </button>
      </div>
    </div>
  );
});
