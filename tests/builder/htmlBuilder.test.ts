import { describe, expect, it } from 'vitest';
import { createEmptyLayout } from '../../src/core/layout/schema.js';
import { buildStandaloneHtml, escapeJsonForHtmlScript } from '../../src/node/htmlBuilder.js';
import type { ViewerPayload } from '../../src/node/htmlBuilder.js';

describe('htmlBuilder', () => {
    it('escapes HTML-significant characters and line separators in escapeJsonForHtmlScript', () => {
        const raw = {
            xss: '</script><script>alert(1)</script>',
            comment: '<!-- comment -->',
            amp: 'a & b',
            separators: 'line1\u2028line2\u2029line3',
        };

        const escaped = escapeJsonForHtmlScript(raw);

        expect(escaped).not.toMatch(/<\/script/i);
        expect(escaped).not.toContain('<!--');
        expect(escaped).not.toContain('<');
        expect(escaped).not.toContain('>');
        expect(escaped).not.toContain('&');
        expect(escaped).not.toContain('\u2028');
        expect(escaped).not.toContain('\u2029');
        expect(escaped).toContain('\\u003c');
        expect(escaped).toContain('\\u003e');
        expect(escaped).toContain('\\u0026');
        expect(escaped).toContain('\\u2028');
        expect(escaped).toContain('\\u2029');
        expect(JSON.parse(escaped)).toEqual(raw);
    });

    it('safely embeds </script> and <!-- inside page html and class note with exact roundtrip (Review Focus #1)', () => {
        const dangerousHtml = '<div></script><script>alert(1)</script><!-- comment -->$&$$</div>';
        const dangerousNote = 'See </script> and <!-- comment --> and a & b';

        const payload: ViewerPayload = {
            diagram: {
                kind: 'pages',
                title: 'Orders & <Checkout> "v1"',
                classes: [
                    {
                        id: 'OrderService',
                        title: 'OrderService',
                        status: 'changed',
                        props: [],
                        methods: [],
                        note: dangerousNote,
                    },
                ],
                pages: [
                    {
                        id: 'checkout',
                        title: 'Checkout',
                        status: 'new',
                        viewport: 'desktop',
                        source: { type: 'html', content: dangerousHtml },
                    },
                ],
                edges: [],
                groups: [],
                notes: [],
            },
            layout: createEmptyLayout(),
            newNodesByView: { default: ['checkout'] },
            assets: {
                checkout: {
                    kind: 'html',
                    content: dangerousHtml,
                },
            },
            suggestedLayoutFilename: 'orders.dratogram.layout.json',
        };

        const templateHtml = [
            '<!doctype html>',
            '<html>',
            '<head><meta charset="utf-8"><title>Drátogram</title></head>',
            '<body><div id="root"></div><!--DRATOGRAM_PAYLOAD--></body>',
            '</html>',
        ].join('\n');

        const output = buildStandaloneHtml({ payload, templateHtml });

        expect(output).toContain('<title>Orders &amp; &lt;Checkout&gt; &quot;v1&quot;</title>');
        expect(output).not.toContain('<!--DRATOGRAM_PAYLOAD-->');

        const match = output.match(
            /<script id="dratogram-data" type="application\/json">([\s\S]*?)<\/script>/,
        );
        expect(match).not.toBeNull();
        const scriptBody = match![1];

        expect(scriptBody).not.toMatch(/<\/script/i);
        expect(scriptBody).not.toContain('<!--');

        const parsed = JSON.parse(scriptBody) as ViewerPayload;
        expect(parsed.diagram.classes[0].note).toBe(dangerousNote);
        expect(parsed.diagram.pages[0].source).toEqual({
            type: 'html',
            content: dangerousHtml,
        });
        expect(parsed.assets.checkout.content).toBe(dangerousHtml);
    });

    it('throws when templateHtml lacks the <!--DRATOGRAM_PAYLOAD--> placeholder', () => {
        const payload: ViewerPayload = {
            diagram: {
                kind: 'classes',
                title: 'Empty',
                classes: [],
                pages: [],
                edges: [],
                groups: [],
                notes: [],
            },
            layout: createEmptyLayout(),
            newNodesByView: {},
            assets: {},
            suggestedLayoutFilename: 'empty.dratogram.layout.json',
        };

        expect(() =>
            buildStandaloneHtml({
                payload,
                templateHtml: '<html><head><title>x</title></head><body></body></html>',
            }),
        ).toThrow(/DRATOGRAM_PAYLOAD/);
    });
});
