import fsp from 'node:fs/promises';
import path from 'node:path';
import { classifyAssetRef, transformCssRefs, transformHtmlRefs } from '../../core/assets/index.js';
import type { BundledPageAsset, Diagram, PageNode } from '../../core/model/index.js';
import { MIME_TYPES } from '../constants.js';
import { resolveLocalAssetPathOrThrow } from '../io/localPath.js';
import type { BundledPageAssets } from '../types.js';

function inferMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    return MIME_TYPES.get(ext) ?? 'application/octet-stream';
}

async function readBufferOrThrow(filePath: string, kind: string): Promise<Buffer> {
    try {
        return await fsp.readFile(filePath);
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
            throw new Error(`Missing local ${kind} asset: ${filePath}`, { cause: err });
        }
        throw new Error(
            `Failed to read local ${kind} asset ${filePath}: ${(err as Error).message}`,
            {
                cause: err,
            },
        );
    }
}

async function encodeAssetAsDataUri(
    filePath: string,
    watchedSet: Set<string>,
    kind: string,
): Promise<string> {
    const buf = await readBufferOrThrow(filePath, kind);
    watchedSet.add(filePath);
    return `data:${inferMimeType(filePath)};base64,${buf.toString('base64')}`;
}

async function bundleCss(
    cssText: string,
    cssDir: string,
    baseDir: string,
    watchedSet: Set<string>,
    visitedCss: Set<string>,
): Promise<string> {
    return transformCssRefs(cssText, {
        onImport: async (rawRef, mediaOrLayer) => {
            if (classifyAssetRef(rawRef) !== 'local') return undefined;

            const importedPath = resolveLocalAssetPathOrThrow(rawRef, cssDir, baseDir);
            if (visitedCss.has(importedPath)) return '';

            visitedCss.add(importedPath);
            const importedText = (await readBufferOrThrow(importedPath, 'stylesheet')).toString(
                'utf8',
            );
            watchedSet.add(importedPath);
            const inlined = await bundleCss(
                importedText,
                path.dirname(importedPath),
                baseDir,
                watchedSet,
                visitedCss,
            );

            if (
                mediaOrLayer &&
                !mediaOrLayer.startsWith('layer(') &&
                !mediaOrLayer.startsWith('supports(')
            ) {
                return `@media ${mediaOrLayer} {\n${inlined}\n}`;
            }
            return inlined;
        },
        onUrl: async (rawRef) => {
            if (classifyAssetRef(rawRef) !== 'local') return undefined;
            const assetPath = resolveLocalAssetPathOrThrow(rawRef, cssDir, baseDir);
            return encodeAssetAsDataUri(assetPath, watchedSet, 'CSS');
        },
    });
}

async function bundleHtml(
    html: string,
    htmlDir: string,
    baseDir: string,
    watchedSet: Set<string>,
): Promise<string> {
    return transformHtmlRefs(html, {
        onStyleBlock: (cssBody) => bundleCss(cssBody, htmlDir, baseDir, watchedSet, new Set()),
        onStylesheetLink: async (href) => {
            if (classifyAssetRef(href) !== 'local') return undefined;
            const cssPath = resolveLocalAssetPathOrThrow(href, htmlDir, baseDir);
            const cssText = (await readBufferOrThrow(cssPath, 'stylesheet')).toString('utf8');
            watchedSet.add(cssPath);
            const bundledCss = await bundleCss(
                cssText,
                path.dirname(cssPath),
                baseDir,
                watchedSet,
                new Set<string>([cssPath]),
            );
            return `<style>\n${bundledCss}\n</style>`;
        },
        onInlineStyle: (styleBody) =>
            transformCssRefs(styleBody, {
                onImport: async () => undefined,
                onUrl: async (rawRef) => {
                    if (classifyAssetRef(rawRef) !== 'local') return undefined;
                    const assetPath = resolveLocalAssetPathOrThrow(rawRef, htmlDir, baseDir);
                    return encodeAssetAsDataUri(assetPath, watchedSet, 'CSS');
                },
            }),
        onImageSrc: async (rawSrc) => {
            if (classifyAssetRef(rawSrc) !== 'local') return undefined;
            const imgPath = resolveLocalAssetPathOrThrow(rawSrc, htmlDir, baseDir);
            return encodeAssetAsDataUri(imgPath, watchedSet, 'image');
        },
    });
}

async function bundleSinglePage(
    page: PageNode,
    resolvedBaseDir: string,
    watchedSet: Set<string>,
): Promise<BundledPageAsset> {
    if (page.source.type === 'html') {
        const bundled = await bundleHtml(
            page.source.content,
            resolvedBaseDir,
            resolvedBaseDir,
            watchedSet,
        );
        return { kind: 'html', content: bundled };
    }

    if (page.source.type === 'src') {
        const trimmedPath = page.source.path.trim();
        if (trimmedPath.length === 0) {
            throw new Error(`Page '${page.id}' has an empty 'src' source path.`);
        }
        if (classifyAssetRef(trimmedPath) === 'external') {
            throw new Error(
                `Page '${page.id}' cannot bundle external 'src' URL offline: ${page.source.path}`,
            );
        }
        const htmlPath = resolveLocalAssetPathOrThrow(
            trimmedPath,
            resolvedBaseDir,
            resolvedBaseDir,
        );
        const rawHtml = (await readBufferOrThrow(htmlPath, 'page HTML')).toString('utf8');
        watchedSet.add(htmlPath);
        const bundled = await bundleHtml(
            rawHtml,
            path.dirname(htmlPath),
            resolvedBaseDir,
            watchedSet,
        );
        return { kind: 'html', content: bundled };
    }

    const trimmedPath = page.source.path.trim();
    if (trimmedPath.length === 0) {
        throw new Error(`Page '${page.id}' has an empty 'image' source path.`);
    }
    const refKind = classifyAssetRef(trimmedPath);
    if (refKind === 'data' || refKind === 'external') {
        return { kind: 'image', content: page.source.path };
    }
    const imgPath = resolveLocalAssetPathOrThrow(trimmedPath, resolvedBaseDir, resolvedBaseDir);
    const dataUri = await encodeAssetAsDataUri(imgPath, watchedSet, 'page image');
    return { kind: 'image', content: dataUri };
}

/**
 * Resolves and bundles local assets referenced by diagram pages into self-contained
 * HTML strings and base64 data URIs, returning all watched file paths deduplicated.
 */
export async function bundlePageAssets(
    diagram: Diagram,
    baseDir: string,
): Promise<BundledPageAssets> {
    const resolvedBaseDir = path.resolve(baseDir);
    const pages: Record<string, BundledPageAsset> = {};
    const watchedSet = new Set<string>();

    for (const page of diagram.pages) {
        pages[page.id] = await bundleSinglePage(page, resolvedBaseDir, watchedSet);
    }

    return {
        pages,
        watchedFiles: Array.from(watchedSet),
    };
}
