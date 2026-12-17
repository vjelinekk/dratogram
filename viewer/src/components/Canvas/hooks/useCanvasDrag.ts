import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Group, Point, ViewLayout } from '@core/model/index.js';
import {
    NOTE_DEFAULT_WIDTH,
    NOTE_MAX_WIDTH,
    NOTE_MIN_WIDTH,
    type NotePosition,
    clamp,
} from '../../../geometry/bounds.js';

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

interface DragCallbacks {
    onChangeViewport: (vp: ViewLayout['viewport']) => void;
    onMoveNode: (nodeId: string, pos: Point) => void;
    onMoveNodesBatch: (updates: Record<string, Point>) => void;
    onMoveNote: (noteId: string, pos: Point) => void;
    onResizeNote: (noteId: string, width: number) => void;
    onUpdateEdgeBendPoints: (edgeKey: string, bendPoints: Point[]) => void;
    selectNode: (nodeId: string, memberId?: string) => void;
    selectGroup: (groupId: string) => void;
    selectEdge: (edgeKey: string) => void;
    clearSelection: () => void;
    clearHover: () => void;
}

function moveWithThreshold(
    session: { startClientX: number; startClientY: number; moved: boolean },
    clientX: number,
    clientY: number,
): { dx: number; dy: number; active: boolean } {
    const dx = clientX - session.startClientX;
    const dy = clientY - session.startClientY;
    if (!session.moved && Math.hypot(dx, dy) > 3) {
        session.moved = true;
    }
    return { dx, dy, active: session.moved };
}

function applyGroupDragMove(
    session: Extract<DragSession, { type: 'group' }>,
    clientX: number,
    clientY: number,
    zoom: number,
    onMoveNodesBatch: (updates: Record<string, Point>) => void,
): void {
    const { dx, dy, active } = moveWithThreshold(session, clientX, clientY);
    if (!active) return;
    const wdx = Math.round(dx / zoom);
    const wdy = Math.round(dy / zoom);
    const updates: Record<string, Point> = {};
    for (const [memberId, startPos] of Object.entries(session.memberStartPositions)) {
        updates[memberId] = { x: startPos.x + wdx, y: startPos.y + wdy };
    }
    onMoveNodesBatch(updates);
}

function applyDragMove(
    session: DragSession,
    clientX: number,
    clientY: number,
    zoom: number,
    callbacks: DragCallbacks,
): void {
    if (session.type === 'pan') {
        const { dx, dy, active } = moveWithThreshold(session, clientX, clientY);
        if (active) {
            callbacks.onChangeViewport({
                x: Math.round(session.startViewport.x + dx),
                y: Math.round(session.startViewport.y + dy),
                zoom: session.startViewport.zoom,
            });
        }
        return;
    }
    if (session.type === 'node') {
        const { dx, dy, active } = moveWithThreshold(session, clientX, clientY);
        if (active) {
            callbacks.onMoveNode(session.nodeId, {
                x: Math.round(session.startPos.x + dx / zoom),
                y: Math.round(session.startPos.y + dy / zoom),
            });
        }
        return;
    }
    if (session.type === 'group') {
        applyGroupDragMove(session, clientX, clientY, zoom, callbacks.onMoveNodesBatch);
        return;
    }
    if (session.type === 'note') {
        const { dx, dy, active } = moveWithThreshold(session, clientX, clientY);
        if (active) {
            callbacks.onMoveNote(session.noteId, {
                x: Math.round(session.startPos.x + dx / zoom),
                y: Math.round(session.startPos.y + dy / zoom),
            });
        }
        return;
    }
    if (session.type === 'note-resize') {
        const dx = (clientX - session.startClientX) / zoom;
        callbacks.onResizeNote(
            session.noteId,
            Math.round(clamp(session.startWidth + dx, NOTE_MIN_WIDTH, NOTE_MAX_WIDTH)),
        );
        return;
    }
    const wdx = (clientX - session.startClientX) / zoom;
    const wdy = (clientY - session.startClientY) / zoom;
    const nextBends = session.bendPoints.map((pt, idx) =>
        idx === session.bendIndex
            ? {
                  x: Math.round(session.startBendPos.x + wdx),
                  y: Math.round(session.startBendPos.y + wdy),
              }
            : pt,
    );
    callbacks.onUpdateEdgeBendPoints(session.edgeKey, nextBends);
}

function finishDragSession(session: DragSession, callbacks: DragCallbacks): void {
    if (session.type === 'pan' && !session.moved && !session.startedOnEdge) {
        callbacks.clearSelection();
    } else if (session.type === 'node' && !session.moved) {
        callbacks.selectNode(session.nodeId, session.memberId);
    } else if (session.type === 'group' && !session.moved) {
        callbacks.selectGroup(session.groupId);
    }
}

function useDragWindowListeners(
    dragSessionRef: React.RefObject<DragSession | null>,
    latestViewportRef: React.RefObject<ViewLayout['viewport']>,
    callbacksRef: React.RefObject<DragCallbacks>,
    setIsPanning: React.Dispatch<React.SetStateAction<boolean>>,
): void {
    useEffect(() => {
        const handlePointerMove = (e: PointerEvent): void => {
            const session = dragSessionRef.current;
            if (!session) return;
            applyDragMove(
                session,
                e.clientX,
                e.clientY,
                latestViewportRef.current.zoom,
                callbacksRef.current,
            );
        };
        const handlePointerUp = (): void => {
            const session = dragSessionRef.current;
            if (!session) return;
            dragSessionRef.current = null;
            setIsPanning(false);
            finishDragSession(session, callbacksRef.current);
        };

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);
        return () => {
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerUp);
            window.removeEventListener('pointercancel', handlePointerUp);
        };
    }, [dragSessionRef, latestViewportRef, callbacksRef, setIsPanning]);
}

function useNoteAndBendDragStarters(params: {
    dragSessionRef: React.RefObject<DragSession | null>;
    spacePressedRef: React.RefObject<boolean>;
    viewEdges: Record<string, { bendPoints: Point[] }>;
    notePositions: Record<string, NotePosition>;
    callbacksRef: React.RefObject<DragCallbacks>;
}) {
    const { dragSessionRef, spacePressedRef, viewEdges, notePositions, callbacksRef } = params;

    const handleNotePointerDown = useCallback(
        (e: React.PointerEvent, noteId: string) => {
            if (spacePressedRef.current || e.button === 1 || e.button !== 0) return;
            e.stopPropagation();
            callbacksRef.current.clearHover();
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
        [dragSessionRef, spacePressedRef, notePositions, callbacksRef],
    );

    const handleNoteResizePointerDown = useCallback(
        (e: React.PointerEvent, noteId: string, initialWidth: number) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            callbacksRef.current.clearHover();
            dragSessionRef.current = {
                type: 'note-resize',
                noteId,
                startClientX: e.clientX,
                startWidth: initialWidth,
            };
        },
        [dragSessionRef, callbacksRef],
    );

    const handleStartDragBendPoint = useCallback(
        (e: React.PointerEvent, edgeKey: string, bendIndex: number) => {
            if (spacePressedRef.current || e.button === 1 || e.button !== 0) return;
            e.stopPropagation();
            const bendPoints = viewEdges[edgeKey]?.bendPoints ?? [];
            const targetPt = bendPoints[bendIndex];
            if (!targetPt) return;

            callbacksRef.current.clearHover();
            callbacksRef.current.selectEdge(edgeKey);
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
        [dragSessionRef, spacePressedRef, viewEdges, callbacksRef],
    );

    return { handleNotePointerDown, handleNoteResizePointerDown, handleStartDragBendPoint };
}

function useNodeAndGroupDragStarters(params: {
    dragSessionRef: React.RefObject<DragSession | null>;
    spacePressedRef: React.RefObject<boolean>;
    latestViewportRef: React.RefObject<ViewLayout['viewport']>;
    callbacksRef: React.RefObject<DragCallbacks>;
    groups: Group[];
    nodePositions: Record<string, Point>;
    setIsPanning: React.Dispatch<React.SetStateAction<boolean>>;
}) {
    const {
        dragSessionRef,
        spacePressedRef,
        latestViewportRef,
        callbacksRef,
        groups,
        nodePositions,
        setIsPanning,
    } = params;

    const handleViewportPointerDown = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            const isMiddle = e.button === 1;
            if (e.button !== 0 && !isMiddle) return;

            const targetEl = e.target instanceof Element ? e.target : null;
            const isEdgeTarget = Boolean(targetEl?.closest('.dg-edge-hit, .dg-edge-label-pill'));
            const isBackgroundClick =
                e.target === e.currentTarget ||
                Boolean(targetEl?.classList.contains('dg-canvas-world')) ||
                isEdgeTarget;

            if (!isBackgroundClick && !spacePressedRef.current && !isMiddle) return;

            e.preventDefault();
            callbacksRef.current.clearHover();
            setIsPanning(true);
            dragSessionRef.current = {
                type: 'pan',
                startClientX: e.clientX,
                startClientY: e.clientY,
                startViewport: { ...latestViewportRef.current },
                moved: false,
                startedOnEdge: isEdgeTarget,
            };
        },
        [dragSessionRef, spacePressedRef, latestViewportRef, callbacksRef, setIsPanning],
    );

    const handleNodePointerDown = useCallback(
        (e: React.PointerEvent, nodeId: string, memberId?: string) => {
            if (spacePressedRef.current || e.button === 1 || e.button !== 0) return;
            e.stopPropagation();
            callbacksRef.current.clearHover();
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
        [dragSessionRef, spacePressedRef, callbacksRef, nodePositions],
    );

    const handleGroupPointerDown = useCallback(
        (e: React.PointerEvent, groupId: string) => {
            if (spacePressedRef.current || e.button === 1 || e.button !== 0) return;
            e.stopPropagation();
            const group = groups.find((g) => g.id === groupId);
            if (!group) return;

            callbacksRef.current.clearHover();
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
        [dragSessionRef, spacePressedRef, callbacksRef, groups, nodePositions],
    );

    return { handleViewportPointerDown, handleNodePointerDown, handleGroupPointerDown };
}

export interface UseCanvasDragParams {
    groups: Group[];
    viewEdges: Record<string, { bendPoints: Point[] }>;
    nodePositions: Record<string, Point>;
    notePositions: Record<string, NotePosition>;
    spacePressedRef: React.RefObject<boolean>;
    latestViewportRef: React.RefObject<ViewLayout['viewport']>;
    onChangeViewport: (vp: ViewLayout['viewport']) => void;
    onMoveNode: (nodeId: string, pos: Point) => void;
    onMoveNodesBatch: (updates: Record<string, Point>) => void;
    onMoveNote: (noteId: string, pos: Point) => void;
    onResizeNote: (noteId: string, width: number) => void;
    onUpdateEdgeBendPoints: (edgeKey: string, bendPoints: Point[]) => void;
    selectNode: (nodeId: string, memberId?: string) => void;
    selectGroup: (groupId: string) => void;
    selectEdge: (edgeKey: string) => void;
    clearSelection: () => void;
    clearHover: () => void;
}

/** Pointer drag state machine for pan, node, group batch, note, note resize, and bendPoint drags. */
export function useCanvasDrag(params: UseCanvasDragParams) {
    const [isPanning, setIsPanning] = useState(false);
    const dragSessionRef = useRef<DragSession | null>(null);
    const callbacksRef = useRef<DragCallbacks>(params);
    useLayoutEffect(() => {
        callbacksRef.current = params;
    });

    useDragWindowListeners(dragSessionRef, params.latestViewportRef, callbacksRef, setIsPanning);

    const primaryStarters = useNodeAndGroupDragStarters({
        dragSessionRef,
        spacePressedRef: params.spacePressedRef,
        latestViewportRef: params.latestViewportRef,
        callbacksRef,
        groups: params.groups,
        nodePositions: params.nodePositions,
        setIsPanning,
    });

    const secondaryStarters = useNoteAndBendDragStarters({
        dragSessionRef,
        spacePressedRef: params.spacePressedRef,
        viewEdges: params.viewEdges,
        notePositions: params.notePositions,
        callbacksRef,
    });

    return {
        isPanning,
        ...primaryStarters,
        ...secondaryStarters,
    };
}
