import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ClassMethod, ClassNode, DetailLevel } from '@core/model/index.js';
import {
    type ViewportRect,
    shouldKeepMethodPopoverOpen,
} from '../../../geometry/methodSignature.js';
import { useGlobalShortcuts } from '../../../hooks/useGlobalShortcuts.js';
import type { HoveredTarget } from '../../../state/hoverTarget.js';

export interface ActiveMethodPopover {
    nodeId: string;
    method: ClassMethod;
    anchorRect: ViewportRect;
}

const OPEN_DELAY_MS = 200;
const CLOSE_DELAY_MS = 150;

function findMethodRowElement(
    viewportEl: HTMLElement | null,
    nodeId: string,
    memberId: string,
): HTMLElement | null {
    if (!viewportEl) return null;
    const cards = viewportEl.querySelectorAll<HTMLElement>('[data-node-id]');
    for (const card of cards) {
        if (card.dataset.nodeId !== nodeId) continue;
        const rows = card.querySelectorAll<HTMLElement>('[data-method-id]');
        for (const row of rows) {
            if (row.dataset.methodId === memberId) return row;
        }
    }
    return null;
}

function isRowSignatureOverflowing(rowEl: HTMLElement): boolean {
    const sigEl = rowEl.querySelector<HTMLElement>('.dg-method-sig');
    if (!sigEl) return false;
    return sigEl.scrollWidth > sigEl.clientWidth + 1;
}

function toViewportRect(rect: DOMRect): ViewportRect {
    return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
    };
}

function resolveOverflowingMethod(
    viewportEl: HTMLElement | null,
    classes: ClassNode[],
    hoveredTarget: HoveredTarget | null,
): { nodeId: string; memberId: string; method: ClassMethod } | null {
    if (!hoveredTarget || hoveredTarget.kind !== 'node' || !hoveredTarget.memberId) {
        return null;
    }
    const { nodeId, memberId } = hoveredTarget;
    const cls = classes.find((c) => c.id === nodeId);
    const method = cls?.methods.find((m) => m.id === memberId);
    if (!method) return null;
    const rowEl = findMethodRowElement(viewportEl, nodeId, memberId);
    if (!rowEl || !isRowSignatureOverflowing(rowEl)) return null;
    return { nodeId, memberId, method };
}

function usePopoverTimers(
    latestHoveredRef: React.RefObject<HoveredTarget | null>,
    latestPopoverRef: React.RefObject<ActiveMethodPopover | null>,
    setPopover: React.Dispatch<React.SetStateAction<ActiveMethodPopover | null>>,
) {
    const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pointerInPopoverRef = useRef(false);

    const clearTimers = useCallback(() => {
        if (openTimerRef.current) {
            clearTimeout(openTimerRef.current);
            openTimerRef.current = null;
        }
        if (closeTimerRef.current) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
    }, []);

    const closePopover = useCallback(() => {
        clearTimers();
        pointerInPopoverRef.current = false;
        setPopover((prev) => (prev === null ? prev : null));
    }, [clearTimers, setPopover]);

    const scheduleClose = useCallback(
        (delayMs = CLOSE_DELAY_MS) => {
            if (openTimerRef.current) {
                clearTimeout(openTimerRef.current);
                openTimerRef.current = null;
            }
            if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
            closeTimerRef.current = setTimeout(() => {
                closeTimerRef.current = null;
                const current = latestPopoverRef.current;
                const active = current
                    ? { nodeId: current.nodeId, methodId: current.method.id }
                    : null;
                if (
                    delayMs === 0 ||
                    !shouldKeepMethodPopoverOpen(
                        active,
                        pointerInPopoverRef.current,
                        latestHoveredRef.current,
                    )
                ) {
                    setPopover((prev) => (prev === null ? prev : null));
                }
            }, delayMs);
        },
        [latestHoveredRef, latestPopoverRef, setPopover],
    );

    const handlePopoverMouseEnter = useCallback(() => {
        pointerInPopoverRef.current = true;
        clearTimers();
    }, [clearTimers]);

    const handlePopoverMouseLeave = useCallback(() => {
        pointerInPopoverRef.current = false;
        scheduleClose();
    }, [scheduleClose]);

    return {
        openTimerRef,
        pointerInPopoverRef,
        clearTimers,
        closePopover,
        scheduleClose,
        handlePopoverMouseEnter,
        handlePopoverMouseLeave,
    };
}

export interface UseMethodSignaturePopoverParams {
    viewportRef: React.RefObject<HTMLDivElement | null>;
    classes: ClassNode[];
    detailLevel: DetailLevel;
    hoveredTarget: HoveredTarget | null;
}

/**
 * Manage delayed opening, pointer-in-popover grace handling, and closing of the
 * zoom-independent method signature popover for overflowing method rows.
 */
export function useMethodSignaturePopover(params: UseMethodSignaturePopoverParams) {
    const { viewportRef, classes, detailLevel, hoveredTarget } = params;
    const [popover, setPopover] = useState<ActiveMethodPopover | null>(null);
    const latestHoveredRef = useRef(hoveredTarget);
    const latestPopoverRef = useRef(popover);

    useLayoutEffect(() => {
        latestHoveredRef.current = hoveredTarget;
        latestPopoverRef.current = popover;
    });

    const {
        openTimerRef,
        pointerInPopoverRef,
        clearTimers,
        closePopover,
        scheduleClose,
        handlePopoverMouseEnter,
        handlePopoverMouseLeave,
    } = usePopoverTimers(latestHoveredRef, latestPopoverRef, setPopover);

    const handleEscape = useCallback(
        (e: KeyboardEvent) => {
            if (e.key === 'Escape') closePopover();
        },
        [closePopover],
    );
    useGlobalShortcuts(handleEscape);

    useEffect(() => {
        window.addEventListener('blur', closePopover);
        return () => {
            window.removeEventListener('blur', closePopover);
            clearTimers();
        };
    }, [closePopover, clearTimers]);

    useEffect(() => {
        if (detailLevel !== 'all') {
            pointerInPopoverRef.current = false;
            scheduleClose(0);
            return;
        }
        const candidate = resolveOverflowingMethod(viewportRef.current, classes, hoveredTarget);
        if (!candidate) {
            if (!pointerInPopoverRef.current) scheduleClose();
            return;
        }

        clearTimers();
        openTimerRef.current = setTimeout(() => {
            openTimerRef.current = null;
            if (pointerInPopoverRef.current) return;
            const liveRow = findMethodRowElement(
                viewportRef.current,
                candidate.nodeId,
                candidate.memberId,
            );
            if (!liveRow || !isRowSignatureOverflowing(liveRow)) {
                setPopover(null);
                return;
            }
            setPopover({
                nodeId: candidate.nodeId,
                method: candidate.method,
                anchorRect: toViewportRect(liveRow.getBoundingClientRect()),
            });
        }, OPEN_DELAY_MS);
    }, [
        detailLevel,
        hoveredTarget,
        classes,
        viewportRef,
        openTimerRef,
        pointerInPopoverRef,
        clearTimers,
        scheduleClose,
    ]);

    return {
        popover: detailLevel === 'all' ? popover : null,
        closePopover,
        handlePopoverMouseEnter,
        handlePopoverMouseLeave,
    };
}
