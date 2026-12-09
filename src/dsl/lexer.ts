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

const HEX_COLOR_RE =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\p{L}\p{N}_$])/uy;
const NUMBER_RE = /[0-9]+(?:\.[0-9]+)?/y;
const IDENT_RE =
  /[\p{L}_$](?:[\p{L}\p{N}_$]|-(?=[\p{L}\p{N}_$])|\.(?=[\p{L}_$]))*/uy;

const SINGLE_CHAR_TOKENS: Record<string, TokenKind> = {
  '{': 'lbrace',
  '}': 'rbrace',
  '[': 'lbracket',
  ']': 'rbracket',
  '(': 'lparen',
  ')': 'rparen',
  ':': 'colon',
  ',': 'comma',
  '+': 'plus',
  '-': 'minus',
  '~': 'tilde',
};

const TYPE_SYMBOL_CHARS = new Set(['<', '>', '?', '|', '&', '=', '*', '\\', ';', '/', '.']);

const ESCAPE_MAP: Record<string, string> = {
  n: '\n',
  r: '\r',
  t: '\t',
  '\\': '\\',
  '"': '"',
  "'": "'",
};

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

  return lines
    .map((line) => (line.trim().length === 0 ? '' : line.slice(minIndent)))
    .join('\n');
}

/** Lex `.dg` source into span-annotated tokens including a trailing `eof` token. */
export function tokenizeWithSpans(source: string): SpanToken[] {
  const tokens: SpanToken[] = [];
  let pos = 0;
  let line = 1;
  let col = 1;

  const advanceChars = (count: number): void => {
    for (let i = 0; i < count && pos < source.length; i++) {
      const ch = source[pos];
      if (ch === '\r') {
        pos += source[pos + 1] === '\n' ? 2 : 1;
        line += 1;
        col = 1;
      } else if (ch === '\n') {
        pos += 1;
        line += 1;
        col = 1;
      } else {
        pos += 1;
        col += 1;
      }
    }
  };

  const skipLineComment = (): void => {
    while (pos < source.length && source[pos] !== '\n' && source[pos] !== '\r') {
      pos += 1;
      col += 1;
    }
  };

  const readTripleString = (): SpanToken => {
    const startPos = pos;
    const startLine = line;
    const startCol = col;
    advanceChars(3);

    let raw = '';
    while (pos < source.length) {
      if (source.startsWith("\\'''", pos)) {
        raw += "'''";
        advanceChars(4);
        continue;
      }
      if (source.startsWith("'''", pos)) {
        advanceChars(3);
        return {
          kind: 'string',
          value: dedentTripleString(raw),
          line: startLine,
          col: startCol,
          start: startPos,
          end: pos,
        };
      }
      const ch = source[pos];
      raw += ch === '\r' ? '\n' : ch;
      advanceChars(1);
    }

    throw new DslSyntaxError('Unterminated triple-quoted string', startLine, startCol);
  };

  const readQuotedString = (): SpanToken => {
    const quote = source[pos];
    const startPos = pos;
    const startLine = line;
    const startCol = col;
    advanceChars(1);

    let value = '';
    while (pos < source.length) {
      const ch = source[pos];
      if (ch === '\n' || ch === '\r') {
        throw new DslSyntaxError('Unterminated string literal', startLine, startCol);
      }
      if (ch === quote) {
        advanceChars(1);
        return {
          kind: 'string',
          value,
          line: startLine,
          col: startCol,
          start: startPos,
          end: pos,
        };
      }
      if (ch === '\\') {
        advanceChars(1);
        if (pos >= source.length || source[pos] === '\n' || source[pos] === '\r') {
          throw new DslSyntaxError('Unterminated string literal', startLine, startCol);
        }
        const esc = source[pos];
        advanceChars(1);
        value += ESCAPE_MAP[esc] ?? esc;
        continue;
      }
      value += ch;
      advanceChars(1);
    }

    throw new DslSyntaxError('Unterminated string literal', startLine, startCol);
  };

  while (pos < source.length) {
    const ch = source[pos];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      advanceChars(1);
      continue;
    }

    if (ch === '/' && source[pos + 1] === '/') {
      skipLineComment();
      continue;
    }

    if (source.startsWith("'''", pos)) {
      tokens.push(readTripleString());
      continue;
    }

    if (ch === '"' || ch === "'") {
      tokens.push(readQuotedString());
      continue;
    }

    const startPos = pos;
    const startLine = line;
    const startCol = col;

    if (source.startsWith('..>', pos)) {
      advanceChars(3);
      tokens.push({ kind: 'dashedArrow', value: '..>', line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }
    if (source.startsWith('-->', pos)) {
      advanceChars(3);
      tokens.push({ kind: 'biArrow', value: '-->', line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }
    if (source.startsWith('->', pos)) {
      advanceChars(2);
      tokens.push({ kind: 'arrow', value: '->', line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }
    if (source.startsWith('=>', pos)) {
      advanceChars(2);
      tokens.push({ kind: 'fatArrow', value: '=>', line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }
    if (source.startsWith('...', pos)) {
      advanceChars(3);
      tokens.push({ kind: 'symbol', value: '...', line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }

    const singleKind = SINGLE_CHAR_TOKENS[ch];
    if (singleKind !== undefined) {
      advanceChars(1);
      tokens.push({ kind: singleKind, value: ch, line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }

    if (ch === '#') {
      HEX_COLOR_RE.lastIndex = pos;
      const colorMatch = HEX_COLOR_RE.exec(source);
      if (colorMatch) {
        advanceChars(colorMatch[0].length);
        tokens.push({ kind: 'color', value: colorMatch[0], line: startLine, col: startCol, start: startPos, end: pos });
      } else {
        advanceChars(1);
        tokens.push({ kind: 'hash', value: '#', line: startLine, col: startCol, start: startPos, end: pos });
      }
      continue;
    }

    NUMBER_RE.lastIndex = pos;
    const numMatch = NUMBER_RE.exec(source);
    if (numMatch) {
      advanceChars(numMatch[0].length);
      tokens.push({ kind: 'number', value: numMatch[0], line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }

    IDENT_RE.lastIndex = pos;
    const identMatch = IDENT_RE.exec(source);
    if (identMatch) {
      advanceChars(identMatch[0].length);
      tokens.push({ kind: 'ident', value: identMatch[0], line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }

    if (TYPE_SYMBOL_CHARS.has(ch)) {
      advanceChars(1);
      tokens.push({ kind: 'symbol', value: ch, line: startLine, col: startCol, start: startPos, end: pos });
      continue;
    }

    throw new DslSyntaxError(`Unexpected character '${ch}'`, startLine, startCol);
  }

  tokens.push({ kind: 'eof', value: '', line, col, start: pos, end: pos });
  return tokens;
}

/** Lex `.dg` source into public tokens (without the internal `eof` sentinel). */
export function tokenize(source: string): Token[] {
  return tokenizeWithSpans(source)
    .filter((tok) => tok.kind !== 'eof')
    .map(({ kind, value, line, col }) => ({ kind, value, line, col }));
}
