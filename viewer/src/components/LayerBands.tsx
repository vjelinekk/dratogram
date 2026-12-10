import React, { useMemo } from 'react';
import type { Diagram } from '../../../src/core/model/index.js';
import { type ComputedLayerBand, computeLayerBandBounds } from '../geometry/bounds.js';
import type { Rect } from '../geometry/edgeRouter.js';

export interface LayerBandsProps {
    diagram: Diagram;
    nodeRects: Record<string, Rect>;
    hiddenNodes: Set<string>;
}

/** Background vertical column bands representing architectural layers. */
export const LayerBands = React.memo(function LayerBands(props: LayerBandsProps) {
    const { diagram, nodeRects, hiddenNodes } = props;

    const bands = useMemo<ComputedLayerBand[]>(
        () => computeLayerBandBounds(diagram, nodeRects, hiddenNodes),
        [diagram, nodeRects, hiddenNodes],
    );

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
