import React, { useMemo } from 'react';
import type { DetailLevel, Edge, EdgeMode, Point } from '../../../../src/core/model/index.js';
import type { Rect } from '../../geometry/edgeRouter.js';
import type { ActiveHighlightTarget } from '../../state/highlight.js';
import { EdgeItem } from './EdgeItem.js';
import { markerIdForColor, usePreparedEdges } from './hooks/usePreparedEdges.js';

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

/** SVG overlay rendering arrowhead defs and routed orthogonal edges. */
export const EdgeLayer = React.memo(function EdgeLayer(props: EdgeLayerProps) {
    const {
        selectedEdgeKey,
        hoveredEdgeKey,
        clientToWorld,
        onHoverEdge,
        onSelectEdge,
        onUpdateBendPoints,
        onStartDragBendPoint,
    } = props;

    const preparedEdges = usePreparedEdges(props);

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

            {preparedEdges.map((item) => (
                <EdgeItem
                    key={item.key}
                    item={item}
                    showHandles={selectedEdgeKey === item.key || hoveredEdgeKey === item.key}
                    clientToWorld={clientToWorld}
                    onHoverEdge={onHoverEdge}
                    onSelectEdge={onSelectEdge}
                    onUpdateBendPoints={onUpdateBendPoints}
                    onStartDragBendPoint={onStartDragBendPoint}
                />
            ))}
        </svg>
    );
});
