import React from 'react';
import type { Point } from '../../../../src/core/model/types.js';
import { findSegmentInsertIndex } from '../../geometry/edgeRouter.js';
import { type PreparedEdge, markerIdForColor } from './hooks/usePreparedEdges.js';

export interface EdgeItemProps {
    item: PreparedEdge;
    showHandles: boolean;
    clientToWorld: (clientX: number, clientY: number) => Point;
    onHoverEdge: (edgeKey: string | null) => void;
    onSelectEdge: (edgeKey: string) => void;
    onUpdateBendPoints: (edgeKey: string, bendPoints: Point[]) => void;
    onStartDragBendPoint: (e: React.PointerEvent, edgeKey: string, bendIndex: number) => void;
}

function EdgeLabelPill(props: {
    labelText: string;
    labelPos: Point;
    color: string;
    highlighted: boolean;
    onSelect: (e: React.MouseEvent) => void;
    onDoubleClick: (e: React.MouseEvent) => void;
}): React.ReactElement {
    const pillWidth = Math.max(36, Math.round(props.labelText.length * 6.8 + 16));
    return (
        <g
            className="dg-edge-label-pill"
            transform={`translate(${props.labelPos.x}, ${props.labelPos.y})`}
            onClick={props.onSelect}
            onDoubleClick={props.onDoubleClick}
        >
            <rect
                x={-pillWidth / 2}
                y={-10}
                width={pillWidth}
                height={20}
                rx={10}
                ry={10}
                fill="var(--dg-edge-pill-bg)"
                stroke={props.highlighted ? props.color : 'var(--dg-edge-pill-border)'}
                strokeWidth={props.highlighted ? 1.4 : 1}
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
                {props.labelText}
            </text>
        </g>
    );
}

function EdgeBendHandles(props: {
    edgeKey: string;
    bendPoints: Point[];
    color: string;
    onStartDrag: (e: React.PointerEvent, edgeKey: string, bendIndex: number) => void;
    onRemoveBend: (bendIndex: number) => void;
}): React.ReactElement {
    return (
        <>
            {props.bendPoints.map((bp, bendIndex) => (
                <circle
                    key={`${props.edgeKey}-bend-${bendIndex}`}
                    className="dg-edge-bend-handle"
                    cx={bp.x}
                    cy={bp.y}
                    r={5}
                    fill={props.color}
                    stroke="var(--dg-card-bg)"
                    strokeWidth={1.8}
                    onPointerDown={(e) => props.onStartDrag(e, props.edgeKey, bendIndex)}
                    onDoubleClick={(e) => {
                        e.stopPropagation();
                        props.onRemoveBend(bendIndex);
                    }}
                />
            ))}
        </>
    );
}

/** Single orthogonal SVG edge with hit area, stroke, optional label pill, and bend handles. */
export const EdgeItem = React.memo(function EdgeItem({
    item,
    showHandles,
    clientToWorld,
    onHoverEdge,
    onSelectEdge,
    onUpdateBendPoints,
    onStartDragBendPoint,
}: EdgeItemProps): React.ReactElement {
    const markerBase = markerIdForColor(item.color);
    const groupClasses = [
        'dg-edge-group',
        item.highlighted ? 'is-highlighted' : '',
        item.dimmed ? 'is-dimmed' : '',
    ]
        .filter(Boolean)
        .join(' ');

    const handleSelect = (e: React.MouseEvent): void => {
        e.stopPropagation();
        onSelectEdge(item.key);
    };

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

    return (
        <g
            className={groupClasses}
            data-edge-key={item.key}
            onMouseEnter={() => onHoverEdge(item.key)}
            onMouseLeave={() => onHoverEdge(null)}
        >
            <path
                className="dg-edge-hit"
                d={item.routed.pathD}
                onClick={handleSelect}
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
                <EdgeLabelPill
                    labelText={labelText}
                    labelPos={item.routed.labelPos}
                    color={item.color}
                    highlighted={item.highlighted}
                    onSelect={handleSelect}
                    onDoubleClick={handleDoubleClickEdge}
                />
            ) : null}
            {showHandles ? (
                <EdgeBendHandles
                    edgeKey={item.key}
                    bendPoints={item.bendPoints}
                    color={item.color}
                    onStartDrag={onStartDragBendPoint}
                    onRemoveBend={(bendIndex) =>
                        onUpdateBendPoints(
                            item.key,
                            item.bendPoints.filter((_, idx) => idx !== bendIndex),
                        )
                    }
                />
            ) : null}
        </g>
    );
});
