import { PAYLOAD_PLACEHOLDER } from '../constants.js';
import type { BuildStandaloneHtmlOptions } from '../types.js';

function escapeHtmlText(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Serializes a value to JSON with HTML-significant characters and Unicode line
 * separators escaped so it can be embedded safely inside an HTML <script> tag.
 */
export function escapeJsonForHtmlScript(value: unknown): string {
    const json = JSON.stringify(value) ?? 'null';
    return json
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

/**
 * Injects the serialized ViewerPayload and escaped diagram title into the
 * pre-built single-file viewer HTML template.
 */
export function buildStandaloneHtml(options: BuildStandaloneHtmlOptions): string {
    const { payload, templateHtml } = options;

    if (!templateHtml.includes(PAYLOAD_PLACEHOLDER)) {
        throw new Error(
            `Viewer template HTML is missing required ${PAYLOAD_PLACEHOLDER} placeholder`,
        );
    }

    const escapedTitle = escapeHtmlText(payload.diagram.title);
    let output = templateHtml;

    if (/<title>[\s\S]*?<\/title>/i.test(output)) {
        output = output.replace(
            /<title>[\s\S]*?<\/title>/i,
            () => `<title>${escapedTitle}</title>`,
        );
    } else if (/<\/head>/i.test(output)) {
        output = output.replace(/<\/head>/i, () => `<title>${escapedTitle}</title></head>`);
    }

    const scriptTag = `<script id="dratogram-data" type="application/json">${escapeJsonForHtmlScript(payload)}</script>`;
    return output.replace(PAYLOAD_PLACEHOLDER, () => scriptTag);
}
