import type {
    ClassNode,
    DetailLevel,
    Edge,
    Group,
    Layer,
    PageNode,
    Point,
} from '../model/types.js';
import { setSafeProp } from './schema.js';
import {
    NODE_VERTICAL_SPACING,
    type NodeDimensions,
    type SubgraphLayoutResult,
    computeLayerSpacing,
    resolveNodeDimensions,
} from './sizing.js';

const UNLAYERED_COL_ID = '__unlayered__';
const LAYERED_START_X = 64;
const LAYERED_START_Y = 96;
const LAYERED_GROUP_ROW_GAP = 132;

function bucketNodesByLayer(
    allNodes: Array<ClassNode | PageNode>,
    layers: Layer[],
): { colBucketOrder: string[]; colNodes: Map<string, Array<ClassNode | PageNode>> } {
    const layerIdSet = new Set(layers.map((l) => l.id));
    const colBucketOrder: string[] = [];
    const colNodes = new Map<string, Array<ClassNode | PageNode>>();
    for (const layer of layers) {
        colNodes.set(layer.id, []);
    }

    const unlayered: Array<ClassNode | PageNode> = [];
    for (const node of allNodes) {
        if (node.layer && layerIdSet.has(node.layer)) {
            colNodes.get(node.layer)!.push(node);
        } else {
            unlayered.push(node);
        }
    }

    for (const layer of layers) {
        if ((colNodes.get(layer.id)?.length ?? 0) > 0) {
            colBucketOrder.push(layer.id);
        }
    }
    if (unlayered.length > 0) {
        colNodes.set(UNLAYERED_COL_ID, unlayered);
        colBucketOrder.push(UNLAYERED_COL_ID);
    }

    return { colBucketOrder, colNodes };
}

function assignGroupRows(
    allNodes: Array<ClassNode | PageNode>,
    groups: Group[],
    dimsById: Map<string, NodeDimensions>,
): { nodeGroupRow: Map<string, number>; rowCount: number; hasGroupRows: boolean } {
    const nodeGroupRow = new Map<string, number>();
    const activeGroupRows: number[] = [];
    let nextRowIdx = 0;

    for (const group of groups) {
        let hasMember = false;
        for (const memberId of group.members) {
            if (dimsById.has(memberId) && !nodeGroupRow.has(memberId)) {
                nodeGroupRow.set(memberId, nextRowIdx);
                hasMember = true;
            }
        }
        if (hasMember) {
            activeGroupRows.push(nextRowIdx);
            nextRowIdx += 1;
        }
    }

    const ungroupedRowIdx = nextRowIdx;
    let hasUngrouped = false;
    for (const node of allNodes) {
        if (!nodeGroupRow.has(node.id)) {
            nodeGroupRow.set(node.id, ungroupedRowIdx);
            hasUngrouped = true;
        }
    }

    return {
        nodeGroupRow,
        rowCount: hasUngrouped ? ungroupedRowIdx + 1 : activeGroupRows.length,
        hasGroupRows: activeGroupRows.length > 0,
    };
}

function buildUndirectedAdjacency(
    edges: Edge[],
    dimsById: Map<string, NodeDimensions>,
): Map<string, Set<string>> {
    const neighborsById = new Map<string, Set<string>>();
    for (const edge of edges) {
        if (!dimsById.has(edge.from.nodeId) || !dimsById.has(edge.to.nodeId)) continue;
        if (edge.from.nodeId === edge.to.nodeId) continue;

        let fromSet = neighborsById.get(edge.from.nodeId);
        if (!fromSet) {
            fromSet = new Set();
            neighborsById.set(edge.from.nodeId, fromSet);
        }
        fromSet.add(edge.to.nodeId);

        let toSet = neighborsById.get(edge.to.nodeId);
        if (!toSet) {
            toSet = new Set();
            neighborsById.set(edge.to.nodeId, toSet);
        }
        toSet.add(edge.from.nodeId);
    }
    return neighborsById;
}

function orderCellsByBarycenter(
    cells: Array<Array<Array<ClassNode | PageNode>>>,
    colBucketOrder: string[],
    colIndexByNode: Map<string, number>,
    neighborsById: Map<string, Set<string>>,
    allNodes: Array<ClassNode | PageNode>,
): void {
    const orderIndex = new Map<string, number>();
    const declIndex = new Map<string, number>();
    allNodes.forEach((n, idx) => declIndex.set(n.id, idx));

    const leftNeighborAvg = (nodeId: string, colIdx: number): number => {
        const nbrs = neighborsById.get(nodeId);
        if (!nbrs || nbrs.size === 0) return Number.POSITIVE_INFINITY;
        let sum = 0;
        let count = 0;
        for (const nbrId of nbrs) {
            const nbrCol = colIndexByNode.get(nbrId);
            if (nbrCol !== undefined && nbrCol < colIdx && orderIndex.has(nbrId)) {
                sum += orderIndex.get(nbrId)!;
                count += 1;
            }
        }
        return count > 0 ? sum / count : Number.POSITIVE_INFINITY;
    };

    for (let r = 0; r < cells.length; r += 1) {
        for (let c = 0; c < colBucketOrder.length; c += 1) {
            const cell = cells[r][c];
            if (cell.length > 1 && c > 0) {
                cell.sort((a, b) => {
                    const aScore = leftNeighborAvg(a.id, c);
                    const bScore = leftNeighborAvg(b.id, c);
                    if (aScore !== bScore) return aScore - bScore;
                    return (declIndex.get(a.id) ?? 0) - (declIndex.get(b.id) ?? 0);
                });
            }
            cell.forEach((node, idx) => orderIndex.set(node.id, idx));
        }
    }
}

function computeColumnOffsets(
    colBucketOrder: string[],
    colNodes: Map<string, Array<ClassNode | PageNode>>,
    dimsById: Map<string, NodeDimensions>,
    columnGap: number,
): number[] {
    const colWidths = colBucketOrder.map((colId) => {
        let maxW = 240;
        for (const node of colNodes.get(colId) ?? []) {
            maxW = Math.max(maxW, dimsById.get(node.id)!.width);
        }
        return maxW;
    });

    const colStartX: number[] = [];
    let cursorX = LAYERED_START_X;
    for (let c = 0; c < colBucketOrder.length; c += 1) {
        colStartX.push(cursorX);
        cursorX += colWidths[c] + columnGap;
    }
    return colStartX;
}

function placeLayeredGrid(
    cells: Array<Array<Array<ClassNode | PageNode>>>,
    colBucketOrder: string[],
    colStartX: number[],
    dimsById: Map<string, NodeDimensions>,
    hasGroupRows: boolean,
): SubgraphLayoutResult {
    const cellHeights: number[][] = cells.map((row) =>
        row.map((cell) => {
            if (cell.length === 0) return 0;
            let total = 0;
            for (const node of cell) {
                total += dimsById.get(node.id)!.height;
            }
            return total + (cell.length - 1) * NODE_VERTICAL_SPACING;
        }),
    );
    const rowHeights = cellHeights.map((heights) => Math.max(0, ...heights));
    const rowGap = hasGroupRows ? LAYERED_GROUP_ROW_GAP : NODE_VERTICAL_SPACING;
    const rowStartY: number[] = [];
    let cursorY = LAYERED_START_Y;
    for (let r = 0; r < cells.length; r += 1) {
        rowStartY.push(cursorY);
        if (rowHeights[r] > 0) {
            cursorY += rowHeights[r] + rowGap;
        }
    }

    const positions: Record<string, Point> = {};
    let minX = Infinity;
    let minY = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;

    for (let r = 0; r < cells.length; r += 1) {
        for (let c = 0; c < colBucketOrder.length; c += 1) {
            const cell = cells[r][c];
            if (cell.length === 0) continue;
            let y = rowStartY[r] + Math.round((rowHeights[r] - cellHeights[r][c]) / 2);
            const x = colStartX[c];
            for (const node of cell) {
                const dim = dimsById.get(node.id)!;
                setSafeProp(positions, node.id, { x, y });
                minX = Math.min(minX, x);
                minY = Math.min(minY, y);
                maxRight = Math.max(maxRight, x + dim.width);
                maxBottom = Math.max(maxBottom, y + dim.height);
                y += dim.height + NODE_VERTICAL_SPACING;
            }
        }
    }

    return {
        positions,
        bounds: Number.isFinite(minX) ? { minX, minY, maxRight, maxBottom } : null,
    };
}

/** Arrange nodes into ordered layer columns and group rows with barycenter ordering. */
export function computeLayeredSubgraph(
    allNodes: Array<ClassNode | PageNode>,
    layers: Layer[],
    groups: Group[],
    edges: Edge[],
    detailLevel: DetailLevel,
    measuredSizes?: Record<string, NodeDimensions>,
): SubgraphLayoutResult {
    if (allNodes.length === 0) {
        return { positions: {}, bounds: null };
    }

    const dimsById = new Map<string, NodeDimensions>();
    for (const node of allNodes) {
        dimsById.set(node.id, resolveNodeDimensions(node, detailLevel, measuredSizes));
    }

    const { colBucketOrder, colNodes } = bucketNodesByLayer(allNodes, layers);
    const { nodeGroupRow, rowCount, hasGroupRows } = assignGroupRows(allNodes, groups, dimsById);
    const neighborsById = buildUndirectedAdjacency(edges, dimsById);

    const colIndexByNode = new Map<string, number>();
    colBucketOrder.forEach((colId, cIdx) => {
        for (const node of colNodes.get(colId) ?? []) {
            colIndexByNode.set(node.id, cIdx);
        }
    });

    const cells: Array<Array<Array<ClassNode | PageNode>>> = Array.from(
        { length: Math.max(1, rowCount) },
        () => Array.from({ length: colBucketOrder.length }, () => []),
    );
    colBucketOrder.forEach((colId, cIdx) => {
        for (const node of colNodes.get(colId) ?? []) {
            cells[nodeGroupRow.get(node.id) ?? 0][cIdx].push(node);
        }
    });

    orderCellsByBarycenter(cells, colBucketOrder, colIndexByNode, neighborsById, allNodes);
    const colStartX = computeColumnOffsets(
        colBucketOrder,
        colNodes,
        dimsById,
        computeLayerSpacing(edges),
    );

    return placeLayeredGrid(cells, colBucketOrder, colStartX, dimsById, hasGroupRows);
}
