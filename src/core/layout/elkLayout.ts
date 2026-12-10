import ElkExport, {
    type ELK as ElkInstance,
    type ELKConstructorArguments,
    type ElkExtendedEdge,
    type ElkNode,
} from 'elkjs/lib/elk.bundled.js';
import type { ClassNode, DetailLevel, Edge, Group, PageNode, Point } from '../model/index.js';
import { NODE_VERTICAL_SPACING } from './constants.js';
import { setSafeProp } from './schema.js';
import { computeLayerSpacing, resolveNodeDimensions } from './sizing.js';
import type { NodeDimensions, SubgraphLayoutResult } from './types.js';

type ElkConstructor = new (args?: ELKConstructorArguments) => ElkInstance;

function createElk(): ElkInstance {
    const Ctor =
        typeof ElkExport === 'function'
            ? (ElkExport as unknown as ElkConstructor)
            : (ElkExport as unknown as { default: ElkConstructor }).default;
    return new Ctor();
}

function buildElkChildren(
    nodesToLayout: Array<ClassNode | PageNode>,
    groups: Group[],
    nodeById: Map<string, ClassNode | PageNode>,
    nodeIdToElkId: Map<string, string>,
    layerSpacing: number,
    detailLevel: DetailLevel,
    measuredSizes?: Record<string, NodeDimensions>,
): ElkNode[] {
    const rootChildren: ElkNode[] = [];
    const groupedNodeIds = new Set<string>();

    groups.forEach((group, groupIdx) => {
        const memberIds: string[] = [];
        for (const memberId of group.members) {
            if (nodeById.has(memberId) && !groupedNodeIds.has(memberId)) {
                groupedNodeIds.add(memberId);
                memberIds.push(memberId);
            }
        }
        if (memberIds.length === 0) {
            return;
        }

        rootChildren.push({
            id: `g_${groupIdx}`,
            layoutOptions: {
                'elk.padding': '[top=60,left=36,bottom=36,right=36]',
                'elk.algorithm': 'layered',
                'elk.direction': 'RIGHT',
                'elk.spacing.nodeNode': String(NODE_VERTICAL_SPACING),
                'elk.spacing.edgeNode': '48',
                'elk.spacing.edgeEdge': '28',
                'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
                'elk.layered.spacing.edgeNodeBetweenLayers': '56',
                'elk.layered.spacing.edgeEdgeBetweenLayers': '32',
            },
            children: memberIds.map((memberId) => {
                const size = resolveNodeDimensions(
                    nodeById.get(memberId)!,
                    detailLevel,
                    measuredSizes,
                );
                return {
                    id: nodeIdToElkId.get(memberId)!,
                    width: size.width,
                    height: size.height,
                };
            }),
        });
    });

    for (const node of nodesToLayout) {
        if (groupedNodeIds.has(node.id)) {
            continue;
        }
        const size = resolveNodeDimensions(node, detailLevel, measuredSizes);
        rootChildren.push({
            id: nodeIdToElkId.get(node.id)!,
            width: size.width,
            height: size.height,
        });
    }

    return rootChildren;
}

function buildElkEdges(edges: Edge[], nodeIdToElkId: Map<string, string>): ElkExtendedEdge[] {
    const elkEdges: ElkExtendedEdge[] = [];
    edges.forEach((edge, idx) => {
        const sourceElkId = nodeIdToElkId.get(edge.from.nodeId);
        const targetElkId = nodeIdToElkId.get(edge.to.nodeId);
        if (!sourceElkId || !targetElkId) {
            return;
        }
        elkEdges.push({
            id: `e_${idx}`,
            sources: [sourceElkId],
            targets: [targetElkId],
        });
    });
    return elkEdges;
}

function collectElkPositions(
    children: ElkNode[] | undefined,
    elkIdToNodeId: Map<string, string>,
): SubgraphLayoutResult {
    const positions: Record<string, Point> = {};
    let minX = Infinity;
    let minY = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;

    function visit(nodes: ElkNode[] | undefined, offsetX: number, offsetY: number): void {
        if (!nodes) return;
        for (const child of nodes) {
            const absX = offsetX + (child.x ?? 0);
            const absY = offsetY + (child.y ?? 0);
            const width = child.width ?? 0;
            const height = child.height ?? 0;

            minX = Math.min(minX, absX);
            minY = Math.min(minY, absY);
            maxRight = Math.max(maxRight, absX + width);
            maxBottom = Math.max(maxBottom, absY + height);

            const originalId = elkIdToNodeId.get(child.id);
            if (originalId !== undefined) {
                setSafeProp(positions, originalId, { x: absX, y: absY });
            }
            if (child.children && child.children.length > 0) {
                visit(child.children, absX, absY);
            }
        }
    }

    visit(children, 0, 0);

    return {
        positions,
        bounds: Number.isFinite(minX) ? { minX, minY, maxRight, maxBottom } : null,
    };
}

/** Run ELK layered layout across a subgraph of nodes, groups, and edges. */
export async function runElkSubgraph(
    nodesToLayout: Array<ClassNode | PageNode>,
    groups: Group[],
    edges: Edge[],
    detailLevel: DetailLevel,
    measuredSizes?: Record<string, NodeDimensions>,
): Promise<SubgraphLayoutResult> {
    if (nodesToLayout.length === 0) {
        return { positions: {}, bounds: null };
    }

    const layerSpacing = computeLayerSpacing(edges);
    const nodeById = new Map<string, ClassNode | PageNode>();
    const nodeIdToElkId = new Map<string, string>();
    const elkIdToNodeId = new Map<string, string>();

    nodesToLayout.forEach((node, index) => {
        const elkId = `n_${index}`;
        nodeById.set(node.id, node);
        nodeIdToElkId.set(node.id, elkId);
        elkIdToNodeId.set(elkId, node.id);
    });

    const rootChildren = buildElkChildren(
        nodesToLayout,
        groups,
        nodeById,
        nodeIdToElkId,
        layerSpacing,
        detailLevel,
        measuredSizes,
    );
    const elkEdges = buildElkEdges(edges, nodeIdToElkId);

    const elk = createElk();
    const laidOut = await elk.layout({
        id: '__elk_root__',
        layoutOptions: {
            'elk.algorithm': 'layered',
            'elk.direction': 'RIGHT',
            'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
            'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
            'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
            'elk.spacing.nodeNode': String(NODE_VERTICAL_SPACING),
            'elk.spacing.edgeNode': '48',
            'elk.spacing.edgeEdge': '28',
            'elk.spacing.componentComponent': '100',
            'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
            'elk.layered.spacing.edgeNodeBetweenLayers': '56',
            'elk.layered.spacing.edgeEdgeBetweenLayers': '32',
        },
        children: rootChildren,
        edges: elkEdges,
    });

    return collectElkPositions(laidOut.children, elkIdToNodeId);
}
