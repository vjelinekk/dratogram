import type { DetailLevel, EdgeMode } from '../model/index.js';

export const NOTE_DEFAULT_WIDTH = 250;
export const NODE_VERTICAL_SPACING = 84;
export const BASE_LAYER_SPACING = 180;
export const MAX_LAYER_SPACING = 260;

export const PLACEMENT_GAP = 120;
export const NOTE_VERTICAL_GAP = 32;

export const UNLAYERED_COL_ID = '__unlayered__';
export const LAYERED_START_X = 64;
export const LAYERED_START_Y = 96;
export const LAYERED_GROUP_ROW_GAP = 132;

export const DETAIL_LEVELS = new Set<DetailLevel>(['all', 'methods', 'classes']);
export const EDGE_MODES = new Set<EdgeMode>(['all', 'focus', 'none']);
