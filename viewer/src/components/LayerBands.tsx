import React, { useMemo } from 'react';
import type { Diagram, Layer } from '../../../src/core/model/types.js';
import type { Rect } from '../edgeRouter.js';

export interface LayerBandsProps {
  diagram: Diagram;
  nodeRects: Record<string, Rect>;
  hiddenNodes: Set<string>;
}

interface ComputedBand {
  layer: Layer;
  x: number;
  y: number;
  width: number;
  height: number;
  count: number;
}

const BAND_PAD_X = 28;
const BAND_PAD_TOP = 64;
const BAND_PAD_BOTTOM = 36;

export const LayerBands = React.memo(function LayerBands(props: LayerBandsProps) {
  const { diagram, nodeRects, hiddenNodes } = props;

  const bands = useMemo<ComputedBand[]>(() => {
    const layers = diagram.layers ?? [];
    if (layers.length === 0) return [];

    const allNodes = [...diagram.classes, ...diagram.pages];
    const rectsByLayer = new Map<string, Rect[]>();

    let globalMinY = Infinity;
    let globalMaxBottom = -Infinity;

    for (const node of allNodes) {
      if (!node.layer || hiddenNodes.has(node.id)) continue;
      const rect = nodeRects[node.id];
      if (!rect) continue;
      let list = rectsByLayer.get(node.layer);
      if (!list) {
        list = [];
        rectsByLayer.set(node.layer, list);
      }
      list.push(rect);
      globalMinY = Math.min(globalMinY, rect.y);
      globalMaxBottom = Math.max(globalMaxBottom, rect.y + rect.height);
    }

    if (!Number.isFinite(globalMinY)) return [];

    const bandY = Math.round(globalMinY - BAND_PAD_TOP);
    const bandHeight = Math.round(globalMaxBottom - globalMinY + BAND_PAD_TOP + BAND_PAD_BOTTOM);

    const out: ComputedBand[] = [];
    for (const layer of layers) {
      const rects = rectsByLayer.get(layer.id);
      if (!rects || rects.length === 0) continue;
      let minX = Infinity;
      let maxRight = -Infinity;
      for (const r of rects) {
        minX = Math.min(minX, r.x);
        maxRight = Math.max(maxRight, r.x + r.width);
      }
      out.push({
        layer,
        x: Math.round(minX - BAND_PAD_X),
        y: bandY,
        width: Math.round(maxRight - minX + BAND_PAD_X * 2),
        height: bandHeight,
        count: rects.length,
      });
    }
    return out;
  }, [diagram.layers, diagram.classes, diagram.pages, nodeRects, hiddenNodes]);

  if (bands.length === 0) return null;

  return (
    <>
      {bands.map((band) => {
        const accentColor = band.layer.color;
        const style: React.CSSProperties = {
          left: band.x,
          top: band.y,
          width: band.width,
          height: band.height,
          ...(accentColor ? { borderTopColor: accentColor } : {}),
        };
        return (
          <div
            key={band.layer.id}
            className="dg-layer-band"
            data-layer-id={band.layer.id}
            style={style}
          >
            <div className="dg-layer-band-header">
              {accentColor ? (
                <span
                  className="dg-layer-dot"
                  style={{ backgroundColor: accentColor }}
                  aria-hidden="true"
                />
              ) : null}
              <span className="dg-layer-title">{band.layer.title}</span>
              <span className="dg-layer-count">{band.count}</span>
            </div>
          </div>
        );
      })}
    </>
  );
});
