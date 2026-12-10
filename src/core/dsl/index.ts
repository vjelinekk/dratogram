export { tokenize, tokenizeWithSpans } from './lexer.js';
export { parseDiagram } from './parser.js';
export { serializeDiagram } from './serializer.js';
export { DslSyntaxError } from './types.js';
export type { SpanToken, Token, TokenKind, ValidationIssue } from './types.js';
export { validateDiagramAst } from './validateAst.js';
