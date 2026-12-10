export { computeInitialLayout, placeNewNodes } from './autoLayout.js';
export { NOTE_DEFAULT_WIDTH } from './constants.js';
export { mergeLayout } from './merge.js';
export {
    createEmptyLayout,
    createEmptyView,
    parseLayoutJson,
    serializeLayoutJson,
    setSafeProp,
} from './schema.js';
export { estimateNodeSize, estimateNoteSize } from './sizing.js';
export type { MergeResult, NodeDimensions } from './types.js';
