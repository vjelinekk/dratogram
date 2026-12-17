import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Diagram, Point, ViewLayout } from '@core/model/index.js';
import {
    MAX_ZOOM,
    MIN_ZOOM,
    type NotePosition,
    type RenderedGroupInfo,
    type Size,
    clamp,
    computeFitViewport,
} from '../../../geometry/bounds.js';
import type { Rect } from '../../../geometry/edgeRouter.js';

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function useSpacePanKey() {
    const [spacePressed, setSpacePressed] = useState(false);
    const spacePressedRef = useRef(false);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent): void => {
            if (e.code === 'Space' && !isEditableTarget(e.target)) {
                if (!spacePressedRef.current) {
                    spacePressedRef.current = true;
                    setSpacePressed(true);
                }
                e.preventDefault();
            }
        };
        const resetSpace = (): void => {
            spacePressedRef.current = false;
            setSpacePressed(false);
        };
        const handleKeyUp = (e: KeyboardEvent): void => {
            if (e.code === 'Space') resetSpace();
        };

        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        window.addEventListener('blur', resetSpace);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
            window.removeEventListener('blur', resetSpace);
        };
    }, []);

    return { spacePressed, spacePressedRef };
}

function useWheelZoom(
    viewportRef: React.RefObject<HTMLDivElement | null>,
    latestViewportRef: React.RefObject<ViewLayout['viewport']>,
    onChangeViewportRef: React.RefObject<(vp: ViewLayout['viewport']) => void>,
    onViewportTransformRef: React.RefObject<(() => void) | undefined>,
): void {
    useEffect(() => {
        const el = viewportRef.current;
        if (!el) return undefined;

        const handleWheel = (e: WheelEvent): void => {
            e.preventDefault();
            onViewportTransformRef.current?.();
            const rect = el.getBoundingClientRect();
            const vp = latestViewportRef.current;
            const sensitivity = e.ctrlKey ? 0.006 : 0.0018;
            const factor = Math.exp(-e.deltaY * sensitivity);
            const nextZoom = clamp(vp.zoom * factor, MIN_ZOOM, MAX_ZOOM);
            const cursorX = e.clientX - rect.left;
            const cursorY = e.clientY - rect.top;
            const worldX = (cursorX - vp.x) / vp.zoom;
            const worldY = (cursorY - vp.y) / vp.zoom;

            onChangeViewportRef.current({
                x: Math.round((cursorX - worldX * nextZoom) * 100) / 100,
                y: Math.round((cursorY - worldY * nextZoom) * 100) / 100,
                zoom: Math.round(nextZoom * 1000) / 1000,
            });
        };

        el.addEventListener('wheel', handleWheel, { passive: false });
        return () => el.removeEventListener('wheel', handleWheel);
    }, [viewportRef, latestViewportRef, onChangeViewportRef, onViewportTransformRef]);
}

function computeCenterZoomViewport(
    rect: DOMRect,
    vp: ViewLayout['viewport'],
    factor: number,
): ViewLayout['viewport'] {
    const nextZoom = clamp(vp.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const wx = (cx - vp.x) / vp.zoom;
    const wy = (cy - vp.y) / vp.zoom;
    return {
        x: Math.round(cx - wx * nextZoom),
        y: Math.round(cy - wy * nextZoom),
        zoom: Math.round(nextZoom * 1000) / 1000,
    };
}

function resolveFocusTargetRect(
    nodeId: string,
    collapsedGroupByNode: Map<string, string>,
    groupRects: Record<string, Rect>,
    nodeRects: Record<string, Rect>,
    notePositions: Record<string, NotePosition>,
    noteSizes: Record<string, Size>,
): Rect | undefined {
    const collapsedGroup = collapsedGroupByNode.get(nodeId);
    if (collapsedGroup) return groupRects[collapsedGroup];
    if (nodeRects[nodeId]) return nodeRects[nodeId];
    const notePos = notePositions[nodeId];
    if (!notePos) return undefined;
    return {
        x: notePos.x,
        y: notePos.y,
        width: notePos.width,
        height: noteSizes[nodeId]?.height ?? 120,
    };
}

function useViewportNonceSync(
    focusNodeId: string | null | undefined,
    focusNonce: number | undefined,
    fitNonce: number | undefined,
    focusNode: (nodeId: string) => void,
    fitToScreen: () => void,
): void {
    const lastFocusRef = useRef<{ id: string | null | undefined; nonce: number | undefined }>({
        id: undefined,
        nonce: undefined,
    });
    useEffect(() => {
        if (!focusNodeId) return;
        if (lastFocusRef.current.id === focusNodeId && lastFocusRef.current.nonce === focusNonce) {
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
}

export interface UseCanvasViewportParams {
    viewportRef: React.RefObject<HTMLDivElement | null>;
    diagram: Diagram;
    viewViewport: ViewLayout['viewport'];
    showLayers: boolean;
    hiddenSet: Set<string>;
    collapsedGroupByNode: Map<string, string>;
    nodeRects: Record<string, Rect>;
    renderedGroups: RenderedGroupInfo[];
    groupRects: Record<string, Rect>;
    notePositions: Record<string, NotePosition>;
    noteSizes: Record<string, Size>;
    focusNodeId?: string | null;
    focusNonce?: number;
    fitNonce?: number;
    topOffsetPx: number;
    onChangeViewport: (vp: ViewLayout['viewport']) => void;
    onFocusSelection: (nodeId: string | null) => void;
    onViewportTransform?: () => void;
}

function useFocusNodeCallback(
    params: UseCanvasViewportParams,
    latestViewportRef: React.RefObject<ViewLayout['viewport']>,
    onChangeViewportRef: React.RefObject<(vp: ViewLayout['viewport']) => void>,
): (nodeId: string) => void {
    const { viewportRef, diagram, topOffsetPx, onFocusSelection } = params;
    return useCallback(
        (nodeId: string) => {
            const el = viewportRef.current;
            if (!el) return;
            const targetRect = resolveFocusTargetRect(
                nodeId,
                params.collapsedGroupByNode,
                params.groupRects,
                params.nodeRects,
                params.notePositions,
                params.noteSizes,
            );
            if (!targetRect) return;

            const rect = el.getBoundingClientRect();
            const nextZoom = Math.max(latestViewportRef.current.zoom, 0.85);
            const cx = targetRect.x + targetRect.width / 2;
            const cy = targetRect.y + targetRect.height / 2;
            const isDiagramNode =
                diagram.classes.some((c) => c.id === nodeId) ||
                diagram.pages.some((p) => p.id === nodeId);

            onChangeViewportRef.current({
                x: Math.round(rect.width / 2 - cx * nextZoom),
                y: Math.round((rect.height + topOffsetPx) / 2 - cy * nextZoom),
                zoom: Math.round(nextZoom * 1000) / 1000,
            });
            onFocusSelection(isDiagramNode ? nodeId : null);
        },
        [
            viewportRef,
            latestViewportRef,
            onChangeViewportRef,
            params.collapsedGroupByNode,
            params.groupRects,
            params.nodeRects,
            params.notePositions,
            params.noteSizes,
            diagram.classes,
            diagram.pages,
            topOffsetPx,
            onFocusSelection,
        ],
    );
}

/** Viewport pan/zoom math, wheel zoom listener, Space pan key, fit-to-screen, and focusNode. */
export function useCanvasViewport(params: UseCanvasViewportParams) {
    const { viewportRef, diagram, viewViewport, topOffsetPx } = params;

    const latestViewportRef = useRef(viewViewport);
    const onChangeViewportRef = useRef(params.onChangeViewport);
    const onViewportTransformRef = useRef(params.onViewportTransform);
    useLayoutEffect(() => {
        latestViewportRef.current = viewViewport;
        onChangeViewportRef.current = params.onChangeViewport;
        onViewportTransformRef.current = params.onViewportTransform;
    });

    const { spacePressed, spacePressedRef } = useSpacePanKey();
    useWheelZoom(viewportRef, latestViewportRef, onChangeViewportRef, onViewportTransformRef);

    const clientToWorld = useCallback(
        (clientX: number, clientY: number): Point => {
            const rect = viewportRef.current?.getBoundingClientRect();
            const vp = latestViewportRef.current;
            if (!rect) return { x: 0, y: 0 };
            return {
                x: (clientX - rect.left - vp.x) / vp.zoom,
                y: (clientY - rect.top - vp.y) / vp.zoom,
            };
        },
        [viewportRef],
    );

    const zoomBy = useCallback(
        (factor: number) => {
            const el = viewportRef.current;
            if (!el) return;
            onViewportTransformRef.current?.();
            onChangeViewportRef.current(
                computeCenterZoomViewport(
                    el.getBoundingClientRect(),
                    latestViewportRef.current,
                    factor,
                ),
            );
        },
        [viewportRef],
    );

    const fitToScreen = useCallback(() => {
        const el = viewportRef.current;
        if (!el) return;
        onViewportTransformRef.current?.();
        const rect = el.getBoundingClientRect();
        onChangeViewportRef.current(
            computeFitViewport({
                viewportWidth: rect.width,
                viewportHeight: rect.height,
                topOffsetPx,
                classes: diagram.classes,
                pages: diagram.pages,
                notes: diagram.notes,
                layers: diagram.layers,
                showLayers: params.showLayers,
                hiddenNodes: params.hiddenSet,
                collapsedGroupByNode: params.collapsedGroupByNode,
                nodeRects: params.nodeRects,
                renderedGroups: params.renderedGroups,
                notePositions: params.notePositions,
                noteSizes: params.noteSizes,
            }),
        );
    }, [
        viewportRef,
        topOffsetPx,
        diagram.classes,
        diagram.pages,
        diagram.notes,
        diagram.layers,
        params.showLayers,
        params.hiddenSet,
        params.collapsedGroupByNode,
        params.nodeRects,
        params.renderedGroups,
        params.notePositions,
        params.noteSizes,
    ]);

    const focusNode = useFocusNodeCallback(params, latestViewportRef, onChangeViewportRef);
    useViewportNonceSync(
        params.focusNodeId,
        params.focusNonce,
        params.fitNonce,
        focusNode,
        fitToScreen,
    );

    return {
        spacePressed,
        spacePressedRef,
        latestViewportRef,
        clientToWorld,
        zoomBy,
        fitToScreen,
        focusNode,
    };
}
