import React from 'react';
import type { ClassMethod, DetailLevel } from '../../../../src/core/model/types.js';
import { VisibilityBadge } from './VisibilityBadge.js';

export interface MethodRowProps {
    nodeId: string;
    method: ClassMethod;
    detailLevel: DetailLevel;
    hovered: boolean;
    selected: boolean;
    onHoverNode: (nodeId: string | null, memberId?: string | null) => void;
}

/** Single method row with side port anchors, signature, status tag, and note tooltip. */
export const MethodRow = React.memo(function MethodRow({
    nodeId,
    method,
    detailLevel,
    hovered,
    selected,
    onHoverNode,
}: MethodRowProps): React.ReactElement {
    const statusClass =
        method.status && method.status !== 'unchanged' ? `status-${method.status}` : '';
    const rowClasses = [
        'dg-method-row',
        hovered ? 'is-hovered' : '',
        selected ? 'is-selected' : '',
        statusClass,
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <div
            className={rowClasses}
            data-method-id={method.id}
            onMouseEnter={(e) => {
                e.stopPropagation();
                onHoverNode(nodeId, method.id);
            }}
            onMouseLeave={(e) => {
                e.stopPropagation();
                onHoverNode(nodeId, null);
            }}
        >
            <span className="dg-port-anchor is-left" />
            <span className="dg-port-anchor is-right" />

            <div className="dg-method-main">
                <VisibilityBadge visibility={method.visibility} />
                <div className="dg-method-sig">
                    <span className="dg-method-name">{method.name}</span>
                    {detailLevel === 'all' ? (
                        <>
                            <span className="dg-method-params">({method.params})</span>
                            {method.returnType ? (
                                <span className="dg-method-return">: {method.returnType}</span>
                            ) : null}
                        </>
                    ) : (
                        <span className="dg-method-params">()</span>
                    )}
                </div>
            </div>

            {detailLevel === 'all' && (method.tag || method.note) ? (
                <div className="dg-method-meta">
                    {method.tag ? (
                        <span className={`dg-method-tag ${statusClass}`}>{method.tag}</span>
                    ) : null}
                    {method.note ? (
                        <span
                            className="dg-method-note-icon"
                            title={method.note}
                            onPointerDown={(e) => e.stopPropagation()}
                        >
                            i<span className="dg-method-note-tooltip">{method.note}</span>
                        </span>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
});
