import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Diagram, PageNode } from '../../src/core/model/types.js';
import { bundlePageAssets } from '../../src/node/fsAssets.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dratogram-asset-bundler-'));
    tempDirs.push(dir);
    return dir;
}

function makeDiagram(pages: PageNode[]): Diagram {
    return {
        kind: 'pages',
        title: 'Test Pages',
        classes: [],
        pages,
        edges: [],
        groups: [],
        notes: [],
    };
}

afterEach(async () => {
    await Promise.all(
        tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
});

describe('bundlePageAssets', () => {
    it('recursively bundles stylesheet links, CSS @import, url(...), and img src into self-contained HTML', async () => {
        const dir = await makeTempDir();
        const mockupsDir = path.join(dir, 'mockups');
        await fs.mkdir(mockupsDir, { recursive: true });

        const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const svgContent = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>';

        const tokensPath = path.join(mockupsDir, 'tokens.css');
        const sharedCssPath = path.join(mockupsDir, 'shared.css');
        const bgPath = path.join(mockupsDir, 'bg.png');
        const logoPath = path.join(mockupsDir, 'logo.svg');
        const orderHtmlPath = path.join(mockupsDir, 'order.html');

        await fs.writeFile(tokensPath, ':root { --brand: #123456; }\n', 'utf8');
        await fs.writeFile(
            sharedCssPath,
            '@import "./tokens.css";\n.hero { background: url(./bg.png); }\n',
            'utf8',
        );
        await fs.writeFile(bgPath, pngBytes);
        await fs.writeFile(logoPath, svgContent, 'utf8');
        await fs.writeFile(
            orderHtmlPath,
            [
                '<!doctype html>',
                '<html>',
                '<head>',
                '  <link rel="stylesheet" href="./shared.css">',
                '</head>',
                '<body>',
                '  <img src="./logo.svg" alt="Logo">',
                '  <img src="./logo.svg" alt="Logo again">',
                '</body>',
                '</html>',
            ].join('\n'),
            'utf8',
        );

        const diagram = makeDiagram([
            {
                id: 'order',
                title: 'Order',
                status: 'new',
                viewport: 'desktop',
                source: { type: 'src', path: './mockups/order.html' },
            },
        ]);

        const result = await bundlePageAssets(diagram, dir);

        expect(result.pages.order).toBeDefined();
        expect(result.pages.order.kind).toBe('html');

        const html = result.pages.order.content;
        expect(html).not.toMatch(/<link\b/i);
        expect(html).toContain('<style>');
        expect(html).toContain('--brand: #123456;');
        expect(html).toContain(`data:image/png;base64,${pngBytes.toString('base64')}`);
        expect(html).toContain(
            `<img src="data:image/svg+xml;base64,${Buffer.from(svgContent, 'utf8').toString('base64')}" alt="Logo">`,
        );

        const expectedWatched = [orderHtmlPath, sharedCssPath, tokensPath, bgPath, logoPath];
        for (const file of expectedWatched) {
            expect(result.watchedFiles).toContain(file);
        }
        expect(new Set(result.watchedFiles).size).toBe(result.watchedFiles.length);
    });

    it('rewrites inline <style> and style="..." url(...) while leaving remote and data URIs untouched', async () => {
        const dir = await makeTempDir();
        const woff2Bytes = Buffer.from('wOF2-font-data', 'utf8');
        const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

        const fontPath = path.join(dir, 'inter.woff2');
        const photoPath = path.join(dir, 'photo.jpg');
        const pagePath = path.join(dir, 'inline.html');

        await fs.writeFile(fontPath, woff2Bytes);
        await fs.writeFile(photoPath, jpgBytes);
        await fs.writeFile(
            pagePath,
            [
                '<html><head><style>',
                '@font-face { font-family: Inter; src: url("./inter.woff2?v=1#iefix"); }',
                '.remote { background: url(https://example.com/bg.png); }',
                '.data { background: url(data:image/gif;base64,R0lGODlh); }',
                '.svg-ref { clip-path: url(#clip); }',
                '</style></head><body>',
                '<div style="background-image: url(\'./photo.jpg\')"></div>',
                '<img src="https://example.com/a.png">',
                '<img src="http://example.com/b.png">',
                '<img src="data:image/png;base64,AAAA">',
                '</body></html>',
            ].join('\n'),
            'utf8',
        );

        const diagram = makeDiagram([
            {
                id: 'inline',
                title: 'Inline',
                status: 'unchanged',
                viewport: 'desktop',
                source: { type: 'src', path: './inline.html' },
            },
        ]);

        const result = await bundlePageAssets(diagram, dir);
        const html = result.pages.inline.content;

        expect(html).toContain(`data:font/woff2;base64,${woff2Bytes.toString('base64')}`);
        expect(html).toContain(`url(data:image/jpeg;base64,${jpgBytes.toString('base64')})`);
        expect(html).toContain('url(https://example.com/bg.png)');
        expect(html).toContain('url(data:image/gif;base64,R0lGODlh)');
        expect(html).toContain('url(#clip)');
        expect(html).toContain('<img src="https://example.com/a.png">');
        expect(html).toContain('<img src="http://example.com/b.png">');
        expect(html).toContain('<img src="data:image/png;base64,AAAA">');
        expect(result.watchedFiles).toContain(fontPath);
        expect(result.watchedFiles).toContain(photoPath);
    });

    it('bundles image page sources as base64 data URIs and supports inline html sources', async () => {
        const dir = await makeTempDir();
        const shotBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
        const shotPath = path.join(dir, 'shot.png');
        await fs.writeFile(shotPath, shotBytes);

        const diagram = makeDiagram([
            {
                id: 'shotPage',
                title: 'Screenshot',
                status: 'reference',
                viewport: 'mobile',
                source: { type: 'image', path: './shot.png' },
            },
            {
                id: 'rawHtml',
                title: 'Raw',
                status: 'new',
                viewport: 'tablet',
                source: { type: 'html', content: '<main><h1>Hello</h1></main>' },
            },
        ]);

        const result = await bundlePageAssets(diagram, dir);

        expect(result.pages.shotPage).toEqual({
            kind: 'image',
            content: `data:image/png;base64,${shotBytes.toString('base64')}`,
        });
        expect(result.pages.rawHtml).toEqual({
            kind: 'html',
            content: '<main><h1>Hello</h1></main>',
        });
        expect(result.watchedFiles).toEqual([shotPath]);
    });

    it('handles circular CSS @import cleanly without hanging or throwing (Review Focus #2)', async () => {
        const dir = await makeTempDir();
        const aCssPath = path.join(dir, 'a.css');
        const bCssPath = path.join(dir, 'b.css');
        const pagePath = path.join(dir, 'cycle.html');

        await fs.writeFile(aCssPath, '@import "./b.css";\n.a { color: red; }\n', 'utf8');
        await fs.writeFile(bCssPath, '@import "./a.css";\n.b { color: blue; }\n', 'utf8');
        await fs.writeFile(
            pagePath,
            '<html><head><link rel="stylesheet" href="./a.css"></head><body></body></html>',
            'utf8',
        );

        const diagram = makeDiagram([
            {
                id: 'cycle',
                title: 'Cycle',
                status: 'unchanged',
                viewport: 'desktop',
                source: { type: 'src', path: './cycle.html' },
            },
        ]);

        const result = await bundlePageAssets(diagram, dir);
        const html = result.pages.cycle.content;

        expect(html).toContain('.a { color: red; }');
        expect(html).toContain('.b { color: blue; }');
        expect(result.watchedFiles).toContain(pagePath);
        expect(result.watchedFiles).toContain(aCssPath);
        expect(result.watchedFiles).toContain(bCssPath);
        expect(new Set(result.watchedFiles).size).toBe(3);
    });

    it('throws a descriptive Error containing the missing path when a local asset is missing (Review Focus #2)', async () => {
        const dir = await makeTempDir();
        const missingCssPath = path.join(dir, 'missing.css');
        const pageWithMissingCss = path.join(dir, 'page-missing-css.html');
        await fs.writeFile(
            pageWithMissingCss,
            '<html><head><link rel="stylesheet" href="./missing.css"></head></html>',
            'utf8',
        );

        await expect(
            bundlePageAssets(
                makeDiagram([
                    {
                        id: 'p1',
                        title: 'P1',
                        status: 'new',
                        viewport: 'desktop',
                        source: { type: 'src', path: './page-missing-css.html' },
                    },
                ]),
                dir,
            ),
        ).rejects.toThrow(missingCssPath);

        const missingImgPath = path.join(dir, 'missing.png');
        const pageWithMissingImg = path.join(dir, 'page-missing-img.html');
        await fs.writeFile(
            pageWithMissingImg,
            '<html><body><img src="./missing.png"></body></html>',
            'utf8',
        );

        await expect(
            bundlePageAssets(
                makeDiagram([
                    {
                        id: 'p2',
                        title: 'P2',
                        status: 'new',
                        viewport: 'desktop',
                        source: { type: 'src', path: './page-missing-img.html' },
                    },
                ]),
                dir,
            ),
        ).rejects.toThrow(missingImgPath);

        const missingPageImage = path.join(dir, 'no-such-shot.png');
        await expect(
            bundlePageAssets(
                makeDiagram([
                    {
                        id: 'p3',
                        title: 'P3',
                        status: 'new',
                        viewport: 'desktop',
                        source: { type: 'image', path: './no-such-shot.png' },
                    },
                ]),
                dir,
            ),
        ).rejects.toThrow(missingPageImage);
    });

    it('ignores data-src/data-style attributes, resolves root-relative /... assets against baseDir, and prevents baseDir escape', async () => {
        const dir = await makeTempDir();
        const mockupsDir = path.join(dir, 'mockups');
        const imgDir = path.join(dir, 'img');
        await fs.mkdir(mockupsDir, { recursive: true });
        await fs.mkdir(imgDir, { recursive: true });

        const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x02]);
        const svgText = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
        const tokensPath = path.join(dir, 'tokens.css');
        const sharedCssPath = path.join(dir, 'shared.css');
        const bgPath = path.join(imgDir, 'bg.png');
        const logoPath = path.join(imgDir, 'logo.svg');
        const pagePath = path.join(mockupsDir, 'page.html');

        await fs.writeFile(tokensPath, ':root { --root-ok: 1; }\n', 'utf8');
        await fs.writeFile(
            sharedCssPath,
            '@import "/tokens.css";\n.hero { background: url("/img/bg.png"); }\n',
            'utf8',
        );
        await fs.writeFile(bgPath, pngBytes);
        await fs.writeFile(logoPath, svgText, 'utf8');
        await fs.writeFile(
            pagePath,
            [
                '<!doctype html>',
                '<html><head><link rel="stylesheet" href="/shared.css"></head><body>',
                '  <div data-style="background: url(./missing-data-style.png)" style="background: url(\'/img/bg.png\')"></div>',
                '  <img data-src="./missing-lazy.png" src="/img/logo.svg" alt="Logo">',
                '  <img data-src="./lazy-only.png" alt="Lazy only">',
                '</body></html>',
            ].join('\n'),
            'utf8',
        );

        const result = await bundlePageAssets(
            makeDiagram([
                {
                    id: 'root_rel',
                    title: 'Root Rel',
                    status: 'unchanged',
                    viewport: 'desktop',
                    source: { type: 'src', path: './mockups/page.html' },
                },
            ]),
            dir,
        );

        const html = result.pages.root_rel.content;
        expect(html).not.toMatch(/<link\b/i);
        expect(html).toContain('--root-ok: 1;');
        expect(html).toContain(`url(data:image/png;base64,${pngBytes.toString('base64')})`);
        expect(html).toContain('data-style="background: url(./missing-data-style.png)"');
        expect(html).toContain('data-src="./missing-lazy.png"');
        expect(html).toContain(
            `<img data-src="./missing-lazy.png" src="data:image/svg+xml;base64,${Buffer.from(svgText, 'utf8').toString('base64')}" alt="Logo">`,
        );
        expect(html).toContain('<img data-src="./lazy-only.png" alt="Lazy only">');
        expect(result.watchedFiles).toEqual(
            expect.arrayContaining([pagePath, sharedCssPath, tokensPath, bgPath, logoPath]),
        );

        await expect(
            bundlePageAssets(
                makeDiagram([
                    {
                        id: 'escape',
                        title: 'Escape',
                        status: 'new',
                        viewport: 'desktop',
                        source: {
                            type: 'html',
                            content: '<link rel="stylesheet" href="/../outside.css">',
                        },
                    },
                ]),
                dir,
            ),
        ).rejects.toThrow(/escapes base directory/i);
    });

    it('passes through data: and external http(s):// on image sources and rejects external src sources', async () => {
        const dir = await makeTempDir();
        const dataUri = 'data:image/png;base64,iVBORw0KGgo=';
        const remoteImg = 'https://cdn.example.com/preview.png';

        const result = await bundlePageAssets(
            makeDiagram([
                {
                    id: 'img_data',
                    title: 'Data Image',
                    status: 'unchanged',
                    viewport: 'desktop',
                    source: { type: 'image', path: dataUri },
                },
                {
                    id: 'img_remote',
                    title: 'Remote Image',
                    status: 'unchanged',
                    viewport: 'mobile',
                    source: { type: 'image', path: remoteImg },
                },
            ]),
            dir,
        );

        expect(result.pages.img_data).toEqual({ kind: 'image', content: dataUri });
        expect(result.pages.img_remote).toEqual({ kind: 'image', content: remoteImg });
        expect(result.watchedFiles).toEqual([]);

        await expect(
            bundlePageAssets(
                makeDiagram([
                    {
                        id: 'ext_src',
                        title: 'External Src',
                        status: 'new',
                        viewport: 'desktop',
                        source: { type: 'src', path: 'https://example.com/page.html' },
                    },
                ]),
                dir,
            ),
        ).rejects.toThrow(/cannot bundle external 'src' url offline/i);
    });
});
