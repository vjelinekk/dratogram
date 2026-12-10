export { DslSyntaxError, tokenize, tokenizeWithSpans } from './lexer.js';
export type { SpanToken, Token, TokenKind } from './lexer.js';
export { parseDiagram } from './parser.js';
export { serializeDiagram } from './serializer.js';
export { validateDiagramAst } from './validateAst.js';
export type { ValidationIssue } from './validateAst.js';
