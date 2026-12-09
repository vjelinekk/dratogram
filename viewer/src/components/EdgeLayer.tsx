import React, { useMemo } from 'react';
import { assignEdgeKeys, formatEndpoint } from '../../../src/model/edgeKey.js';
import type {
  DetailLevel,
  Edge,
  EdgeMode,
  Point,
  StatusKind,
} from '../../../src/model/types.js';
import {
  type Rect,
  type RoutedEdge,
  findSegmentInsertIndex,
  routeEdgeBetweenRects,
} from '../edgeRouter.js';

export interface ActiveHighlightTarget {
  nodeId?: string;
  memberId?: string | null;
  groupId?: string;
  edgeKey?: string;
}

export interface EdgeLayerProps {
  edges: Edge[];
  edgeMode: EdgeMode;
  detailLevel: DetailLevel;
  darkMode: boolean;
  nodeRects: Record<string, Rect>;
  methodOffsets: Record<string, Record<string, number>>;
  collapsedGroupByNode: Map<string, string>;
  groupRects: Record<string, Rect>;
  groupMembersById: Map<string, Set<string>>;
  hiddenNodes: Set<string>;
  edgeBendPoints: Record<string, { bendPoints: Point[] }>;
  activeTarget: ActiveHighlightTarget | null;
  selectedEdgeKey: string | null;
  hoveredEdgeKey: string | null;
  clientToWorld: (clientX: number, clientY: number) => Point;
  onHoverEdge: (edgeKey: string | null) => void;
  onSelectEdge: (edgeKey: string) => void;
  onUpdateBendPoints: (edgeKey: string, bendPoints: Point[]) => void;
  onStartDragBendPoint: (e: React.PointerEvent, edgeKey: string, bendIndex: number) => void;
}

const EDGE_STATUS_COLORS: Record<StatusKind, string> = {
  unchanged: '#64748B',
  changed: '#D97706',
  new: '#10B981',
  proposed: '#8B5CF6',
  removed: '#EF4444',
  reference: '#64748B',
};

function resolveEdgeColor(edge: Edge, highlighted: boolean, darkMode: boolean): string {
  if (edge.color && edge.color.trim().length > 0) {
    return edge.color.trim();
  }
  if (edge.status && edge.status !== 'unchanged') {
    return EDGE_STATUS_COLORS[edge.status] ?? EDGE_STATUS_COLORS.unchanged;
  }
  if (highlighted) {
    return darkMode ? '#38BDF8' : '#0284C7';
  }
  return darkMode ? '#64748B' : '#64748B';
}

function markerIdForColor(color: string): string {
  return `dg-arrow-${color.replace(/[^a-zA-Z0-9]/g, '_')}`;
}

export function edgeMatchesTarget(
  edge: Edge,
  edgeKey: string,
  target: ActiveHighlightTarget | null,
  collapsedGroupByNode: Map<string, string>,
  groupMembersById: Map<string, Set<string>>,
): boolean {
  if (!target) return false;
  if (target.edgeKey) {
    return target.edgeKey === edgeKey;
  }
  if (target.groupId) {
    const members = groupMembersById.get(target.groupId);
    if (!members) return false;
    const fromIn = members.has(edge.from.nodeId);
    const toIn = members.has(edge.to.nodeId);
    const isCollapsed =
      collapsedGroupByNode.get(edge.from.nodeId) === target.groupId ||
      collapsedGroupByNode.get(edge.to.nodeId) === target.groupId;
    if (isCollapsed) {
      return fromIn !== toIn;
    }
    return fromIn || toIn;
  }
  if (target.nodeId) {
    if (target.memberId) {
      return (
        (edge.from.nodeId === target.nodeId && edge.from.memberId === target.memberId) ||
        (edge.to.nodeId === target.nodeId && edge.to.memberId === target.memberId)
      );
    }
    return edge.from.nodeId === target.nodeId || edge.to.nodeId === target.nodeId;
  }
  return false;
}

interface PreparedEdge {
  edge: Edge;
  key: string;
  routed: RoutedEdge;
  bendPoints: Point[];
  highlighted: boolean;
  dimmed: boolean;
  color: string;
}

export const EdgeLayer = React.memo(function EdgeLayer(props: EdgeLayerProps) {
  const {
    edges,
    edgeMode,
    detailLevel,
    darkMode,
    nodeRects,
    methodOffsets,
    collapsedGroupByNode,
    groupRects,
    groupMembersById,
    hiddenNodes,
    edgeBendPoints,
    activeTarget,
    selectedEdgeKey,
    hoveredEdgeKey,
    clientToWorld,
    onHoverEdge,
    onSelectEdge,
    onUpdateBendPoints,
    onStartDragBendPoint,
  } = props;

  const edgeKeysMap = useMemo(() => assignEdgeKeys(edges), [edges]);

  const preparedEdges = useMemo<PreparedEdge[]>(() => {
    if (edgeMode === 'none') {
      return [];
    }

    interface VisibleEdgeCandidate {
      edge: Edge;
      key: string;
      fromRect: Rect;
      toRect: Rect;
      fromMemberY?: number;
      toMemberY?: number;
      laneKey: string;
      highlighted: boolean;
    }

    const candidates: VisibleEdgeCandidate[] = [];
    const laneGroups = new Map<string, VisibleEdgeCandidate[]>();

    for (const edge of edges) {
      if (hiddenNodes.has(edge.from.nodeId) || hiddenNodes.has(edge.to.nodeId)) {
        continue;
      }

      const fromCollapsedGroup = collapsedGroupByNode.get(edge.from.nodeId);
      const toCollapsedGroup = collapsedGroupByNode.get(edge.to.nodeId);

      if (fromCollapsedGroup && fromCollapsedGroup === toCollapsedGroup) {
        continue;
      }

      const fromRect = fromCollapsedGroup
        ? groupRects[fromCollapsedGroup]
        : nodeRects[edge.from.nodeId];
      const toRect = toCollapsedGroup
        ? groupRects[toCollapsedGroup]
        : nodeRects[edge.to.nodeId];

      if (!fromRect || !toRect) {
        continue;
      }

      const key = edgeKeysMap.get(edge) ?? `${edge.from.nodeId}->${edge.to.nodeId}`;
      const highlighted =
        selectedEdgeKey === key ||
        hoveredEdgeKey === key ||
        edgeMatchesTarget(edge, key, activeTarget, collapsedGroupByNode, groupMembersById);

      if (edgeMode === 'focus' && !highlighted) {
        continue;
      }

      let fromMemberY: number | undefined;
      if (!fromCollapsedGroup && detailLevel !== 'classes' && edge.from.memberId) {
        const offset = methodOffsets[edge.from.nodeId]?.[edge.from.memberId];
        if (offset !== undefined) {
          fromMemberY = fromRect.y + offset;
        }
      }

      let toMemberY: number | undefined;
      if (!toCollapsedGroup && detailLevel !== 'classes' && edge.to.memberId) {
        const offset = methodOffsets[edge.to.nodeId]?.[edge.to.memberId];
        if (offset !== undefined) {
          toMemberY = toRect.y + offset;
        }
      }

      const visualFrom = fromCollapsedGroup
        ? `group:${fromCollapsedGroup}`
        : formatEndpoint(
            edge.from.nodeId,
            detailLevel !== 'classes' ? edge.from.memberId : undefined,
          );
      const visualTo = toCollapsedGroup
        ? `group:${toCollapsedGroup}`
        : formatEndpoint(
            edge.to.nodeId,
            detailLevel !== 'classes' ? edge.to.memberId : undefined,
          );
      const laneKey =
        visualFrom <= visualTo ? `${visualFrom}|${visualTo}` : `${visualTo}|${visualFrom}`;

      const candidate: VisibleEdgeCandidate = {
        edge,
        key,
        fromRect,
        toRect,
        fromMemberY,
        toMemberY,
        laneKey,
        highlighted,
      };
      candidates.push(candidate);

      const list = laneGroups.get(laneKey);
      if (list) {
        list.push(candidate);
      } else {
        laneGroups.set(laneKey, [candidate]);
      }
    }

    const hasFocus = Boolean(activeTarget || selectedEdgeKey || hoveredEdgeKey);

    return candidates.map((candidate) => {
      const lane = laneGroups.get(candidate.laneKey) ?? [candidate];
      const parallelIndex = lane.indexOf(candidate);
      const parallelCount = lane.length;
      const bendPoints = edgeBendPoints[candidate.key]?.bendPoints ?? [];

      const routed = routeEdgeBetweenRects({
        key: candidate.key,
        fromRect: candidate.fromRect,
        toRect: candidate.toRect,
        fromMemberY: candidate.fromMemberY,
        toMemberY: candidate.toMemberY,
        bendPoints,
        parallelIndex,
        parallelCount,
      });

      const dimmed = hasFocus && !candidate.highlighted;
      const color = resolveEdgeColor(candidate.edge, candidate.highlighted, darkMode);

      return {
        edge: candidate.edge,
        key: candidate.key,
        routed,
        bendPoints,
        highlighted: candidate.highlighted,
        dimmed,
        color,
      };
    });
  }, [
    edges,
    edgeMode,
    detailLevel,
    darkMode,
    nodeRects,
    methodOffsets,
    collapsedGroupByNode,
    groupRects,
    groupMembersById,
    hiddenNodes,
    edgeBendPoints,
    activeTarget,
    selectedEdgeKey,
    hoveredEdgeKey,
    edgeKeysMap,
  ]);

  const uniqueColors = useMemo(() => {
    const colors = new Set<string>();
    for (const item of preparedEdges) {
      colors.add(item.color);
    }
    return [...colors];
  }, [preparedEdges]);

  return (
    <svg className="dg-edge-svg" aria-hidden="true">
      <defs>
        {uniqueColors.map((color) => {
          const baseId = markerIdForColor(color);
          return (
            <React.Fragment key={baseId}>
              <marker
                id={`${baseId}-end`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto"
              >
                <path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill={color} />
              </marker>
              <marker
                id={`${baseId}-start`}
                viewBox="0 0 10 10"
                refX="1"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto"
              >
                <path d="M 10 1.2 L 0.5 5 L 10 8.8 z" fill={color} />
              </marker>
            </React.Fragment>
          );
        })}
      </defs>

      {preparedEdges.map((item) => {
        const markerBase = markerIdForColor(item.color);
        const isSelected = selectedEdgeKey === item.key;
        const isHovered = hoveredEdgeKey === item.key;
        const showHandles = isSelected || isHovered;
        const groupClasses = [
          'dg-edge-group',
          item.highlighted ? 'is-highlighted' : '',
          item.dimmed ? 'is-dimmed' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const handleDoubleClickEdge = (e: React.MouseEvent): void => {
          e.stopPropagation();
          const worldPt = clientToWorld(e.clientX, e.clientY);
          const snapped = { x: Math.round(worldPt.x), y: Math.round(worldPt.y) };
          const insertIdx = findSegmentInsertIndex(item.routed.points, item.bendPoints, snapped);
          const nextBends = [...item.bendPoints];
          nextBends.splice(insertIdx, 0, snapped);
          onSelectEdge(item.key);
          onUpdateBendPoints(item.key, nextBends);
        };

        const labelText = item.edge.label?.trim();
        const pillWidth = labelText ? Math.max(36, Math.round(labelText.length * 6.8 + 16)) : 0;

        return (
          <g key={item.key} className={groupClasses} data-edge-key={item.key}>
            <path
              className="dg-edge-hit"
              d={item.routed.pathD}
              onMouseEnter={() => onHoverEdge(item.key)}
              onMouseLeave={() => onHoverEdge(null)}
              onClick={(e) => {
                e.stopPropagation();
                onSelectEdge(item.key);
              }}
              onDoubleClick={handleDoubleClickEdge}
            />

            <path
              className="dg-edge-path"
              d={item.routed.pathD}
              stroke={item.color}
              strokeWidth={item.highlighted ? 2.4 : 1.7}
              strokeDasharray={item.edge.style === 'dashed' ? '6 4' : undefined}
              markerEnd={`url(#${markerBase}-end)`}
              markerStart={
                item.edge.direction === 'bidirectional'
                  ? `url(#${markerBase}-start)`
                  : undefined
              }
            />

            {labelText ? (
              <g
                className="dg-edge-label-pill"
                transform={`translate(${item.routed.labelPos.x}, ${item.routed.labelPos.y})`}
                onMouseEnter={() => onHoverEdge(item.key)}
                onMouseLeave={() => onHoverEdge(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectEdge(item.key);
                }}
                onDoubleClick={handleDoubleClickEdge}
              >
                <rect
                  x={-pillWidth / 2}
                  y={-10}
                  width={pillWidth}
                  height={20}
                  rx={10}
                  ry={10}
                  fill="var(--dg-edge-pill-bg)"
                  stroke={item.highlighted ? item.color : 'var(--dg-edge-pill-border)'}
                  strokeWidth={item.highlighted ? 1.4 : 1}
                />
                <text
                  x={0}
                  y={0}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--dg-edge-pill-text)"
                  fontSize="10.5"
                  fontWeight="500"
                  fontFamily="var(--dg-font-sans)"
                >
                  {labelText}
                </text>
              </g>
            ) : null}

            {showHandles
              ? item.bendPoints.map((bp, bendIndex) => (
                  <circle
                    key={`${item.key}-bend-${bendIndex}`}
                    className="dg-edge-bend-handle"
                    cx={bp.x}
                    cy={bp.y}
                    r={5}
                    fill={item.color}
                    stroke="var(--dg-card-bg)"
                    strokeWidth={1.8}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onStartDragBendPoint(e, item.key, bendIndex);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      const nextBends = item.bendPoints.filter((_, idx) => idx !== bendIndex);
                      onUpdateBendPoints(item.key, nextBends);
                    }}
                  />
                ))
              : null}
          </g>
        );
      })}
    </svg>
  );
});
