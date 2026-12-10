import { STATUS_COLORS_DARK, STATUS_COLORS_LIGHT } from '../../../src/core/model/status.js';
import type { StatusKind } from '../../../src/core/model/types.js';

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function resolveSwatchColor(token: string, darkMode: boolean): string | null {
    const trimmed = token.trim();
    const palette = darkMode ? STATUS_COLORS_DARK : STATUS_COLORS_LIGHT;
    if (Object.hasOwn(palette, trimmed)) {
        return palette[trimmed as StatusKind];
    }
    if (HEX_COLOR_RE.test(trimmed)) {
        return trimmed;
    }
    return null;
}

function escapeHtml(raw: string): string {
    return raw
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatInlineText(escapedText: string): string {
    return escapedText
        .replace(/\*\*(\S(?:(?!\*\*).)*?\S|\S)\*\*/g, '<strong>$1</strong>')
        .replace(/(?<!\*)\*([^\s*](?:[^*]*?[^\s*])?)\*(?!\*)/g, '<em>$1</em>');
}

interface RenderedInlineLine {
    html: string;
    firstSwatchColor: string | null;
}

function renderInlineMarkdown(
    rawLine: string,
    darkMode: boolean,
    inlineSwatches: boolean,
): RenderedInlineLine {
    const codePattern = /`([^`\n]+)`/g;
    let result = '';
    let lastIndex = 0;
    let firstSwatchColor: string | null = null;
    let match: RegExpExecArray | null;

    while ((match = codePattern.exec(rawLine)) !== null) {
        if (match.index > lastIndex) {
            result += formatInlineText(escapeHtml(rawLine.slice(lastIndex, match.index)));
        }
        const rawCode = match[1];
        const swatchColor = resolveSwatchColor(rawCode, darkMode);
        if (swatchColor && firstSwatchColor === null) {
            firstSwatchColor = swatchColor;
        }
        if (swatchColor && inlineSwatches) {
            result += `<code class="dg-md-code-swatch" style="border-color:${swatchColor}"><span class="dg-md-swatch-inline" style="background-color:${swatchColor}" aria-hidden="true"></span>${escapeHtml(rawCode)}</code>`;
        } else if (swatchColor) {
            result += `<code class="dg-md-code-swatch" style="border-color:${swatchColor}">${escapeHtml(rawCode)}</code>`;
        } else {
            result += `<code>${escapeHtml(rawCode)}</code>`;
        }
        lastIndex = match.index + match[0].length;
    }

    if (lastIndex < rawLine.length) {
        result += formatInlineText(escapeHtml(rawLine.slice(lastIndex)));
    }

    return { html: result, firstSwatchColor };
}

function renderListHtml(items: Array<{ html: string; swatchColor: string | null }>): string {
    const hasAnySwatch = items.some((item) => item.swatchColor !== null);
    const rendered = items
        .map((item) => {
            if (item.swatchColor) {
                return `<li class="dg-md-swatch-item"><span class="dg-md-swatch" style="background-color:${item.swatchColor}" aria-hidden="true"></span><span>${item.html}</span></li>`;
            }
            if (hasAnySwatch) {
                return `<li class="dg-md-swatch-item"><span class="dg-md-bullet-dot" aria-hidden="true"></span><span>${item.html}</span></li>`;
            }
            return `<li>${item.html}</li>`;
        })
        .join('');

    return hasAnySwatch ? `<ul class="dg-md-swatch-list">${rendered}</ul>` : `<ul>${rendered}</ul>`;
}

/** Render a small markdown subset with XSS escaping and status/hex legend swatches. */
export function renderNoteMarkdown(md: string, darkMode = true): string {
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    const blocks: string[] = [];
    let listItems: Array<{ html: string; swatchColor: string | null }> = [];
    let paragraphLines: string[] = [];

    const flushList = (): void => {
        if (listItems.length > 0) {
            blocks.push(renderListHtml(listItems));
            listItems = [];
        }
    };

    const flushParagraph = (): void => {
        if (paragraphLines.length > 0) {
            blocks.push(`<p>${paragraphLines.join('<br />')}</p>`);
            paragraphLines = [];
        }
    };

    for (const line of lines) {
        const bulletMatch = /^\s*[-*]\s+(.*)$/.exec(line);
        if (bulletMatch) {
            flushParagraph();
            const rendered = renderInlineMarkdown(bulletMatch[1], darkMode, false);
            listItems.push({ html: rendered.html, swatchColor: rendered.firstSwatchColor });
            continue;
        }

        if (line.trim().length === 0) {
            flushList();
            flushParagraph();
            continue;
        }

        flushList();
        paragraphLines.push(renderInlineMarkdown(line, darkMode, true).html);
    }

    flushList();
    flushParagraph();

    return blocks.join('');
}
