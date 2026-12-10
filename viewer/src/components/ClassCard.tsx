import React, { useLayoutEffect, useRef } from 'react';
import { resolveHeaderColor } from '../../../src/core/model/status.js';
import type { ClassNode, DetailLevel, Point, Visibility } from '../../../src/core/model/types.js';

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
  onPointerDown: (e: React.PointerEvent, nodeId: string, memberId?: string) => void;
  onHoverNode: (nodeId: string | null, memberId?: string | null) => void;
  onHideNode?: (nodeId: string) => void;
  onMeasure: (nodeId: string, measurement: ClassCardMeasurement) => void;
}

function visibilityLabel(vis: Visibility): string | undefined {
  switch (vis) {
    case '+':
      return 'public';
    case '-':
      return 'private';
    case '#':
      return 'protected';
    case '~':
      return 'internal';
    default:
      return undefined;
  }
}

function visibilityClass(vis: Visibility): string {
  switch (vis) {
    case '+':
      return 'dg-vis dg-vis-public';
    case '-':
      return 'dg-vis dg-vis-private';
    case '#':
      return 'dg-vis dg-vis-protected';
    case '~':
      return 'dg-vis dg-vis-internal';
    default:
      return 'dg-vis';
  }
}

function measureCardElement(cardEl: HTMLDivElement): ClassCardMeasurement {
  const width = cardEl.offsetWidth;
  const height = cardEl.offsetHeight;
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

  return { width, height, methodOffsets };
}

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
    onPointerDown,
    onHoverNode,
    onHideNode,
    onMeasure,
  } = props;

  const cardRef = useRef<HTMLDivElement | null>(null);
  const onMeasureRef = useRef(onMeasure);
  onMeasureRef.current = onMeasure;

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    const report = (): void => {
      onMeasureRef.current(node.id, measureCardElement(el));
    };

    report();

    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      report();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [node, detailLevel]);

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
      onMouseEnter={() => onHoverNode(node.id, null)}
      onMouseLeave={() => onHoverNode(null, null)}
    >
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
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M2 8s2.4-4 6-4 6 4 6 4-2.4 4-6 4-6-4-6-4Z"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path d="M3 13 13 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        ) : null}
      </div>

      {showFileBar ? (
        <div className="dg-card-file-bar" title={fileOrNs}>
          <span>{fileOrNs}</span>
        </div>
      ) : null}

      {showProps ? (
        <div className="dg-card-section">
          <div className="dg-section-label">props</div>
          {node.props.map((prop, index) => {
            const visLabel = prop.visibility ? visibilityLabel(prop.visibility) : undefined;
            return (
              <div key={`${prop.name}-${index}`} className="dg-prop-row">
                {prop.visibility ? (
                  <span
                    className={visibilityClass(prop.visibility)}
                    aria-label={visLabel}
                  >
                    {prop.visibility}
                    {visLabel ? <span className="dg-vis-tooltip">{visLabel}</span> : null}
                  </span>
                ) : null}
                <span className="dg-prop-text">
                  <span>{prop.name}</span>
                  {prop.type ? <span className="dg-method-return">: {prop.type}</span> : null}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {showMethods ? (
        <div className="dg-card-section">
          {node.methods.map((method) => {
            const isHovered = hoveredMemberId === method.id;
            const isSelected = selectedMemberId === method.id;
            const statusClass =
              method.status && method.status !== 'unchanged'
                ? `status-${method.status}`
                : '';
            const rowClasses = [
              'dg-method-row',
              isHovered ? 'is-hovered' : '',
              isSelected ? 'is-selected' : '',
              statusClass,
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <div
                key={method.id}
                className={rowClasses}
                data-method-id={method.id}
                onMouseEnter={(e) => {
                  e.stopPropagation();
                  onHoverNode(node.id, method.id);
                }}
                onMouseLeave={(e) => {
                  e.stopPropagation();
                  onHoverNode(node.id, null);
                }}
              >
                <span className="dg-port-anchor is-left" />
                <span className="dg-port-anchor is-right" />

                <div className="dg-method-main">
                  {method.visibility ? (
                    <span
                      className={visibilityClass(method.visibility)}
                      aria-label={visibilityLabel(method.visibility)}
                    >
                      {method.visibility}
                      {visibilityLabel(method.visibility) ? (
                        <span className="dg-vis-tooltip">
                          {visibilityLabel(method.visibility)}
                        </span>
                      ) : null}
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
                        i
                        <span className="dg-method-note-tooltip">{method.note}</span>
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {showNoteFooter ? <div className="dg-card-note-footer">{node.note}</div> : null}
    </div>
  );
});
