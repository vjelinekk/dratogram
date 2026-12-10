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

interface LexerState {
    readonly source: string;
    pos: number;
    line: number;
    col: number;
}

const HEX_COLOR_RE =
    /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\p{L}\p{N}_$])/uy;
const NUMBER_RE = /[0-9]+(?:\.[0-9]+)?/y;
const IDENT_RE = /[\p{L}_$](?:[\p{L}\p{N}_$]|-(?=[\p{L}\p{N}_$])|\.(?=[\p{L}_$]))*/uy;

const SINGLE_CHAR_TOKENS = new Map<string, TokenKind>([
    ['{', 'lbrace'],
    ['}', 'rbrace'],
    ['[', 'lbracket'],
    [']', 'rbracket'],
    ['(', 'lparen'],
    [')', 'rparen'],
    [':', 'colon'],
    [',', 'comma'],
    ['+', 'plus'],
    ['-', 'minus'],
    ['~', 'tilde'],
]);

const MULTI_CHAR_TOKENS: ReadonlyArray<readonly [string, TokenKind]> = [
    ['..>', 'dashedArrow'],
    ['-->', 'biArrow'],
    ['->', 'arrow'],
    ['=>', 'fatArrow'],
    ['...', 'symbol'],
];

const TYPE_SYMBOL_CHARS = new Set(['<', '>', '?', '|', '&', '=', '*', '\\', ';', '/', '.']);

const ESCAPE_MAP = new Map<string, string>([
    ['n', '\n'],
    ['r', '\r'],
    ['t', '\t'],
    ['\\', '\\'],
    ['"', '"'],
    ["'", "'"],
]);

/** Normalize line endings, trim outer single newlines, and strip common indentation. */
function dedentTripleString(raw: string): string {
    const normalized = raw.replace(/\r\n?/g, '\n');
    if (!normalized.includes('\n')) {
        return normalized;
    }
    let text = normalized.replace(/^[ \t]*\n/, '');
    const trailingBlank = /\n[ \t]*$/.exec(text);
    if (trailingBlank) {
        text = text.slice(0, trailingBlank.index);
    }

    const lines = text.split('\n');
    let minIndent = Infinity;
    for (const line of lines) {
        if (line.trim().length === 0) continue;
        const match = /^[ \t]*/.exec(line);
        const indent = match ? match[0].length : 0;
        if (indent < minIndent) {
            minIndent = indent;
        }
    }

    if (!Number.isFinite(minIndent) || minIndent === 0) {
        return lines.map((line) => (line.trim().length === 0 ? '' : line)).join('\n');
    }

    return lines.map((line) => (line.trim().length === 0 ? '' : line.slice(minIndent))).join('\n');
}

function advanceChars(state: LexerState, count: number): void {
    const { source } = state;
    for (let i = 0; i < count && state.pos < source.length; i++) {
        const ch = source[state.pos];
        if (ch === '\r') {
            state.pos += source[state.pos + 1] === '\n' ? 2 : 1;
            state.line += 1;
            state.col = 1;
        } else if (ch === '\n') {
            state.pos += 1;
            state.line += 1;
            state.col = 1;
        } else {
            state.pos += 1;
            state.col += 1;
        }
    }
}

function skipWhitespaceAndComments(state: LexerState): void {
    const { source } = state;
    while (state.pos < source.length) {
        const ch = source[state.pos];
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
            advanceChars(state, 1);
            continue;
        }
        if (ch === '/' && source[state.pos + 1] === '/') {
            while (
                state.pos < source.length &&
                source[state.pos] !== '\n' &&
                source[state.pos] !== '\r'
            ) {
                state.pos += 1;
                state.col += 1;
            }
            continue;
        }
        break;
    }
}

function readTripleString(state: LexerState): SpanToken {
    const { source } = state;
    const startPos = state.pos;
    const startLine = state.line;
    const startCol = state.col;
    advanceChars(state, 3);

    let raw = '';
    while (state.pos < source.length) {
        if (source.startsWith("\\'''", state.pos)) {
            raw += "'''";
            advanceChars(state, 4);
            continue;
        }
        if (source.startsWith("'''", state.pos)) {
            advanceChars(state, 3);
            return {
                kind: 'string',
                value: dedentTripleString(raw),
                line: startLine,
                col: startCol,
                start: startPos,
                end: state.pos,
            };
        }
        const ch = source[state.pos];
        raw += ch === '\r' ? '\n' : ch;
        advanceChars(state, 1);
    }

    throw new DslSyntaxError('Unterminated triple-quoted string', startLine, startCol);
}

function readQuotedString(state: LexerState): SpanToken {
    const { source } = state;
    const quote = source[state.pos];
    const startPos = state.pos;
    const startLine = state.line;
    const startCol = state.col;
    advanceChars(state, 1);

    let value = '';
    while (state.pos < source.length) {
        const ch = source[state.pos];
        if (ch === '\n' || ch === '\r') {
            throw new DslSyntaxError('Unterminated string literal', startLine, startCol);
        }
        if (ch === quote) {
            advanceChars(state, 1);
            return {
                kind: 'string',
                value,
                line: startLine,
                col: startCol,
                start: startPos,
                end: state.pos,
            };
        }
        if (ch === '\\') {
            advanceChars(state, 1);
            if (
                state.pos >= source.length ||
                source[state.pos] === '\n' ||
                source[state.pos] === '\r'
            ) {
                throw new DslSyntaxError('Unterminated string literal', startLine, startCol);
            }
            const esc = source[state.pos];
            advanceChars(state, 1);
            value += ESCAPE_MAP.get(esc) ?? esc;
            continue;
        }
        value += ch;
        advanceChars(state, 1);
    }

    throw new DslSyntaxError('Unterminated string literal', startLine, startCol);
}

function readOperatorToken(state: LexerState): SpanToken | undefined {
    const { source, pos: startPos, line: startLine, col: startCol } = state;
    for (const [literal, kind] of MULTI_CHAR_TOKENS) {
        if (source.startsWith(literal, startPos)) {
            advanceChars(state, literal.length);
            return {
                kind,
                value: literal,
                line: startLine,
                col: startCol,
                start: startPos,
                end: state.pos,
            };
        }
    }
    const ch = source[startPos];
    const singleKind = SINGLE_CHAR_TOKENS.get(ch);
    if (singleKind !== undefined) {
        advanceChars(state, 1);
        return {
            kind: singleKind,
            value: ch,
            line: startLine,
            col: startCol,
            start: startPos,
            end: state.pos,
        };
    }
    return undefined;
}

function readNextToken(state: LexerState): SpanToken {
    const { source, pos: startPos, line: startLine, col: startCol } = state;
    const ch = source[startPos];

    if (source.startsWith("'''", startPos)) {
        return readTripleString(state);
    }
    if (ch === '"' || ch === "'") {
        return readQuotedString(state);
    }
    const opToken = readOperatorToken(state);
    if (opToken !== undefined) {
        return opToken;
    }

    if (ch === '#') {
        HEX_COLOR_RE.lastIndex = startPos;
        const colorMatch = HEX_COLOR_RE.exec(source);
        if (colorMatch) {
            advanceChars(state, colorMatch[0].length);
            return {
                kind: 'color',
                value: colorMatch[0],
                line: startLine,
                col: startCol,
                start: startPos,
                end: state.pos,
            };
        }
        advanceChars(state, 1);
        return {
            kind: 'hash',
            value: '#',
            line: startLine,
            col: startCol,
            start: startPos,
            end: state.pos,
        };
    }

    NUMBER_RE.lastIndex = startPos;
    const numMatch = NUMBER_RE.exec(source);
    if (numMatch) {
        advanceChars(state, numMatch[0].length);
        return {
            kind: 'number',
            value: numMatch[0],
            line: startLine,
            col: startCol,
            start: startPos,
            end: state.pos,
        };
    }

    IDENT_RE.lastIndex = startPos;
    const identMatch = IDENT_RE.exec(source);
    if (identMatch) {
        advanceChars(state, identMatch[0].length);
        return {
            kind: 'ident',
            value: identMatch[0],
            line: startLine,
            col: startCol,
            start: startPos,
            end: state.pos,
        };
    }

    if (TYPE_SYMBOL_CHARS.has(ch)) {
        advanceChars(state, 1);
        return {
            kind: 'symbol',
            value: ch,
            line: startLine,
            col: startCol,
            start: startPos,
            end: state.pos,
        };
    }

    throw new DslSyntaxError(`Unexpected character '${ch}'`, startLine, startCol);
}

/** Lex `.dg` source into span-annotated tokens including a trailing `eof` token. */
export function tokenizeWithSpans(source: string): SpanToken[] {
    const tokens: SpanToken[] = [];
    const state: LexerState = { source, pos: 0, line: 1, col: 1 };

    while (true) {
        skipWhitespaceAndComments(state);
        if (state.pos >= source.length) {
            break;
        }
        tokens.push(readNextToken(state));
    }

    tokens.push({
        kind: 'eof',
        value: '',
        line: state.line,
        col: state.col,
        start: state.pos,
        end: state.pos,
    });
    return tokens;
}

/** Lex `.dg` source into public tokens (without the internal `eof` sentinel). */
export function tokenize(source: string): Token[] {
    return tokenizeWithSpans(source)
        .filter((tok) => tok.kind !== 'eof')
        .map(({ kind, value, line, col }) => ({ kind, value, line, col }));
}
