export type AssetRefKind = 'external' | 'data' | 'ignore' | 'local';

export interface HtmlAttrMatch {
    prefix: string;
    value: string;
    index: number;
    length: number;
}

export interface ScannedHtmlLink {
    href: string;
    hasStylesheetRel: boolean;
    isStylesheet: boolean;
}

export interface ScannedHtmlRefs {
    links: ScannedHtmlLink[];
    images: string[];
    styleBlocks: string[];
    inlineStyles: string[];
}

export interface ScannedCssRefs {
    imports: string[];
    urls: string[];
}

export interface CssTransformHandlers {
    onImport: (rawRef: string, mediaOrLayer: string) => Promise<string | undefined>;
    onUrl: (rawRef: string) => Promise<string | undefined>;
}

export interface HtmlTransformHandlers {
    onStyleBlock: (cssBody: string) => Promise<string>;
    onStylesheetLink: (href: string) => Promise<string | undefined>;
    onInlineStyle: (styleBody: string) => Promise<string>;
    onImageSrc: (rawSrc: string) => Promise<string | undefined>;
}

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g;

const INLINE_STYLE_TAG_RE =
    /<!--[\s\S]*?-->|<style(\b(?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/style>/gi;
const LINK_TAG_RE = /<!--[\s\S]*?-->|<link\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const IMG_TAG_RE = /<!--[\s\S]*?-->|<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const INLINE_STYLE_ATTR_RE = /<!--[\s\S]*?-->|((?:^|[\s/])style\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;

const CSS_URL_PATTERN = 'url\\(\\s*(?:"([^"]*)"|\'([^\']*)\'|([^)\\s"\']+))\\s*\\)';
const CSS_IMPORT_CORE = `@import\\s+(?:${CSS_URL_PATTERN}|"([^"]*)"|'([^']*)')([^;]*)`;

const CSS_COMMENT_OR_IMPORT_RE = new RegExp(`\\/\\*[\\s\\S]*?\\*\\/|${CSS_IMPORT_CORE};`, 'gi');
const CSS_COMMENT_OR_IMPORT_SCAN_RE = new RegExp(
    `\\/\\*[\\s\\S]*?\\*\\/|${CSS_IMPORT_CORE};?`,
    'gi',
);
const CSS_COMMENT_OR_URL_RE = new RegExp(`\\/\\*[\\s\\S]*?\\*\\/|${CSS_URL_PATTERN}`, 'gi');

/** Strip `<!-- ... -->` comments from HTML text. */
export function stripHtmlComments(html: string): string {
    return html.replace(HTML_COMMENT_RE, '');
}

/** Strip `/* ... *\/` comments from CSS text. */
export function stripCssComments(css: string): string {
    return css.replace(CSS_COMMENT_RE, '');
}

/** Trim an asset reference and strip any trailing `?query` or `#hash` fragment. */
export function stripQueryAndHash(rawRef: string): string {
    const trimmed = rawRef.trim();
    const idx = trimmed.search(/[?#]/);
    return idx === -1 ? trimmed : trimmed.slice(0, idx);
}

/** Classify a raw HTML/CSS reference into external, data URI, ignored, or local asset. */
export function classifyAssetRef(rawRef: string): AssetRefKind {
    const trimmed = rawRef.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
        return 'ignore';
    }
    if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) {
        return 'external';
    }
    if (/^data:/i.test(trimmed)) {
        return 'data';
    }
    if (/^(?:mailto|tel|blob|javascript):/i.test(trimmed)) {
        return 'ignore';
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
        return 'ignore';
    }
    const clean = stripQueryAndHash(trimmed);
    if (clean.length === 0) {
        return 'ignore';
    }
    if (clean.startsWith('/') && clean.replace(/^\/+/, '').length === 0) {
        return 'ignore';
    }
    return 'local';
}

/**
 * Match an HTML attribute inside a tag's attribute string using a `(?:^|[\s/])`
 * boundary so `data-*` attributes such as `data-src` or `data-style` are ignored.
 */
export function matchHtmlAttribute(attrs: string, attrName: string): HtmlAttrMatch | undefined {
    const pattern = new RegExp(
        `((?:^|[\\s/])${attrName}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\x60]+))`,
        'i',
    );
    const match = pattern.exec(attrs);
    if (!match) return undefined;
    return {
        prefix: match[1],
        value: match[2] ?? match[3] ?? match[4] ?? '',
        index: match.index,
        length: match[0].length,
    };
}

/** Extract an HTML attribute value from a tag's attribute string, or `undefined` if absent. */
export function getHtmlAttribute(attrs: string, attrName: string): string | undefined {
    return matchHtmlAttribute(attrs, attrName)?.value;
}

/** Scan CSS text for `@import` targets and `url(...)` references, ignoring CSS comments. */
export function scanCssRefs(css: string): ScannedCssRefs {
    const imports: string[] = [];
    const urls: string[] = [];

    CSS_COMMENT_OR_IMPORT_SCAN_RE.lastIndex = 0;
    const withoutImports = css.replace(
        CSS_COMMENT_OR_IMPORT_SCAN_RE,
        (full, u1?: string, u2?: string, u3?: string, s1?: string, s2?: string) => {
            const target = u1 ?? u2 ?? u3 ?? s1 ?? s2;
            if (target === undefined) {
                return full.startsWith('/*') ? ' ' : full;
            }
            imports.push(target);
            return ' ';
        },
    );

    CSS_COMMENT_OR_URL_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = CSS_COMMENT_OR_URL_RE.exec(withoutImports)) !== null) {
        const target = match[1] ?? match[2] ?? match[3];
        if (target !== undefined) {
            urls.push(target);
        }
    }

    return { imports, urls };
}

/** Scan HTML text for `<link>`, `<img>`, `<style>` blocks, and inline `style="..."` bodies. */
export function scanHtmlRefs(html: string): ScannedHtmlRefs {
    const withoutComments = stripHtmlComments(html);
    const links: ScannedHtmlLink[] = [];
    const images: string[] = [];
    const styleBlocks: string[] = [];
    const inlineStyles: string[] = [];

    LINK_TAG_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LINK_TAG_RE.exec(withoutComments)) !== null) {
        const attrs = match[1];
        if (attrs === undefined) continue;
        const href = getHtmlAttribute(attrs, 'href');
        if (href === undefined) continue;
        const rel = getHtmlAttribute(attrs, 'rel') ?? '';
        const relTokens = rel.toLowerCase().split(/\s+/).filter(Boolean);
        const hasStylesheetRel = relTokens.includes('stylesheet');
        const isStylesheet =
            hasStylesheetRel || stripQueryAndHash(href).toLowerCase().endsWith('.css');
        links.push({ href, hasStylesheetRel, isStylesheet });
    }

    IMG_TAG_RE.lastIndex = 0;
    while ((match = IMG_TAG_RE.exec(withoutComments)) !== null) {
        const attrs = match[1];
        if (attrs === undefined) continue;
        const src = getHtmlAttribute(attrs, 'src');
        if (src !== undefined) images.push(src);
    }

    INLINE_STYLE_TAG_RE.lastIndex = 0;
    while ((match = INLINE_STYLE_TAG_RE.exec(withoutComments)) !== null) {
        if (match[2] !== undefined) styleBlocks.push(match[2]);
    }

    INLINE_STYLE_ATTR_RE.lastIndex = 0;
    while ((match = INLINE_STYLE_ATTR_RE.exec(withoutComments)) !== null) {
        if (match[1] === undefined) continue;
        inlineStyles.push(match[2] ?? match[3] ?? '');
    }

    return { links, images, styleBlocks, inlineStyles };
}

async function replaceAsync(
    input: string,
    pattern: RegExp,
    replacer: (match: RegExpExecArray) => Promise<string>,
): Promise<string> {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    const re = new RegExp(pattern.source, flags);
    let out = '';
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = re.exec(input)) !== null) {
        out += input.slice(lastIndex, match.index);
        out += await replacer(match);
        lastIndex = match.index + match[0].length;
        if (match[0].length === 0) {
            re.lastIndex += 1;
        }
    }

    out += input.slice(lastIndex);
    return out;
}

/** Rewrite `@import` rules and `url(...)` references in CSS while preserving CSS comments. */
export async function transformCssRefs(
    cssText: string,
    handlers: CssTransformHandlers,
): Promise<string> {
    const withImports = await replaceAsync(cssText, CSS_COMMENT_OR_IMPORT_RE, async (match) => {
        const rawRef = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
        if (rawRef === undefined) return match[0];
        const replacement = await handlers.onImport(rawRef, (match[6] ?? '').trim());
        return replacement ?? match[0];
    });

    return replaceAsync(withImports, CSS_COMMENT_OR_URL_RE, async (match) => {
        const rawRef = match[1] ?? match[2] ?? match[3];
        if (rawRef === undefined) return match[0];
        const replacement = await handlers.onUrl(rawRef);
        return replacement !== undefined ? `url(${replacement})` : match[0];
    });
}

/** Rewrite `<style>`, `<link rel="stylesheet">`, `style="..."`, and `<img src>` in HTML. */
export async function transformHtmlRefs(
    html: string,
    handlers: HtmlTransformHandlers,
): Promise<string> {
    let output = await replaceAsync(html, INLINE_STYLE_TAG_RE, async (match) => {
        const attrs = match[1];
        const cssBody = match[2];
        if (attrs === undefined || cssBody === undefined) return match[0];
        const transformed = await handlers.onStyleBlock(cssBody);
        return `<style${attrs}>${transformed}</style>`;
    });

    output = await replaceAsync(output, LINK_TAG_RE, async (match) => {
        const attrs = match[1];
        if (attrs === undefined) return match[0];
        const rel = getHtmlAttribute(attrs, 'rel');
        if (!rel || !rel.toLowerCase().split(/\s+/).includes('stylesheet')) return match[0];
        const href = getHtmlAttribute(attrs, 'href');
        if (!href) return match[0];
        return (await handlers.onStylesheetLink(href)) ?? match[0];
    });

    output = await replaceAsync(output, INLINE_STYLE_ATTR_RE, async (match) => {
        const prefix = match[1];
        if (prefix === undefined) return match[0];
        if (match[2] !== undefined) {
            return `${prefix}"${await handlers.onInlineStyle(match[2])}"`;
        }
        if (match[3] !== undefined) {
            return `${prefix}'${await handlers.onInlineStyle(match[3])}'`;
        }
        return match[0];
    });

    return replaceAsync(output, IMG_TAG_RE, async (match) => {
        const attrs = match[1];
        if (attrs === undefined) return match[0];
        const srcMatch = matchHtmlAttribute(attrs, 'src');
        if (!srcMatch) return match[0];
        const newSrc = await handlers.onImageSrc(srcMatch.value);
        if (newSrc === undefined) return match[0];
        const updatedAttrs =
            attrs.slice(0, srcMatch.index) +
            `${srcMatch.prefix}"${newSrc}"` +
            attrs.slice(srcMatch.index + srcMatch.length);
        return `<img${updatedAttrs}>`;
    });
}
