import React, { useEffect } from 'react';
import { resolveHeaderColor } from '../../../src/core/model/status.js';
import type { BundledPageAsset, PageNode } from '../../../src/core/model/types.js';
import {
  PAGE_VIEWPORT_DIMENSIONS,
  resolvePagePreviewContent,
} from './PageCard.js';

export interface PageLightboxProps {
  page: PageNode | null;
  asset?: BundledPageAsset;
  darkMode: boolean;
  onClose: () => void;
}

export function PageLightbox(props: PageLightboxProps): React.ReactElement | null {
  const { page, asset, darkMode, onClose } = props;

  useEffect(() => {
    if (!page) return undefined;

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [page, onClose]);

  if (!page) {
    return null;
  }

  const vp = PAGE_VIEWPORT_DIMENSIONS[page.viewport] ?? PAGE_VIEWPORT_DIMENSIONS.desktop;
  const headerColor = resolveHeaderColor(page.status, page.color, darkMode);
  const { htmlContent, imageSrc } = resolvePagePreviewContent(page, asset);

  return (
    <div
      className="dg-modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="dg-lightbox-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`1:1 náhled stránky ${page.title}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dg-lightbox-header">
          <div className="dg-lightbox-title-wrap">
            <span
              className="dg-status-dot"
              style={{ backgroundColor: headerColor }}
              aria-hidden="true"
            />
            <span className="dg-lightbox-title">{page.title}</span>
            {page.route ? (
              <span className="dg-lightbox-route">{page.route}</span>
            ) : null}
            <span className="dg-lightbox-vp">
              {page.viewport} · {vp.width}×{vp.height}
            </span>
          </div>

          <button
            type="button"
            className="dg-modal-close-btn"
            onClick={onClose}
            aria-label="Zavřít náhled"
          >
            Zavřít (Esc)
          </button>
        </div>

        <div className="dg-lightbox-stage">
          {htmlContent !== null ? (
            <iframe
              className="dg-lightbox-iframe"
              title={`1:1 náhled ${page.title}`}
              sandbox=""
              srcDoc={htmlContent}
              style={{
                width: vp.width,
                height: vp.height,
              }}
            />
          ) : imageSrc !== null ? (
            <img
              className="dg-lightbox-image"
              src={imageSrc}
              alt={page.title}
            />
          ) : (
            <div className="dg-lightbox-empty">
              Náhled pro stránku „{page.title}“ není k dispozici.
            </div>
          )}
        </div>

        {page.note ? <div className="dg-lightbox-footer">{page.note}</div> : null}
      </div>
    </div>
  );
}
