import type {
    Edge,
    EdgeDirection,
    EdgeEndpoint,
    EdgeStyle,
    StatusKind,
    ViewportPreset,
    Visibility,
} from '../model/types.js';
import { DslSyntaxError, type SpanToken, type TokenKind, tokenizeWithSpans } from './lexer.js';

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

const VALID_STATUSES = new Set<StatusKind>([
    'unchanged',
    'changed',
    'new',
    'proposed',
    'removed',
    'reference',
]);

const VALID_VIEWPORTS = new Set<ViewportPreset>(['desktop', 'tablet', 'mobile']);

export const CLASS_KEYWORDS = new Map<string, string | undefined>([
    ['Class', undefined],
    ['Interface', 'interface'],
    ['Trait', 'trait'],
    ['Enum', 'enum'],
]);

export const CLASS_ATTRS = new Set([
    'kind',
    'layer',
    'status',
    'color',
    'file',
    'namespace',
    'note',
]);
export const METHOD_ATTRS = new Set(['id', 'status', 'tag', 'note']);
export const PAGE_ATTRS = new Set(['route', 'layer', 'status', 'color', 'viewport', 'note']);
export const EDGE_ATTRS = new Set(['id', 'style', 'direction', 'kind', 'status', 'color', 'label']);
export const GROUP_ATTRS = new Set(['color']);
export const LAYER_ATTRS = new Set(['color']);

export function isArrowToken(tok: SpanToken): boolean {
    return tok.kind === 'arrow' || tok.kind === 'dashedArrow' || tok.kind === 'biArrow';
}

export function validateStatus(value: string, tok: SpanToken): StatusKind {
    if (!VALID_STATUSES.has(value as StatusKind)) {
        throw new DslSyntaxError(`Invalid status '${value}'`, tok.line, tok.col);
    }
    return value as StatusKind;
}

export function validateViewport(value: string, tok: SpanToken): ViewportPreset {
    if (!VALID_VIEWPORTS.has(value as ViewportPreset)) {
        throw new DslSyntaxError(`Invalid viewport '${value}'`, tok.line, tok.col);
    }
    return value as ViewportPreset;
}

export function validateColor(attr: ParsedAttr): string {
    const { value, token } = attr;
    if (token.kind === 'color') {
        return value;
    }
    if (token.kind === 'string' && value.trim().length > 0) {
        return value;
    }
    throw new DslSyntaxError(`Invalid color '${value}'`, token.line, token.col);
}

/** Reconstruct type/parameter text while preserving spacing and collapsing multiline gaps. */
export function joinTokens(tokens: SpanToken[], source: string): string {
    if (tokens.length === 0) return '';
    let out = source.slice(tokens[0].start, tokens[0].end);
    for (let i = 1; i < tokens.length; i++) {
        const prev = tokens[i - 1];
        const curr = tokens[i];
        const gap = source.slice(prev.end, curr.start);
        if (gap.length > 0) {
            const multilineOrComment =
                gap.includes('\n') || gap.includes('\r') || gap.includes('//');
            if (multilineOrComment) {
                const omitSpace =
                    prev.value === '(' ||
                    prev.value === '<' ||
                    prev.value === '[' ||
                    curr.value === ')' ||
                    curr.value === '>' ||
                    curr.value === ']' ||
                    curr.value === ',';
                if (!omitSpace) {
                    out += ' ';
                }
            } else {
                out += ' ';
            }
        }
        out += source.slice(curr.start, curr.end);
    }
    return out;
}

/** Resolve a raw `Node` or `Node.member` reference against declared node IDs. */
export function resolveEndpoint(rawRef: string, knownNodeIds: Set<string>): EdgeEndpoint {
    if (knownNodeIds.has(rawRef)) {
        return { nodeId: rawRef };
    }
    let bestPrefix: string | undefined;
    for (const nodeId of knownNodeIds) {
        if (rawRef.startsWith(`${nodeId}.`) && (!bestPrefix || nodeId.length > bestPrefix.length)) {
            bestPrefix = nodeId;
        }
    }
    if (bestPrefix !== undefined) {
        return {
            nodeId: bestPrefix,
            memberId: rawRef.slice(bestPrefix.length + 1),
        };
    }
    const lastDot = rawRef.lastIndexOf('.');
    if (lastDot > 0) {
        return {
            nodeId: rawRef.slice(0, lastDot),
            memberId: rawRef.slice(lastDot + 1),
        };
    }
    return { nodeId: rawRef };
}

/** Convert pending parsed edges into resolved `Edge` objects using declared node IDs. */
export function buildEdges(pendingEdges: PendingEdge[], knownNodeIds: Set<string>): Edge[] {
    return pendingEdges.map((pending) => {
        const edge: Edge = {
            from: resolveEndpoint(pending.rawFrom, knownNodeIds),
            to: resolveEndpoint(pending.rawTo, knownNodeIds),
            style: pending.style,
            direction: pending.direction,
        };
        if (pending.id !== undefined) edge.id = pending.id;
        if (pending.kind !== undefined) edge.kind = pending.kind;
        if (pending.label !== undefined) edge.label = pending.label;
        if (pending.status !== undefined) edge.status = pending.status;
        if (pending.color !== undefined) edge.color = pending.color;
        return edge;
    });
}

/** Stateful token cursor providing attribute, visibility, and type-token parsing primitives. */
export class TokenCursor {
    readonly tokens: SpanToken[];
    readonly source: string;
    private pos = 0;

    constructor(source: string) {
        this.source = source;
        this.tokens = tokenizeWithSpans(source);
    }

    peek(offset = 0): SpanToken {
        return this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1];
    }

    advance(): SpanToken {
        const tok = this.peek();
        if (this.pos < this.tokens.length - 1) {
            this.pos += 1;
        }
        return tok;
    }

    prev(): SpanToken {
        return this.tokens[this.pos - 1];
    }

    check(kind: TokenKind, value?: string): boolean {
        const tok = this.peek();
        if (tok.kind !== kind) return false;
        return value === undefined || tok.value === value;
    }

    expect(kind: TokenKind, message: string): SpanToken {
        const tok = this.peek();
        if (tok.kind !== kind) {
            throw new DslSyntaxError(message, tok.line, tok.col);
        }
        return this.advance();
    }

    expectIdent(message: string): SpanToken {
        return this.expect('ident', message);
    }

    expectString(message: string): SpanToken {
        return this.expect('string', message);
    }

    consumeVisibility(): Visibility {
        const tok = this.peek();
        if (tok.kind === 'plus') {
            this.advance();
            return '+';
        }
        if (tok.kind === 'minus') {
            this.advance();
            return '-';
        }
        if (tok.kind === 'hash') {
            this.advance();
            return '#';
        }
        if (tok.kind === 'tilde') {
            this.advance();
            return '~';
        }
        // Split hex-like protected names (e.g. `#facade`) into `#` visibility + `facade` ident.
        if (tok.kind === 'color' && tok.value.length > 1 && /^[\p{L}_$]/u.test(tok.value[1])) {
            this.tokens[this.pos] = {
                kind: 'ident',
                value: tok.value.slice(1),
                line: tok.line,
                col: tok.col + 1,
                start: tok.start + 1,
                end: tok.end,
            };
            return '#';
        }
        return '';
    }

    parseAttributes(allowedKeys: Set<string>, context: string): AttrMap {
        const lbracket = this.expect('lbracket', `Expected '[' to start ${context} attributes`);
        const attrs: AttrMap = Object.create(null);

        while (!this.check('rbracket')) {
            if (this.check('eof')) {
                throw new DslSyntaxError(
                    `Unclosed '[' in ${context} attributes`,
                    lbracket.line,
                    lbracket.col,
                );
            }
            const keyTok = this.expectIdent(`Expected attribute name in ${context}`);
            if (!allowedKeys.has(keyTok.value)) {
                throw new DslSyntaxError(
                    `Unknown attribute '${keyTok.value}' in ${context}`,
                    keyTok.line,
                    keyTok.col,
                );
            }
            this.expect('colon', `Expected ':' after attribute '${keyTok.value}'`);
            const valTok = this.peek();
            if (
                valTok.kind !== 'string' &&
                valTok.kind !== 'color' &&
                valTok.kind !== 'ident' &&
                valTok.kind !== 'number'
            ) {
                throw new DslSyntaxError(
                    `Expected value for attribute '${keyTok.value}'`,
                    valTok.line,
                    valTok.col,
                );
            }
            this.advance();
            attrs[keyTok.value] = { value: valTok.value, token: valTok };

            if (this.check('comma')) {
                this.advance();
            } else if (!this.check('rbracket')) {
                const next = this.peek();
                throw new DslSyntaxError(
                    "Expected ',' or ']' in attribute list",
                    next.line,
                    next.col,
                );
            }
        }

        this.advance();
        return attrs;
    }

    /** Detect trailing `[key: value, ...]` method attributes without swallowing `Item[]` or `[T, U]`. */
    startsMethodAttributeBlock(hasTypePrefix: boolean): boolean {
        if (!this.check('lbracket')) return false;
        const second = this.peek(1);
        const third = this.peek(2);
        if (second.kind !== 'ident' || third.kind !== 'colon') {
            return false;
        }
        if (!hasTypePrefix && !METHOD_ATTRS.has(second.value)) {
            return false;
        }

        let depth = 0;
        let braceDepth = 0;
        for (let offset = 0; ; offset++) {
            const tok = this.peek(offset);
            if (tok.kind === 'eof' || (tok.kind === 'rbrace' && braceDepth === 0 && depth <= 1)) {
                return true;
            }
            if (tok.kind === 'lbrace') braceDepth += 1;
            else if (tok.kind === 'rbrace') braceDepth = Math.max(0, braceDepth - 1);
            else if (tok.kind === 'lbracket') depth += 1;
            else if (tok.kind === 'rbracket') {
                depth -= 1;
                if (depth === 0) {
                    if (offset === 1) return false;
                    const after = this.peek(offset + 1);
                    return after.kind === 'eof' || after.kind === 'rbrace' || after.line > tok.line;
                }
            }
        }
    }

    parseTypeTokens(stopOnAttrs: boolean): SpanToken[] {
        const collected: SpanToken[] = [];
        let angleDepth = 0;
        let parenDepth = 0;
        let bracketDepth = 0;
        let braceDepth = 0;

        while (true) {
            const tok = this.peek();
            const atTopDepth =
                angleDepth === 0 && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0;

            if (tok.kind === 'eof') break;
            if (atTopDepth && tok.kind === 'rbrace') break;
            if (
                atTopDepth &&
                collected.length > 0 &&
                tok.line > collected[collected.length - 1].line
            )
                break;
            if (
                atTopDepth &&
                stopOnAttrs &&
                tok.kind === 'lbracket' &&
                this.startsMethodAttributeBlock(collected.length > 0)
            )
                break;

            this.advance();
            collected.push(tok);

            if (tok.kind === 'symbol' && tok.value === '<') angleDepth += 1;
            else if (tok.kind === 'symbol' && tok.value === '>')
                angleDepth = Math.max(0, angleDepth - 1);
            else if (tok.kind === 'lparen') parenDepth += 1;
            else if (tok.kind === 'rparen') parenDepth = Math.max(0, parenDepth - 1);
            else if (tok.kind === 'lbracket') bracketDepth += 1;
            else if (tok.kind === 'rbracket') bracketDepth = Math.max(0, bracketDepth - 1);
            else if (tok.kind === 'lbrace') braceDepth += 1;
            else if (tok.kind === 'rbrace') braceDepth = Math.max(0, braceDepth - 1);
        }

        return collected;
    }

    parseMethodParamTokens(
        methodName: string,
        lparen: SpanToken,
    ): { paramTokens: SpanToken[]; rparen: SpanToken } {
        const paramTokens: SpanToken[] = [];
        let parenDepth = 1;
        let braceDepth = 0;
        let rparen = lparen;

        while (parenDepth > 0) {
            const tok = this.peek();
            if (tok.kind === 'eof' || (tok.kind === 'rbrace' && braceDepth === 0)) {
                throw new DslSyntaxError(
                    `Unclosed '(' in method '${methodName}'`,
                    lparen.line,
                    lparen.col,
                );
            }
            this.advance();
            if (tok.kind === 'lparen') {
                parenDepth += 1;
            } else if (tok.kind === 'rparen') {
                parenDepth -= 1;
                if (parenDepth === 0) {
                    rparen = tok;
                    break;
                }
            } else if (tok.kind === 'lbrace') {
                braceDepth += 1;
            } else if (tok.kind === 'rbrace') {
                braceDepth -= 1;
            }
            paramTokens.push(tok);
        }

        return { paramTokens, rparen };
    }
}
