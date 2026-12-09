import ElkExport, {
  type ELK as ElkInstance,
  type ELKConstructorArguments,
  type ElkExtendedEdge,
  type ElkNode,
} from 'elkjs/lib/elk.bundled.js';
import type {
  ClassNode,
  DetailLevel,
  Diagram,
  Edge,
  Group,
  Note,
  PageNode,
  Point,
  ViewLayout,
} from '../model/types.js';
import { setSafeProp } from './schema.js';

export const NOTE_DEFAULT_WIDTH = 250;
const PLACEMENT_GAP = 120;
const NOTE_VERTICAL_GAP = 32;
const NODE_VERTICAL_SPACING = 84;
const BASE_LAYER_SPACING = 180;
const MAX_LAYER_SPACING = 260;

export interface NodeDimensions {
  width: number;
  height: number;
}

type ElkConstructor = new (args?: ELKConstructorArguments) => ElkInstance;

function createElk(): ElkInstance {
  const Ctor =
    typeof ElkExport === 'function'
      ? (ElkExport as unknown as ElkConstructor)
      : (ElkExport as unknown as { default: ElkConstructor }).default;
  return new Ctor();
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isPageNode(node: ClassNode | PageNode): node is PageNode {
  return 'source' in node;
}

export function estimateNoteSize(
  note: Note,
  width = NOTE_DEFAULT_WIDTH,
): { width: number; height: number } {
  const charsPerLine = Math.max(18, Math.floor((width - 28) / 7.2));
  const rawLines = note.content.split('\n');
  let wrappedLines = 0;
  for (const line of rawLines) {
    wrappedLines += Math.max(1, Math.ceil(line.length / charsPerLine));
  }
  const titleHeight = note.title ? 34 : 12;
  const height = Math.max(80, titleHeight + wrappedLines * 20 + 24);
  return { width, height };
}

export function estimateNodeSize(
  node: ClassNode | PageNode,
  detailLevel: DetailLevel,
): NodeDimensions {
  if (isPageNode(node)) {
    const scale =
      detailLevel === 'methods' ? 1.4 : detailLevel === 'classes' ? 0.72 : 1;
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
    const noteLines = node.note
      ? node.note
          .split('\n')
          .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)), 0)
      : 0;
    const noteHeight = noteLines > 0 ? 18 + noteLines * 17 : 0;
    return {
      width,
      height: header + routeBar + previewHeight + noteHeight,
    };
  }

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
  const noteLines = node.note
    ? node.note
        .split('\n')
        .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / noteCharsPerLine)), 0)
    : 0;
  const noteHeight = noteLines > 0 ? 20 + noteLines * 17 : 0;
  const emptyBodyPad =
    !fileLine && node.props.length === 0 && node.methods.length === 0 && !node.note ? 16 : 0;

  return {
    width,
    height: header + (fileLine ? 28 : 0) + propsHeight + methodsHeight + noteHeight + emptyBodyPad,
  };
}

function computeLayerSpacing(edges: Edge[]): number {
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

function resolveNodeDimensions(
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

interface SubgraphLayoutResult {
  positions: Record<string, Point>;
  bounds: { minX: number; minY: number; maxRight: number; maxBottom: number } | null;
}

async function runElkSubgraph(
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
        const size = resolveNodeDimensions(nodeById.get(memberId)!, detailLevel, measuredSizes);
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

  const positions: Record<string, Point> = {};
  let minX = Infinity;
  let minY = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;

  function collect(children: ElkNode[] | undefined, offsetX: number, offsetY: number): void {
    if (!children) return;
    for (const child of children) {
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
        collect(child.children, absX, absY);
      }
    }
  }

  collect(laidOut.children, 0, 0);

  return {
    positions,
    bounds: Number.isFinite(minX) ? { minX, minY, maxRight, maxBottom } : null,
  };
}

export async function computeInitialLayout(
  diagram: Diagram,
  detailLevel: DetailLevel = 'all',
  measuredSizes?: Record<string, NodeDimensions>,
): Promise<Pick<ViewLayout, 'nodes' | 'notes'>> {
  const allNodes: Array<ClassNode | PageNode> = [...diagram.classes, ...diagram.pages];
  const { positions, bounds } = await runElkSubgraph(
    allNodes,
    diagram.groups,
    diagram.edges,
    detailLevel,
    measuredSizes,
  );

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
  for (const cls of diagram.classes) {
    nodeById.set(cls.id, cls);
  }
  for (const page of diagram.pages) {
    nodeById.set(page.id, page);
  }

  const noteById = new Map<string, Note>();
  for (const note of diagram.notes) {
    noteById.set(note.id, note);
  }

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

  const existingEntries = Object.entries(existingPositions);
  let targetStartX = PLACEMENT_GAP;
  let targetStartY = PLACEMENT_GAP;

  if (existingEntries.length > 0) {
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
        } else if (typeof ptWithWidth.width === 'number' && Number.isFinite(ptWithWidth.width)) {
          width = ptWithWidth.width;
        }
      }
      maxRight = Math.max(maxRight, pt.x + width);
      minTop = Math.min(minTop, pt.y);
    }
    targetStartX = maxRight + PLACEMENT_GAP;
    targetStartY = minTop;
  }

  const dx = targetStartX - rawMinX;
  const dy = targetStartY - rawMinY;

  const placed: Record<string, Point> = {};
  for (const [id, pt] of Object.entries(rawPositions)) {
    setSafeProp(placed, id, {
      x: Math.ceil(pt.x + dx),
      y: Math.round(pt.y + dy),
    });
  }
  return placed;
}
