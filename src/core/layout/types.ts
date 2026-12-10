import type { LayoutFile, Point } from '../model/index.js';

export interface NodeDimensions {
    width: number;
    height: number;
}

export interface SubgraphLayoutResult {
    positions: Record<string, Point>;
    bounds: { minX: number; minY: number; maxRight: number; maxBottom: number } | null;
}

export interface MergeResult {
    layout: LayoutFile;
    newNodesByView: Record<string, string[]>;
}
