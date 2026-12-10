import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Diagram, ViewLayout } from '../../../../../src/core/model/index.js';
import {
    type Size,
    computeGroupBoundsAndMembership,
    computeNodePositions,
    computeNodeRects,
    computeNotePositions,
} from '../../../geometry/bounds.js';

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

function usePageResizeObservers(
    setNodeSizes: React.Dispatch<React.SetStateAction<Record<string, Size>>>,
): (pageId: string) => (el: HTMLDivElement | null) => void {
    const observersRef = useRef<Map<string, ResizeObserver>>(new Map());
    const elementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
    const refCallbacksRef = useRef<Map<string, (el: HTMLDivElement | null) => void>>(new Map());

    const registerPageElement = useCallback(
        (pageId: string, el: HTMLDivElement | null) => {
            if (elementsRef.current.get(pageId) === (el ?? undefined)) return;

            const existingObserver = observersRef.current.get(pageId);
            if (existingObserver) {
                existingObserver.disconnect();
                observersRef.current.delete(pageId);
            }
            if (!el) {
                elementsRef.current.delete(pageId);
                return;
            }

            elementsRef.current.set(pageId, el);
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
                observersRef.current.set(pageId, obs);
            }
        },
        [setNodeSizes],
    );

    useEffect(() => {
        const observers = observersRef.current;
        const elements = elementsRef.current;
        const refCallbacks = refCallbacksRef.current;
        return () => {
            for (const obs of observers.values()) obs.disconnect();
            observers.clear();
            elements.clear();
            refCallbacks.clear();
        };
    }, []);

    return useCallback(
        (pageId: string) => {
            let cb = refCallbacksRef.current.get(pageId);
            if (!cb) {
                cb = (el) => registerPageElement(pageId, el);
                refCallbacksRef.current.set(pageId, cb);
            }
            return cb;
        },
        [registerPageElement],
    );
}

function useMeasurementState() {
    const [nodeSizes, setNodeSizes] = useState<Record<string, Size>>({});
    const [methodOffsets, setMethodOffsets] = useState<Record<string, Record<string, number>>>({});
    const [collapsedGroupSizes, setCollapsedGroupSizes] = useState<Record<string, Size>>({});
    const [noteSizes, setNoteSizes] = useState<Record<string, Size>>({});

    const getPageRefCallback = usePageResizeObservers(setNodeSizes);

    const handleMeasureClass = useCallback(
        (nodeId: string, measurement: Size & { methodOffsets: Record<string, number> }) => {
            setNodeSizes((prev) => {
                const cur = prev[nodeId];
                if (cur && cur.width === measurement.width && cur.height === measurement.height)
                    return prev;
                return {
                    ...prev,
                    [nodeId]: { width: measurement.width, height: measurement.height },
                };
            });
            setMethodOffsets((prev) => {
                if (shallowEqualOffsets(prev[nodeId], measurement.methodOffsets)) return prev;
                return { ...prev, [nodeId]: measurement.methodOffsets };
            });
        },
        [],
    );

    const handleMeasureCollapsedGroup = useCallback((groupId: string, size: Size) => {
        setCollapsedGroupSizes((prev) => {
            const cur = prev[groupId];
            if (cur && cur.width === size.width && cur.height === size.height) return prev;
            return { ...prev, [groupId]: size };
        });
    }, []);

    const handleMeasureNote = useCallback((noteId: string, size: Size) => {
        setNoteSizes((prev) => {
            const cur = prev[noteId];
            if (cur && cur.width === size.width && cur.height === size.height) return prev;
            return { ...prev, [noteId]: size };
        });
    }, []);

    return {
        nodeSizes,
        methodOffsets,
        collapsedGroupSizes,
        noteSizes,
        getPageRefCallback,
        handleMeasureClass,
        handleMeasureCollapsedGroup,
        handleMeasureNote,
    };
}

/** Track measured DOM card/note/group sizes, node rects, group bounds, and PageNode ref callbacks. */
export function useCanvasMeasurements(params: {
    diagram: Diagram;
    view: ViewLayout;
    showLayers: boolean;
}) {
    const { diagram, view, showLayers } = params;
    const state = useMeasurementState();
    const hiddenSet = useMemo(() => new Set(view.hiddenNodes), [view.hiddenNodes]);

    const nodePositions = useMemo(
        () => computeNodePositions(diagram.classes, diagram.pages, view.nodes),
        [diagram.classes, diagram.pages, view.nodes],
    );
    const notePositions = useMemo(
        () => computeNotePositions(diagram.notes, view.notes),
        [diagram.notes, view.notes],
    );
    const nodeRects = useMemo(
        () => computeNodeRects(diagram.classes, diagram.pages, nodePositions, state.nodeSizes),
        [diagram.classes, diagram.pages, nodePositions, state.nodeSizes],
    );

    const groupLayout = useMemo(
        () =>
            computeGroupBoundsAndMembership({
                classes: diagram.classes,
                pages: diagram.pages,
                groups: diagram.groups,
                layers: diagram.layers,
                showLayers,
                hiddenNodes: hiddenSet,
                viewGroups: view.groups,
                nodeRects,
                collapsedGroupSizes: state.collapsedGroupSizes,
            }),
        [
            diagram.classes,
            diagram.pages,
            diagram.groups,
            diagram.layers,
            showLayers,
            hiddenSet,
            view.groups,
            nodeRects,
            state.collapsedGroupSizes,
        ],
    );

    const getMeasuredSizes = useCallback((): Record<string, Size> => {
        const out: Record<string, Size> = {};
        for (const [id, rect] of Object.entries(nodeRects)) {
            if (rect.width > 0 && rect.height > 0)
                out[id] = { width: rect.width, height: rect.height };
        }
        return out;
    }, [nodeRects]);

    return {
        hiddenSet,
        nodePositions,
        notePositions,
        nodeRects,
        methodOffsets: state.methodOffsets,
        noteSizes: state.noteSizes,
        ...groupLayout,
        handleMeasureClass: state.handleMeasureClass,
        getPageRefCallback: state.getPageRefCallback,
        handleMeasureCollapsedGroup: state.handleMeasureCollapsedGroup,
        handleMeasureNote: state.handleMeasureNote,
        getMeasuredSizes,
    };
}
