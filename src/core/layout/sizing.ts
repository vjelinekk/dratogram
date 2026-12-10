import type { ClassNode, DetailLevel, Edge, Note, PageNode, Point } from '../model/types.js';

export const NOTE_DEFAULT_WIDTH = 250;
export const NODE_VERTICAL_SPACING = 84;
const BASE_LAYER_SPACING = 180;
const MAX_LAYER_SPACING = 260;

export interface NodeDimensions {
    width: number;
    height: number;
}

export interface SubgraphLayoutResult {
    positions: Record<string, Point>;
    bounds: { minX: number; minY: number; maxRight: number; maxBottom: number } | null;
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function isPageNode(node: ClassNode | PageNode): node is PageNode {
    return 'source' in node;
}

function countWrappedLines(text: string, charsPerLine: number): number {
    let total = 0;
    for (const line of text.split('\n')) {
        total += Math.max(1, Math.ceil(line.length / charsPerLine));
    }
    return total;
}

/** Estimate rendered width and height of a standalone `Note` card. */
export function estimateNoteSize(
    note: Note,
    width = NOTE_DEFAULT_WIDTH,
): { width: number; height: number } {
    const charsPerLine = Math.max(18, Math.floor((width - 28) / 7.2));
    const wrappedLines = countWrappedLines(note.content, charsPerLine);
    const titleHeight = note.title ? 34 : 12;
    const height = Math.max(80, titleHeight + wrappedLines * 20 + 24);
    return { width, height };
}

function estimatePageNodeSize(node: PageNode, detailLevel: DetailLevel): NodeDimensions {
    const scale = detailLevel === 'methods' ? 1.4 : detailLevel === 'classes' ? 0.72 : 1;
    const width = Math.round(280 * scale);
    const header = 38;
    const routeBar = 28;
    let previewHeight: number;
    switch (node.viewport) {
        case 'tablet':
            previewHeight = Math.round(width * (1112 / 834));
            break;
        case 'mobile':
            previewHeight = Math.round(width * (844 / 390));
            break;
        case 'desktop':
        default:
            previewHeight = Math.round(width * (800 / 1280));
            break;
    }
    const charsPerLine = Math.max(24, Math.floor((width - 24) / 6.8));
    const noteLines = node.note ? countWrappedLines(node.note, charsPerLine) : 0;
    const noteHeight = noteLines > 0 ? 18 + noteLines * 17 : 0;
    return {
        width,
        height: header + routeBar + previewHeight + noteHeight,
    };
}

function estimateClassNodeSize(node: ClassNode, detailLevel: DetailLevel): NodeDimensions {
    const header = 42;
    const titleChars = node.title.length + (node.kind ? node.kind.length + 5 : 0);

    if (detailLevel === 'classes') {
        return {
            width: clamp(Math.round(titleChars * 8.8 + 72), 220, 440),
            height: 46,
        };
    }

    if (detailLevel === 'methods') {
        const longestMethod = node.methods.reduce((max, method) => {
            const len =
                (method.visibility ? 3 : 0) +
                method.name.length +
                2 +
                (method.tag ? method.tag.length + 4 : 0) +
                (method.note ? 4 : 0);
            return Math.max(max, len);
        }, titleChars);
        return {
            width: clamp(Math.round(longestMethod * 8.0 + 72), 240, 460),
            height: header + (node.methods.length > 0 ? node.methods.length * 28 + 14 : 10),
        };
    }

    const fileLine = node.file ?? node.namespace ?? '';
    let longestLine = Math.max(titleChars, fileLine.length);

    for (const prop of node.props) {
        const len =
            (prop.visibility ? 3 : 0) + prop.name.length + (prop.type ? prop.type.length + 2 : 0);
        longestLine = Math.max(longestLine, len);
    }
    for (const method of node.methods) {
        const len =
            (method.visibility ? 3 : 0) +
            method.name.length +
            2 +
            method.params.length +
            (method.returnType ? method.returnType.length + 2 : 0) +
            (method.tag ? method.tag.length + 5 : 0) +
            (method.note ? 4 : 0);
        longestLine = Math.max(longestLine, len);
    }

    // Matches `.dg-class-card` CSS (`min-width: 240px; max-width: 520px`).
    const width = clamp(Math.round(longestLine * 7.8 + 80), 250, 520);
    const propsHeight = node.props.length > 0 ? 28 + node.props.length * 24 + 12 : 0;
    const methodsHeight = node.methods.length > 0 ? node.methods.length * 30 + 14 : 0;
    const noteCharsPerLine = Math.max(24, Math.floor((width - 24) / 6.8));
    const noteLines = node.note ? countWrappedLines(node.note, noteCharsPerLine) : 0;
    const noteHeight = noteLines > 0 ? 20 + noteLines * 17 : 0;
    const emptyBodyPad =
        !fileLine && node.props.length === 0 && node.methods.length === 0 && !node.note ? 16 : 0;

    return {
        width,
        height:
            header + (fileLine ? 28 : 0) + propsHeight + methodsHeight + noteHeight + emptyBodyPad,
    };
}

/** Estimate rendered dimensions of a `ClassNode` or `PageNode` at a given detail level. */
export function estimateNodeSize(
    node: ClassNode | PageNode,
    detailLevel: DetailLevel,
): NodeDimensions {
    return isPageNode(node)
        ? estimatePageNodeSize(node, detailLevel)
        : estimateClassNodeSize(node, detailLevel);
}

/** Prefer DOM-measured node dimensions when valid, falling back to estimated size. */
export function resolveNodeDimensions(
    node: ClassNode | PageNode,
    detailLevel: DetailLevel,
    measuredSizes?: Record<string, NodeDimensions>,
): NodeDimensions {
    const measured =
        measuredSizes && Object.hasOwn(measuredSizes, node.id) ? measuredSizes[node.id] : undefined;
    if (
        measured &&
        Number.isFinite(measured.width) &&
        measured.width > 0 &&
        Number.isFinite(measured.height) &&
        measured.height > 0
    ) {
        return { width: Math.ceil(measured.width), height: Math.ceil(measured.height) };
    }
    return estimateNodeSize(node, detailLevel);
}

/** Compute horizontal spacing between layout columns based on the longest edge label. */
export function computeLayerSpacing(edges: Edge[]): number {
    let maxLabelLen = 0;
    for (const edge of edges) {
        if (edge.label) {
            maxLabelLen = Math.max(maxLabelLen, edge.label.length);
        }
    }
    if (maxLabelLen === 0) {
        return BASE_LAYER_SPACING;
    }
    return clamp(Math.round(maxLabelLen * 7.2 + 90), BASE_LAYER_SPACING, MAX_LAYER_SPACING);
}
