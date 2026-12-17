import type { HoveredTarget } from '../state/hoverTarget.js';

export interface ViewportRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
}

export interface BoxSize {
    width: number;
    height: number;
}

export interface PopoverPosition {
    left: number;
    top: number;
    placement: 'below' | 'above';
}

/**
 * Split a method parameter list on top-level commas while keeping nested
 * `()`, `[]`, `{}`, `<>` expressions and quoted string literals intact.
 */
export function splitMethodParams(params: string): string[] {
    const trimmed = params.trim();
    if (trimmed.length === 0) return [];

    const parts: string[] = [];
    let start = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    let braceDepth = 0;
    let angleDepth = 0;
    let quote: '"' | "'" | null = null;
    let escaped = false;

    for (let i = 0; i < trimmed.length; i += 1) {
        const ch = trimmed[i];
        if (quote !== null) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === quote) quote = null;
            continue;
        }

        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }

        if (ch === '(') parenDepth += 1;
        else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
        else if (ch === '[') bracketDepth += 1;
        else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
        else if (ch === '{') braceDepth += 1;
        else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
        else if (ch === '<') angleDepth += 1;
        else if (ch === '>' && trimmed[i - 1] !== '=') angleDepth = Math.max(0, angleDepth - 1);
        else if (
            ch === ',' &&
            parenDepth === 0 &&
            bracketDepth === 0 &&
            braceDepth === 0 &&
            angleDepth === 0
        ) {
            const segment = trimmed.slice(start, i).trim();
            if (segment.length > 0) parts.push(segment);
            start = i + 1;
        }
    }

    const tail = trimmed.slice(start).trim();
    if (tail.length > 0) parts.push(tail);
    return parts;
}

/**
 * Position a fixed overlay popover near an anchor rect, flipping above when
 * near the bottom edge and clamping inside the viewport bounds.
 */
export function computePopoverPosition(
    anchorRect: ViewportRect,
    popoverSize: BoxSize,
    viewportSize: BoxSize,
    margin = 12,
    gap = 6,
): PopoverPosition {
    const maxLeft = Math.max(margin, viewportSize.width - popoverSize.width - margin);
    const left = Math.min(Math.max(anchorRect.left, margin), maxLeft);

    const belowTop = anchorRect.bottom + gap;
    const aboveTop = anchorRect.top - popoverSize.height - gap;
    const fitsBelow = belowTop + popoverSize.height + margin <= viewportSize.height;
    const preferAbove = !fitsBelow && anchorRect.top > viewportSize.height - anchorRect.bottom;

    const rawTop = preferAbove ? aboveTop : belowTop;
    const maxTop = Math.max(margin, viewportSize.height - popoverSize.height - margin);
    const top = Math.min(Math.max(rawTop, margin), maxTop);

    return {
        left: Math.round(left),
        top: Math.round(top),
        placement: preferAbove ? 'above' : 'below',
    };
}

/** Return true if an active signature popover should remain open when a close timer fires. */
export function shouldKeepMethodPopoverOpen(
    active: { nodeId: string; methodId: string } | null,
    pointerInPopover: boolean,
    hoveredTarget: HoveredTarget | null,
): boolean {
    if (!active) return false;
    if (pointerInPopover) return true;
    return (
        hoveredTarget?.kind === 'node' &&
        hoveredTarget.nodeId === active.nodeId &&
        hoveredTarget.memberId === active.methodId
    );
}
