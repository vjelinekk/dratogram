import React from 'react';
import type { ClassMethod, DetailLevel } from '@core/model/index.js';
import { CopyButton } from '../CopyButton.js';
import { VisibilityBadge } from './VisibilityBadge.js';

export interface MethodRowProps {
    nodeId: string;
    method: ClassMethod;
    detailLevel: DetailLevel;
    hovered: boolean;
    selected: boolean;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
}

/** Single method row with side port anchors, static badge, signature, copy button, and note tooltip. */
export const MethodRow = React.memo(function MethodRow({
    nodeId,
    method,
    detailLevel,
    hovered,
    selected,
    copiedKey,
    onCopyText,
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
    const copyKey = `${nodeId}:method:${method.id}`;
    const showMeta =
        Boolean(onCopyText) || (detailLevel === 'all' && Boolean(method.tag || method.note));

    return (
        <div className={rowClasses} data-method-id={method.id}>
            <span className="dg-port-anchor is-left" />
            <span className="dg-port-anchor is-right" />

            <div className="dg-method-main">
                <VisibilityBadge visibility={method.visibility} />
                {method.isStatic ? (
                    <span className="dg-method-static-badge" title="Statická metoda">
                        static
                    </span>
                ) : null}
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

            {showMeta ? (
                <div className="dg-method-meta">
                    {onCopyText ? (
                        <CopyButton
                            text={method.name}
                            copyKey={copyKey}
                            label={`Kopírovat název metody ${method.name}`}
                            copied={copiedKey === copyKey}
                            onCopy={onCopyText}
                        />
                    ) : null}
                    {detailLevel === 'all' && method.tag ? (
                        <span className={`dg-method-tag ${statusClass}`}>{method.tag}</span>
                    ) : null}
                    {detailLevel === 'all' && method.note ? (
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
