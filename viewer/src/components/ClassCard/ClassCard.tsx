import React, { useCallback, useRef } from 'react';
import { resolveHeaderColor } from '@core/model/index.js';
import type { ClassNode, DetailLevel, Point } from '@core/model/index.js';
import type { Size } from '../../geometry/bounds.js';
import { useElementSize } from '../../hooks/useElementSize.js';
import { CopyButton } from '../CopyButton.js';
import { MethodRow } from './MethodRow.js';
import { VisibilityBadge } from './VisibilityBadge.js';

export interface ClassCardMeasurement {
    width: number;
    height: number;
    methodOffsets: Record<string, number>;
}

export interface ClassCardProps {
    node: ClassNode;
    position: Point;
    darkMode: boolean;
    detailLevel: DetailLevel;
    selected: boolean;
    highlighted: boolean;
    dimmed: boolean;
    hoveredMemberId: string | null;
    selectedMemberId: string | null;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
    onPointerDown: (e: React.PointerEvent, nodeId: string, memberId?: string) => void;
    onHideNode?: (nodeId: string) => void;
    onMeasure: (nodeId: string, measurement: ClassCardMeasurement) => void;
}

function measureMethodOffsets(cardEl: HTMLDivElement): Record<string, number> {
    const methodOffsets: Record<string, number> = {};
    const rows = cardEl.querySelectorAll<HTMLElement>('[data-method-id]');

    for (const row of rows) {
        const methodId = row.dataset.methodId;
        if (!methodId) continue;
        let top = 0;
        let cur: HTMLElement | null = row;
        while (cur && cur !== cardEl) {
            top += cur.offsetTop;
            cur = cur.offsetParent as HTMLElement | null;
        }
        methodOffsets[methodId] = Math.round(top + row.offsetHeight / 2);
    }
    return methodOffsets;
}

function ClassCardHeader(props: {
    node: ClassNode;
    headerColor: string;
    headerOnly: boolean;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
    onHideNode?: (nodeId: string) => void;
}): React.ReactElement {
    const { node, headerColor, headerOnly, copiedKey, onCopyText, onHideNode } = props;
    const titleCopyKey = `${node.id}:title`;
    return (
        <div
            className={`dg-card-header${headerOnly ? ' is-header-only' : ''}`}
            style={{ backgroundColor: headerColor }}
        >
            <div className="dg-card-title-group">
                <span className="dg-card-title" title={node.id}>
                    {node.title}
                </span>
                {node.kind ? <span className="dg-card-kind-badge">{node.kind}</span> : null}
            </div>
            <div className="dg-card-header-actions">
                {onCopyText ? (
                    <CopyButton
                        text={node.title}
                        copyKey={titleCopyKey}
                        label={`Kopírovat název třídy ${node.title}`}
                        copied={copiedKey === titleCopyKey}
                        onCopy={onCopyText}
                        className="is-on-header"
                    />
                ) : null}
                {onHideNode ? (
                    <button
                        type="button"
                        className="dg-card-hide-btn"
                        title="Skrýt v pohledu"
                        aria-label={`Skrýt ${node.title}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                            e.stopPropagation();
                            onHideNode(node.id);
                        }}
                    >
                        <svg
                            width="13"
                            height="13"
                            viewBox="0 0 16 16"
                            fill="none"
                            aria-hidden="true"
                        >
                            <path
                                d="M2 8s2.4-4 6-4 6 4 6 4-2.4 4-6 4-6-4-6-4Z"
                                stroke="currentColor"
                                strokeWidth="1.4"
                            />
                            <path
                                d="M3 13 13 3"
                                stroke="currentColor"
                                strokeWidth="1.4"
                                strokeLinecap="round"
                            />
                        </svg>
                    </button>
                ) : null}
            </div>
        </div>
    );
}

function ClassPropsSection(props: {
    nodeId: string;
    classProps: ClassNode['props'];
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
}): React.ReactElement {
    const { nodeId, classProps, copiedKey, onCopyText } = props;
    return (
        <div className="dg-card-section">
            <div className="dg-section-label">props</div>
            {classProps.map((prop, index) => {
                const copyKey = `${nodeId}:prop:${prop.name}-${index}`;
                return (
                    <div key={`${prop.name}-${index}`} className="dg-prop-row">
                        <div className="dg-prop-main">
                            <VisibilityBadge visibility={prop.visibility} />
                            <span className="dg-prop-text">
                                <span>{prop.name}</span>
                                {prop.type ? (
                                    <span className="dg-method-return">: {prop.type}</span>
                                ) : null}
                            </span>
                        </div>
                        {onCopyText ? (
                            <CopyButton
                                text={prop.name}
                                copyKey={copyKey}
                                label={`Kopírovat název vlastnosti ${prop.name}`}
                                copied={copiedKey === copyKey}
                                onCopy={onCopyText}
                            />
                        ) : null}
                    </div>
                );
            })}
        </div>
    );
}

function ClassFileBar(props: {
    nodeId: string;
    fileOrNs: string;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
}): React.ReactElement {
    const { nodeId, fileOrNs, copiedKey, onCopyText } = props;
    const copyKey = `${nodeId}:file`;
    return (
        <div className="dg-card-file-bar" title={fileOrNs}>
            <span className="dg-card-file-text">
                <span>{fileOrNs}</span>
            </span>
            {onCopyText ? (
                <CopyButton
                    text={fileOrNs}
                    copyKey={copyKey}
                    label={`Kopírovat cestu ${fileOrNs}`}
                    copied={copiedKey === copyKey}
                    onCopy={onCopyText}
                />
            ) : null}
        </div>
    );
}

/** Class node card displaying header, file bar, properties, methods, and note footer. */
export const ClassCard = React.memo(function ClassCard(props: ClassCardProps) {
    const {
        node,
        position,
        darkMode,
        detailLevel,
        selected,
        highlighted,
        dimmed,
        hoveredMemberId,
        selectedMemberId,
        copiedKey,
        onCopyText,
        onPointerDown,
        onHideNode,
        onMeasure,
    } = props;

    const cardRef = useRef<HTMLDivElement | null>(null);
    const handleMeasureSize = useCallback(
        (size: Size, el: HTMLDivElement) => {
            onMeasure(node.id, {
                width: size.width,
                height: size.height,
                methodOffsets: measureMethodOffsets(el),
            });
        },
        [node.id, onMeasure],
    );
    useElementSize(cardRef, handleMeasureSize, { deps: [node, detailLevel] });

    const headerColor = resolveHeaderColor(node.status, node.color, darkMode);
    const fileOrNs = node.file ?? node.namespace;
    const showFileBar = detailLevel === 'all' && Boolean(fileOrNs);
    const showProps = detailLevel === 'all' && node.props.length > 0;
    const showMethods = detailLevel !== 'classes' && node.methods.length > 0;
    const showNoteFooter = detailLevel === 'all' && Boolean(node.note);
    const headerOnly = !showFileBar && !showProps && !showMethods && !showNoteFooter;

    const cardClasses = [
        'dg-class-card',
        selected ? 'is-selected' : '',
        highlighted ? 'is-highlighted' : '',
        dimmed ? 'is-dimmed' : '',
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <div
            ref={cardRef}
            className={cardClasses}
            data-node-id={node.id}
            style={{ left: position.x, top: position.y }}
            onPointerDown={(e) => {
                const targetEl = e.target instanceof HTMLElement ? e.target : null;
                const row = targetEl?.closest<HTMLElement>('[data-method-id]');
                onPointerDown(e, node.id, row?.dataset.methodId);
            }}
        >
            <ClassCardHeader
                node={node}
                headerColor={headerColor}
                headerOnly={headerOnly}
                copiedKey={copiedKey}
                onCopyText={onCopyText}
                onHideNode={onHideNode}
            />

            {showFileBar && fileOrNs ? (
                <ClassFileBar
                    nodeId={node.id}
                    fileOrNs={fileOrNs}
                    copiedKey={copiedKey}
                    onCopyText={onCopyText}
                />
            ) : null}

            {showProps ? (
                <ClassPropsSection
                    nodeId={node.id}
                    classProps={node.props}
                    copiedKey={copiedKey}
                    onCopyText={onCopyText}
                />
            ) : null}

            {showMethods ? (
                <div className="dg-card-section">
                    {node.methods.map((method) => (
                        <MethodRow
                            key={method.id}
                            nodeId={node.id}
                            method={method}
                            detailLevel={detailLevel}
                            hovered={hoveredMemberId === method.id}
                            selected={selectedMemberId === method.id}
                            copiedKey={copiedKey}
                            onCopyText={onCopyText}
                        />
                    ))}
                </div>
            ) : null}

            {showNoteFooter ? <div className="dg-card-note-footer">{node.note}</div> : null}
        </div>
    );
});
