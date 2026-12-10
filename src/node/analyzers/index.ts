export { computeDiffGraph, edgeComparisonKey } from './diffGraph.js';
export type { ComputeDiffGraphOptions } from './diffGraph.js';
export { analyzeSourceFiles, generateDiffDiagram } from './gitDiff.js';
export type { GenerateDiffDiagramOptions } from './gitDiff.js';
export { graphToDiagram } from './graphToDiagram.js';
export type { GraphToDiagramOptions } from './graphToDiagram.js';
export { STANDARD_LAYERS, detectClassLayer } from './layers.js';
export { phpAnalyzer } from './php/index.js';
export {
    allocateUniqueId,
    buildQualifiedId,
    needsReturnTypeParens,
    sanitizeDslText,
    sanitizeIdentSegment,
    sanitizeQualifiedId,
    truncateParams,
} from './sanitize.js';
export type {
    AnalyzeOptions,
    AnalyzedClass,
    AnalyzedEdge,
    AnalyzedGraph,
    AnalyzedMethod,
    AnalyzedProperty,
    AnalyzerLang,
    CodeAnalyzer,
    SourceFile,
} from './types.js';
export { typeScriptAnalyzer } from './typescript/index.js';
