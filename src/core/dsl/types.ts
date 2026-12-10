import type { EdgeDirection, EdgeStyle, StatusKind } from '../model/index.js';

export type TokenKind =
    | 'ident'
    | 'string'
    | 'color'
    | 'number'
    | 'arrow'
    | 'dashedArrow'
    | 'biArrow'
    | 'fatArrow'
    | 'lbrace'
    | 'rbrace'
    | 'lbracket'
    | 'rbracket'
    | 'lparen'
    | 'rparen'
    | 'colon'
    | 'comma'
    | 'plus'
    | 'minus'
    | 'hash'
    | 'tilde'
    | 'symbol'
    | 'eof';

export interface Token {
    kind: TokenKind;
    value: string;
    line: number;
    col: number;
}

export interface SpanToken extends Token {
    start: number;
    end: number;
}

export class DslSyntaxError extends Error {
    readonly line: number;
    readonly col: number;

    constructor(message: string, line: number, col: number) {
        super(`${message} (${line}:${col})`);
        this.name = 'DslSyntaxError';
        this.line = line;
        this.col = col;
    }
}

export interface ValidationIssue {
    severity: 'error' | 'warning';
    code: string;
    message: string;
}

export interface ParsedAttr {
    value: string;
    token: SpanToken;
}

export type AttrMap = Record<string, ParsedAttr>;

export interface PendingEdge {
    rawFrom: string;
    rawTo: string;
    style: EdgeStyle;
    direction: EdgeDirection;
    kind?: string;
    label?: string;
    status?: StatusKind;
    color?: string;
    id?: string;
}
