import type {
    ClassNode,
    DetailLevel,
    Diagram,
    Note,
    PageNode,
    Point,
    ViewLayout,
} from '../model/index.js';
import { NOTE_DEFAULT_WIDTH, NOTE_VERTICAL_GAP, PLACEMENT_GAP } from './constants.js';
import { runElkSubgraph } from './elkLayout.js';
import { computeLayeredSubgraph } from './layeredLayout.js';
import { setSafeProp } from './schema.js';
import { estimateNodeSize, estimateNoteSize } from './sizing.js';
import type { NodeDimensions } from './types.js';

function computeNextColumnOrigin(
    existingPositions: Record<string, Point>,
    nodeById: Map<string, ClassNode | PageNode>,
    noteById: Map<string, Note>,
    detailLevel: DetailLevel,
): Point {
    const existingEntries = Object.entries(existingPositions);
    if (existingEntries.length === 0) {
        return { x: PLACEMENT_GAP, y: PLACEMENT_GAP };
    }

    let maxRight = -Infinity;
    let minTop = Infinity;
    for (const [id, pt] of existingEntries) {
        const node = nodeById.get(id);
        let width = 320;
        if (node) {
            width = estimateNodeSize(node, detailLevel).width;
        } else {
            const note = noteById.get(id);
            const ptWithWidth = pt as Point & { width?: number };
            if (note) {
                width = estimateNoteSize(note, ptWithWidth.width ?? NOTE_DEFAULT_WIDTH).width;
            } else if (
                typeof ptWithWidth.width === 'number' &&
                Number.isFinite(ptWithWidth.width)
            ) {
                width = ptWithWidth.width;
            }
        }
        maxRight = Math.max(maxRight, pt.x + width);
        minTop = Math.min(minTop, pt.y);
    }

    return { x: maxRight + PLACEMENT_GAP, y: minTop };
}

/** Compute an initial non-overlapping layout for all diagram nodes and notes. */
export async function computeInitialLayout(
    diagram: Diagram,
    detailLevel: DetailLevel = 'all',
    measuredSizes?: Record<string, NodeDimensions>,
): Promise<Pick<ViewLayout, 'nodes' | 'notes'>> {
    const allNodes: Array<ClassNode | PageNode> = [...diagram.classes, ...diagram.pages];
    const declaredLayers = diagram.layers ?? [];
    const declaredLayerIds = new Set(declaredLayers.map((l) => l.id));
    const hasLayeredNodes =
        declaredLayers.length > 0 &&
        allNodes.some((node) => node.layer !== undefined && declaredLayerIds.has(node.layer));

    const { positions, bounds } = hasLayeredNodes
        ? computeLayeredSubgraph(
              allNodes,
              declaredLayers,
              diagram.groups,
              diagram.edges,
              detailLevel,
              measuredSizes,
          )
        : await runElkSubgraph(allNodes, diagram.groups, diagram.edges, detailLevel, measuredSizes);

    const nodes: Record<string, Point> = {};
    for (const [id, pt] of Object.entries(positions)) {
        setSafeProp(nodes, id, { x: Math.round(pt.x), y: Math.round(pt.y) });
    }

    const notes: Record<string, Point & { width?: number }> = {};
    const noteX = bounds ? Math.ceil(bounds.maxRight + PLACEMENT_GAP) : PLACEMENT_GAP;
    let cursorY = bounds ? Math.round(bounds.minY) : PLACEMENT_GAP;

    for (const note of diagram.notes) {
        setSafeProp(notes, note.id, {
            x: noteX,
            y: cursorY,
            width: NOTE_DEFAULT_WIDTH,
        });
        cursorY += estimateNoteSize(note, NOTE_DEFAULT_WIDTH).height + NOTE_VERTICAL_GAP;
    }

    return { nodes, notes };
}

/** Place newly added diagram nodes cleanly to the right of existing positioned items. */
export async function placeNewNodes(
    diagram: Diagram,
    existingPositions: Record<string, Point>,
    missingIds: string[],
    detailLevel: DetailLevel = 'all',
): Promise<Record<string, Point>> {
    if (missingIds.length === 0) {
        return {};
    }

    const nodeById = new Map<string, ClassNode | PageNode>();
    for (const cls of diagram.classes) nodeById.set(cls.id, cls);
    for (const page of diagram.pages) nodeById.set(page.id, page);

    const noteById = new Map<string, Note>();
    for (const note of diagram.notes) noteById.set(note.id, note);

    const seenMissing = new Set<string>();
    const missingNodes: Array<ClassNode | PageNode> = [];
    for (const id of missingIds) {
        if (seenMissing.has(id)) continue;
        const node = nodeById.get(id);
        if (!node) continue;
        seenMissing.add(id);
        missingNodes.push(node);
    }

    if (missingNodes.length === 0) {
        return {};
    }

    const { positions: rawPositions } = await runElkSubgraph(
        missingNodes,
        diagram.groups,
        diagram.edges,
        detailLevel,
    );

    let rawMinX = Infinity;
    let rawMinY = Infinity;
    for (const pt of Object.values(rawPositions)) {
        rawMinX = Math.min(rawMinX, pt.x);
        rawMinY = Math.min(rawMinY, pt.y);
    }
    if (!Number.isFinite(rawMinX)) {
        return {};
    }

    const origin = computeNextColumnOrigin(existingPositions, nodeById, noteById, detailLevel);
    const dx = origin.x - rawMinX;
    const dy = origin.y - rawMinY;

    const placed: Record<string, Point> = {};
    for (const [id, pt] of Object.entries(rawPositions)) {
        setSafeProp(placed, id, {
            x: Math.ceil(pt.x + dx),
            y: Math.round(pt.y + dy),
        });
    }
    return placed;
}
