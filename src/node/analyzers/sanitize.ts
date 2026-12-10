import { DEFAULT_PARAM_MAX_LENGTH } from './constants.js';

const IDENT_START_RE = /^[\p{L}_$]/u;
const NON_IDENT_CHARS_RE = /[^\p{L}\p{N}_$]/gu;
const LEADING_ATTR_TUPLE_RE = /^\[(?:id|status|tag|note)\s*:/;
const TUPLE_LABEL_PREFIX_RE =
    /^(?:[\p{L}_$](?:[\p{L}\p{N}_$]|-(?=[\p{L}\p{N}_$])|\.(?=[\p{L}_$]))*)\s*:/u;

function hasTopLevelTrailingLabeledTuple(typeText: string): boolean {
    let parenDepth = 0;
    let braceDepth = 0;
    let angleDepth = 0;
    let bracketDepth = 0;
    let topBracketStart = -1;
    let quote: '"' | "'" | null = null;
    let escaped = false;

    for (let i = 0; i < typeText.length; i += 1) {
        const ch = typeText[i];
        if (quote !== null) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === quote) quote = null;
            continue;
        }

        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }

        if (topBracketStart !== -1) {
            if (ch === '[') {
                bracketDepth += 1;
            } else if (ch === ']') {
                bracketDepth -= 1;
                if (bracketDepth === 0) {
                    if (i === typeText.length - 1 && topBracketStart > 0) {
                        const inner = typeText.slice(topBracketStart + 1, i).trimStart();
                        if (TUPLE_LABEL_PREFIX_RE.test(inner)) {
                            return true;
                        }
                    }
                    topBracketStart = -1;
                }
            }
            continue;
        }

        if (ch === '(') parenDepth += 1;
        else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
        else if (ch === '{') braceDepth += 1;
        else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
        else if (ch === '<') angleDepth += 1;
        else if (ch === '>' && typeText[i - 1] !== '=') angleDepth = Math.max(0, angleDepth - 1);
        else if (ch === '[') {
            if (parenDepth === 0 && braceDepth === 0 && angleDepth === 0 && bracketDepth === 0) {
                topBracketStart = i;
            }
            bracketDepth += 1;
        } else if (ch === ']') {
            bracketDepth = Math.max(0, bracketDepth - 1);
        }
    }

    return false;
}

/** Return true if a return type would collide with `.dg` attribute tuple syntax unless parenthesized. */
export function needsReturnTypeParens(returnType: string): boolean {
    return LEADING_ATTR_TUPLE_RE.test(returnType) || hasTopLevelTrailingLabeledTuple(returnType);
}

/** Allocate a deterministic unique ID using `_2`, `_3`, ... suffixes on collision. */
export function allocateUniqueId(base: string, used: Set<string>): string {
    if (!used.has(base)) {
        used.add(base);
        return base;
    }
    let ordinal = 2;
    while (used.has(`${base}_${ordinal}`)) {
        ordinal += 1;
    }
    const unique = `${base}_${ordinal}`;
    used.add(unique);
    return unique;
}

/** Normalize a single segment into a valid `.dg` identifier (starts with letter, `_`, or `$`). */
export function sanitizeIdentSegment(raw: string): string {
    const replaced = raw.trim().replace(NON_IDENT_CHARS_RE, '_');
    if (replaced.length === 0) return '_';
    return IDENT_START_RE.test(replaced) ? replaced : `_${replaced}`;
}

/** Normalize a dot-separated `.dg` identifier so every segment is valid. */
export function sanitizeQualifiedId(raw: string): string {
    const segments = raw
        .split('.')
        .map((seg) => seg.trim())
        .filter((seg) => seg.length > 0);
    if (segments.length === 0) return '_';
    return segments.map(sanitizeIdentSegment).join('.');
}

/** Build a deterministic qualified `.dg` ID from a namespace/directory path and short name. */
export function buildQualifiedId(namespaceOrDir: string, shortName: string): string {
    const normalized = namespaceOrDir.replace(/\\/g, '/').trim();
    const dirSegments = normalized
        .split(/[/\\.]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== '.' && s !== '..');
    const allSegments = [...dirSegments, shortName];
    return allSegments.map(sanitizeIdentSegment).join('.');
}

/** Collapse whitespace and neutralize characters that `.dg` lexer rejects inside type strings. */
export function sanitizeDslText(raw: string): string {
    const collapsed = raw.replace(/\s+/g, ' ').trim();
    if (collapsed.length === 0) return '';

    let out = '';
    let quote: '"' | "'" | null = null;
    let escaped = false;

    for (let i = 0; i < collapsed.length; i++) {
        const ch = collapsed[i];
        if (quote !== null) {
            out += ch;
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === quote) {
                quote = null;
            }
            continue;
        }

        if (ch === '"' || ch === "'") {
            quote = ch;
            out += ch;
            continue;
        }

        if (ch === '`') {
            out += "'";
            continue;
        }

        if (ch === '/' && collapsed[i + 1] === '/') {
            out += '/ /';
            i += 1;
            continue;
        }

        if (ch === '@' || ch === '!' || ch === '^' || ch === '%') {
            continue;
        }

        out += ch;
    }

    return out.replace(/\s+/g, ' ').trim();
}

function splitTopLevelParams(params: string): string[] {
    const parts: string[] = [];
    let start = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    let braceDepth = 0;
    let angleDepth = 0;
    let quote: '"' | "'" | null = null;
    let escaped = false;

    for (let i = 0; i < params.length; i++) {
        const ch = params[i];
        if (quote !== null) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === quote) quote = null;
            continue;
        }

        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }

        if (ch === '(') parenDepth += 1;
        else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
        else if (ch === '[') bracketDepth += 1;
        else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
        else if (ch === '{') braceDepth += 1;
        else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
        else if (ch === '<') angleDepth += 1;
        else if (ch === '>' && params[i - 1] !== '=') angleDepth = Math.max(0, angleDepth - 1);
        else if (
            ch === ',' &&
            parenDepth === 0 &&
            bracketDepth === 0 &&
            braceDepth === 0 &&
            angleDepth === 0
        ) {
            const slice = params.slice(start, i).trim();
            if (slice.length > 0) parts.push(slice);
            start = i + 1;
        }
    }

    const tail = params.slice(start).trim();
    if (tail.length > 0) parts.push(tail);
    return parts;
}

/**
 * Truncate parameter list strings exceeding `maxLen` cleanly on parameter or
 * balanced-delimiter boundaries while keeping valid `.dg` method syntax.
 */
export function truncateParams(params: string, maxLen = DEFAULT_PARAM_MAX_LENGTH): string {
    const clean = params.trim();
    if (clean.length <= maxLen) return clean;

    const parts = splitTopLevelParams(clean);
    if (parts.length > 1) {
        const kept: string[] = [];
        for (const part of parts) {
            const candidate =
                kept.length === 0 ? `${part}, ...` : `${kept.join(', ')}, ${part}, ...`;
            if (candidate.length <= maxLen) {
                kept.push(part);
            } else {
                break;
            }
        }
        if (kept.length > 0) {
            return `${kept.join(', ')}, ...`;
        }
    }

    const first = parts[0] ?? clean;
    const limit = Math.max(3, maxLen - 3);
    const stack: string[] = [];
    let quote: '"' | "'" | null = null;
    let escaped = false;
    let lastSafeEnd = 0;

    for (let i = 0; i < Math.min(first.length, limit); i++) {
        const ch = first[i];
        if (quote !== null) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === quote) quote = null;
            if (quote === null && stack.length === 0) {
                lastSafeEnd = i + 1;
            }
            continue;
        }

        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }

        if (ch === '(' || ch === '[' || ch === '{' || ch === '<') {
            stack.push(ch);
            continue;
        }

        if (ch === ')' || ch === ']' || ch === '}' || (ch === '>' && first[i - 1] !== '=')) {
            if (stack.length > 0) stack.pop();
            if (stack.length === 0) lastSafeEnd = i + 1;
            continue;
        }

        if (stack.length === 0 && ch !== '\\') {
            lastSafeEnd = i + 1;
        }
    }

    if (lastSafeEnd === 0) {
        return '...';
    }

    const rawPrefix = first.slice(0, lastSafeEnd);
    const colonMatch = /^([^:]+:\s*)$/.exec(rawPrefix);
    const prefix = colonMatch ? colonMatch[1] : rawPrefix.trimEnd();
    if (prefix.length === 0 || prefix.length + 3 > maxLen) {
        return `${rawPrefix.slice(0, limit).trimEnd()}...`;
    }
    return `${prefix}...`;
}
