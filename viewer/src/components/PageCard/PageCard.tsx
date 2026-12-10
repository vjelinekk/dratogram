import React from 'react';
import { resolveHeaderColor } from '../../../../src/core/model/status.js';
import type {
    BundledPageAsset,
    DetailLevel,
    PageNode,
    ViewportPreset,
} from '../../../../src/core/model/types.js';
import type { PageNodeRenderProps } from '../Canvas/Canvas.js';

export const PAGE_VIEWPORT_DIMENSIONS: Record<ViewportPreset, { width: number; height: number }> = {
    desktop: { width: 1280, height: 800 },
    tablet: { width: 834, height: 1112 },
    mobile: { width: 390, height: 844 },
};

const PAGE_CARD_WIDTHS: Record<DetailLevel, number> = {
    classes: 210,
    all: 280,
    methods: 392,
};

/** Resolve pixel width of a Variant A1 page card from the active detail scale. */
export function resolvePageCardWidth(detailLevel: DetailLevel): number {
    return PAGE_CARD_WIDTHS[detailLevel] ?? 280;
}

/** Resolve sandboxed HTML or image data source for a page preview. */
export function resolvePagePreviewContent(
    page: PageNode,
    asset?: BundledPageAsset,
): { htmlContent: string | null; imageSrc: string | null } {
    const htmlContent =
        asset?.kind === 'html'
            ? asset.content
            : page.source.type === 'html'
              ? page.source.content
              : null;

    const imageSrc =
        asset?.kind === 'image'
            ? asset.content
            : page.source.type === 'image' && page.source.path.startsWith('data:')
              ? page.source.path
              : null;

    return { htmlContent, imageSrc };
}

function PageCardHeader(props: {
    page: PageNode;
    headerColor: string;
    onHideNode?: (nodeId: string) => void;
}): React.ReactElement {
    const { page, headerColor, onHideNode } = props;
    return (
        <div className="dg-card-header" style={{ backgroundColor: headerColor }}>
            <div className="dg-card-title-group">
                <span className="dg-card-title" title={page.id}>
                    {page.title}
                </span>
                <span className="dg-card-kind-badge">{page.viewport}</span>
            </div>
            {onHideNode ? (
                <button
                    type="button"
                    className="dg-card-hide-btn"
                    title="Skrýt v pohledu"
                    aria-label={`Skrýt ${page.title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        e.stopPropagation();
                        onHideNode(page.id);
                    }}
                >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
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
    );
}

function PagePreviewStage(props: {
    page: PageNode;
    viewport: { width: number; height: number };
    scale: number;
    previewHeight: number;
    htmlContent: string | null;
    imageSrc: string | null;
    onOpenLightbox?: (pageId: string) => void;
}): React.ReactElement {
    const { page, viewport, scale, previewHeight, htmlContent, imageSrc, onOpenLightbox } = props;
    return (
        <div
            className="dg-page-preview"
            style={{ height: previewHeight }}
            title="Dvojklikem otevřete náhled 1:1"
            onDoubleClick={(e) => {
                e.stopPropagation();
                onOpenLightbox?.(page.id);
            }}
        >
            {htmlContent !== null ? (
                <iframe
                    className="dg-page-iframe"
                    title={`Náhled ${page.title}`}
                    sandbox=""
                    srcDoc={htmlContent}
                    style={{
                        width: viewport.width,
                        height: viewport.height,
                        transform: `scale(${scale})`,
                    }}
                />
            ) : imageSrc !== null ? (
                <img className="dg-page-image" src={imageSrc} alt={page.title} draggable={false} />
            ) : (
                <div className="dg-page-preview-placeholder">{page.viewport} náhled</div>
            )}
        </div>
    );
}

/** Variant A1 page node card with header, route bar, scaled iframe/image preview, and note footer. */
export const PageCard = React.memo(function PageCard(props: PageNodeRenderProps) {
    const {
        page,
        asset,
        position,
        darkMode,
        detailLevel,
        selected,
        highlighted,
        dimmed,
        onPointerDown,
        onMouseEnter,
        onMouseLeave,
        onHideNode,
        onOpenLightbox,
        registerElement,
    } = props;

    const cardWidth = resolvePageCardWidth(detailLevel);
    const innerWidth = Math.max(120, cardWidth - 2);
    const vp = PAGE_VIEWPORT_DIMENSIONS[page.viewport] ?? PAGE_VIEWPORT_DIMENSIONS.desktop;
    const scale = innerWidth / vp.width;
    const previewHeight = Math.round(vp.height * scale);
    const headerColor = resolveHeaderColor(page.status, page.color, darkMode);
    const { htmlContent, imageSrc } = resolvePagePreviewContent(page, asset);

    const cardClasses = [
        'dg-page-card',
        selected ? 'is-selected' : '',
        highlighted ? 'is-highlighted' : '',
        dimmed ? 'is-dimmed' : '',
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <div
            ref={registerElement}
            className={cardClasses}
            data-node-id={page.id}
            style={{ left: position.x, top: position.y, width: cardWidth }}
            onPointerDown={onPointerDown}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
        >
            <PageCardHeader page={page} headerColor={headerColor} onHideNode={onHideNode} />

            <div className="dg-page-route-bar">
                <span className="dg-page-route-text" title={page.route ?? page.id}>
                    {page.route ?? page.id}
                </span>
                <button
                    type="button"
                    className="dg-page-lightbox-btn"
                    title="Otevřít náhled 1:1"
                    aria-label={`Otevřít 1:1 náhled ${page.title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpenLightbox?.(page.id);
                    }}
                >
                    1:1 ↗
                </button>
            </div>

            <PagePreviewStage
                page={page}
                viewport={vp}
                scale={scale}
                previewHeight={previewHeight}
                htmlContent={htmlContent}
                imageSrc={imageSrc}
                onOpenLightbox={onOpenLightbox}
            />

            {page.note ? <div className="dg-card-note-footer">{page.note}</div> : null}
        </div>
    );
});
