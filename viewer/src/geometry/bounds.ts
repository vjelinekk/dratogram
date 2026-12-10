import type {
    ClassNode,
    Diagram,
    Group,
    Layer,
    Note,
    PageNode,
    Point,
    ViewLayout,
} from '../../../src/core/model/types.js';
import type { Rect } from './edgeRouter.js';

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 3.0;
export const GROUP_PAD = { top: 44, left: 22, right: 22, bottom: 22 };
export const NOTE_DEFAULT_WIDTH = 250;
export const NOTE_MIN_WIDTH = 160;
export const NOTE_MAX_WIDTH = 600;
const BAND_PAD_X = 28;
const BAND_PAD_TOP = 64;
const BAND_PAD_BOTTOM = 36;

export interface Size {
    width: number;
    height: number;
}

export type NotePosition = Point & { width: number };

export interface RenderedGroupInfo {
    group: Group;
    bounds: Rect;
    collapsed: boolean;
    visibleMembers: string[];
    allMembers: string[];
}

export interface GroupLayoutComputation {
    renderedGroups: RenderedGroupInfo[];
    collapsedGroupByNode: Map<string, string>;
    groupRects: Record<string, Rect>;
    groupMembersById: Map<string, Set<string>>;
}

export interface ComputedLayerBand {
    layer: Layer;
    x: number;
    y: number;
    width: number;
    height: number;
    count: number;
}

/** Clamp a numeric value to the inclusive [min, max] range. */
export function clamp(val: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, val));
}

/** Estimate fallback dimensions before ResizeObserver reports measured card size. */
export function estimateFallbackNodeSize(page?: PageNode): Size {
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

/** Resolve world positions for all diagram classes and pages with fallback grid defaults. */
export function computeNodePositions(
    classes: ClassNode[],
    pages: PageNode[],
    viewNodes: Record<string, Point>,
): Record<string, Point> {
    const positions: Record<string, Point> = {};
    const allNodes = [...classes, ...pages];
    allNodes.forEach((node, idx) => {
        positions[node.id] = viewNodes[node.id] ?? { x: 80 + idx * 320, y: 80 };
    });
    return positions;
}

/** Resolve world positions and widths for all sticky notes. */
export function computeNotePositions(
    notes: Note[],
    viewNotes: Record<string, Point & { width?: number }>,
): Record<string, NotePosition> {
    const positions: Record<string, NotePosition> = {};
    notes.forEach((note, idx) => {
        const stored = viewNotes[note.id];
        positions[note.id] = {
            x: stored?.x ?? 80,
            y: stored?.y ?? 80 + idx * 140,
            width: stored?.width ?? NOTE_DEFAULT_WIDTH,
        };
    });
    return positions;
}

/** Compute world-space rectangles for all diagram nodes. */
export function computeNodeRects(
    classes: ClassNode[],
    pages: PageNode[],
    nodePositions: Record<string, Point>,
    nodeSizes: Record<string, Size>,
): Record<string, Rect> {
    const rects: Record<string, Rect> = {};
    for (const cls of classes) {
        const pos = nodePositions[cls.id] ?? { x: 0, y: 0 };
        const size = nodeSizes[cls.id] ?? estimateFallbackNodeSize();
        rects[cls.id] = { x: pos.x, y: pos.y, width: size.width, height: size.height };
    }
    for (const page of pages) {
        const pos = nodePositions[page.id] ?? { x: 0, y: 0 };
        const size = nodeSizes[page.id] ?? estimateFallbackNodeSize(page);
        rects[page.id] = { x: pos.x, y: pos.y, width: size.width, height: size.height };
    }
    return rects;
}

function computeMemberExtent(
    visibleMembers: string[],
    nodeRects: Record<string, Rect>,
    applyLayerPad: boolean,
): { minX: number; minY: number; maxRight: number; maxBottom: number } | null {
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

    if (applyLayerPad && Number.isFinite(minY)) {
        minX -= BAND_PAD_X;
        minY -= BAND_PAD_TOP;
        maxRight += BAND_PAD_X;
        maxBottom += BAND_PAD_BOTTOM;
    }

    return Number.isFinite(minX) ? { minX, minY, maxRight, maxBottom } : null;
}

/** Compute expanded/collapsed group bounds and collapsed node-to-group membership. */
export function computeGroupBoundsAndMembership(params: {
    classes: ClassNode[];
    pages: PageNode[];
    groups: Group[];
    layers?: Layer[];
    showLayers: boolean;
    hiddenNodes: Set<string>;
    viewGroups: Record<string, { collapsed: boolean }>;
    nodeRects: Record<string, Rect>;
    collapsedGroupSizes: Record<string, Size>;
}): GroupLayoutComputation {
    const {
        classes,
        pages,
        groups,
        layers,
        showLayers,
        hiddenNodes,
        viewGroups,
        nodeRects,
        collapsedGroupSizes,
    } = params;

    const ownedNodes = new Set<string>();
    const collapsedMap = new Map<string, string>();
    const rects: Record<string, Rect> = {};
    const membersById = new Map<string, Set<string>>();
    const existingNodeIds = new Set<string>([
        ...classes.map((c) => c.id),
        ...pages.map((p) => p.id),
    ]);
    const applyLayerPad = showLayers && (layers?.length ?? 0) > 0;
    const list: RenderedGroupInfo[] = [];

    for (const group of groups) {
        const allMembers: string[] = [];
        for (const memberId of group.members) {
            if (existingNodeIds.has(memberId) && !ownedNodes.has(memberId)) {
                ownedNodes.add(memberId);
                allMembers.push(memberId);
            }
        }

        const visibleMembers = allMembers.filter((id) => !hiddenNodes.has(id));
        membersById.set(group.id, new Set(allMembers));
        if (visibleMembers.length === 0) continue;

        const extent = computeMemberExtent(visibleMembers, nodeRects, applyLayerPad);
        if (!extent) continue;

        const collapsed = Boolean(viewGroups[group.id]?.collapsed);
        const anchorX = extent.minX - GROUP_PAD.left;
        const anchorY = extent.minY - GROUP_PAD.top;
        let bounds: Rect;

        if (collapsed) {
            const cSize = collapsedGroupSizes[group.id] ?? { width: 240, height: 50 };
            bounds = { x: anchorX, y: anchorY, width: cSize.width, height: cSize.height };
            for (const memberId of visibleMembers) {
                collapsedMap.set(memberId, group.id);
            }
        } else {
            bounds = {
                x: anchorX,
                y: anchorY,
                width: extent.maxRight - extent.minX + GROUP_PAD.left + GROUP_PAD.right,
                height: extent.maxBottom - extent.minY + GROUP_PAD.top + GROUP_PAD.bottom,
            };
        }

        rects[group.id] = bounds;
        list.push({ group, bounds, collapsed, visibleMembers, allMembers });
    }

    return {
        renderedGroups: list,
        collapsedGroupByNode: collapsedMap,
        groupRects: rects,
        groupMembersById: membersById,
    };
}

/** Compute uniform-height vertical column bands for architectural layers. */
export function computeLayerBandBounds(
    diagram: Diagram,
    nodeRects: Record<string, Rect>,
    hiddenNodes: Set<string>,
): ComputedLayerBand[] {
    const layers = diagram.layers ?? [];
    if (layers.length === 0) return [];

    const allNodes = [...diagram.classes, ...diagram.pages];
    const rectsByLayer = new Map<string, Rect[]>();
    let globalMinY = Infinity;
    let globalMaxBottom = -Infinity;

    for (const node of allNodes) {
        if (!node.layer || hiddenNodes.has(node.id)) continue;
        const rect = nodeRects[node.id];
        if (!rect) continue;
        let list = rectsByLayer.get(node.layer);
        if (!list) {
            list = [];
            rectsByLayer.set(node.layer, list);
        }
        list.push(rect);
        globalMinY = Math.min(globalMinY, rect.y);
        globalMaxBottom = Math.max(globalMaxBottom, rect.y + rect.height);
    }

    if (!Number.isFinite(globalMinY)) return [];

    const bandY = Math.round(globalMinY - BAND_PAD_TOP);
    const bandHeight = Math.round(globalMaxBottom - globalMinY + BAND_PAD_TOP + BAND_PAD_BOTTOM);
    const out: ComputedLayerBand[] = [];

    for (const layer of layers) {
        const rects = rectsByLayer.get(layer.id);
        if (!rects || rects.length === 0) continue;
        let minX = Infinity;
        let maxRight = -Infinity;
        for (const r of rects) {
            minX = Math.min(minX, r.x);
            maxRight = Math.max(maxRight, r.x + r.width);
        }
        out.push({
            layer,
            x: Math.round(minX - BAND_PAD_X),
            y: bandY,
            width: Math.round(maxRight - minX + BAND_PAD_X * 2),
            height: bandHeight,
            count: rects.length,
        });
    }
    return out;
}

function collectVisibleDiagramExtent(params: {
    classes: ClassNode[];
    pages: PageNode[];
    notes: Note[];
    layers?: Layer[];
    showLayers: boolean;
    hiddenNodes: Set<string>;
    collapsedGroupByNode: Map<string, string>;
    nodeRects: Record<string, Rect>;
    renderedGroups: RenderedGroupInfo[];
    notePositions: Record<string, NotePosition>;
    noteSizes: Record<string, Size>;
}): { minX: number; minY: number; maxRight: number; maxBottom: number } | null {
    let minX = Infinity;
    let minY = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;

    const includeRect = (r: Rect): void => {
        minX = Math.min(minX, r.x);
        minY = Math.min(minY, r.y);
        maxRight = Math.max(maxRight, r.x + r.width);
        maxBottom = Math.max(maxBottom, r.y + r.height);
    };

    for (const node of [...params.classes, ...params.pages]) {
        if (params.hiddenNodes.has(node.id) || params.collapsedGroupByNode.has(node.id)) continue;
        const r = params.nodeRects[node.id];
        if (r) includeRect(r);
    }
    for (const grp of params.renderedGroups) {
        includeRect(grp.bounds);
    }
    for (const note of params.notes) {
        const np = params.notePositions[note.id];
        if (!np) continue;
        const nSize = params.noteSizes[note.id] ?? { width: np.width, height: 120 };
        includeRect({ x: np.x, y: np.y, width: nSize.width, height: nSize.height });
    }

    if (params.showLayers && (params.layers?.length ?? 0) > 0 && Number.isFinite(minY)) {
        minX -= BAND_PAD_X;
        minY -= BAND_PAD_TOP;
        maxRight += BAND_PAD_X;
        maxBottom += BAND_PAD_BOTTOM;
    }

    return Number.isFinite(minX) ? { minX, minY, maxRight, maxBottom } : null;
}

/** Compute viewport pan and zoom so all visible diagram content fits within the viewport. */
export function computeFitViewport(params: {
    viewportWidth: number;
    viewportHeight: number;
    topOffsetPx: number;
    classes: ClassNode[];
    pages: PageNode[];
    notes: Note[];
    layers?: Layer[];
    showLayers: boolean;
    hiddenNodes: Set<string>;
    collapsedGroupByNode: Map<string, string>;
    nodeRects: Record<string, Rect>;
    renderedGroups: RenderedGroupInfo[];
    notePositions: Record<string, NotePosition>;
    noteSizes: Record<string, Size>;
}): ViewLayout['viewport'] {
    const extent = collectVisibleDiagramExtent(params);
    if (!extent) {
        return { x: 0, y: 0, zoom: 1 };
    }

    const availW = Math.max(100, params.viewportWidth - 80);
    const availH = Math.max(100, params.viewportHeight - 80 - params.topOffsetPx);
    const contentW = Math.max(1, extent.maxRight - extent.minX);
    const contentH = Math.max(1, extent.maxBottom - extent.minY);
    const nextZoom = clamp(Math.min(availW / contentW, availH / contentH), MIN_ZOOM, 1.35);
    const roundedZoom = Math.round(nextZoom * 1000) / 1000;
    const centerX = (extent.minX + extent.maxRight) / 2;
    const centerY = (extent.minY + extent.maxBottom) / 2;

    return {
        x: Math.round(params.viewportWidth / 2 - centerX * roundedZoom),
        y: Math.round((params.viewportHeight + params.topOffsetPx) / 2 - centerY * roundedZoom),
        zoom: roundedZoom,
    };
}
