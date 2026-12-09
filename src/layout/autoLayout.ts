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
const PLACEMENT_GAP = 80;
const NOTE_VERTICAL_GAP = 24;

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
): { width: number; height: number } {
  if (isPageNode(node)) {
    const width = 280;
    const header = 36;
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
    const noteHeight = node.note
      ? 36 + Math.max(0, Math.ceil(node.note.length / 38) - 1) * 16
      : 0;
    return {
      width,
      height: header + routeBar + previewHeight + noteHeight,
    };
  }

  const header = 40;
  const titleChars = node.title.length + (node.kind ? node.kind.length + 4 : 0);

  if (detailLevel === 'classes') {
    return {
      width: clamp(Math.round(titleChars * 8.5 + 56), 200, 420),
      height: 44,
    };
  }

  if (detailLevel === 'methods') {
    const longestMethod = node.methods.reduce((max, method) => {
      const len = (method.visibility ? 2 : 0) + method.name.length + 2;
      return Math.max(max, len);
    }, titleChars);
    return {
      width: clamp(Math.round(longestMethod * 7.8 + 56), 220, 440),
      height: header + (node.methods.length > 0 ? node.methods.length * 24 + 12 : 8),
    };
  }

  const fileLine = node.file ?? node.namespace ?? '';
  let longestLine = Math.max(titleChars, fileLine.length);

  for (const prop of node.props) {
    const len =
      (prop.visibility ? 2 : 0) + prop.name.length + (prop.type ? prop.type.length + 2 : 0);
    longestLine = Math.max(longestLine, len);
  }
  for (const method of node.methods) {
    const len =
      (method.visibility ? 2 : 0) +
      method.name.length +
      2 +
      method.params.length +
      (method.returnType ? method.returnType.length + 2 : 0) +
      (method.tag ? method.tag.length + 3 : 0);
    longestLine = Math.max(longestLine, len);
  }

  const width = clamp(Math.round(longestLine * 7.4 + 64), 240, 480);
  const propsHeight = node.props.length > 0 ? 22 + node.props.length * 22 + 8 : 0;
  const methodsHeight = node.methods.length > 0 ? node.methods.length * 26 + 10 : 0;
  const noteHeight = node.note ? 32 + Math.ceil(node.note.length / 42) * 16 : 0;
  const emptyBodyPad =
    !fileLine && node.props.length === 0 && node.methods.length === 0 && !node.note ? 16 : 0;

  return {
    width,
    height: header + (fileLine ? 24 : 0) + propsHeight + methodsHeight + noteHeight + emptyBodyPad,
  };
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
): Promise<SubgraphLayoutResult> {
  if (nodesToLayout.length === 0) {
    return { positions: {}, bounds: null };
  }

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
        'elk.padding': '[top=48,left=24,bottom=24,right=24]',
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        'elk.spacing.nodeNode': '40',
        'elk.layered.spacing.nodeNodeBetweenLayers': '60',
      },
      children: memberIds.map((memberId) => {
        const size = estimateNodeSize(nodeById.get(memberId)!, detailLevel);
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
    const size = estimateNodeSize(node, detailLevel);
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
      'elk.spacing.nodeNode': '48',
      'elk.layered.spacing.nodeNodeBetweenLayers': '80',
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
): Promise<Pick<ViewLayout, 'nodes' | 'notes'>> {
  const allNodes: Array<ClassNode | PageNode> = [...diagram.classes, ...diagram.pages];
  const { positions, bounds } = await runElkSubgraph(
    allNodes,
    diagram.groups,
    diagram.edges,
    detailLevel,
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
