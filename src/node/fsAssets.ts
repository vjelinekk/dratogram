import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
    classifyAssetRef,
    scanCssRefs,
    scanHtmlRefs,
    stripQueryAndHash,
    transformCssRefs,
    transformHtmlRefs,
} from '../core/assets/scanHtmlCssRefs.js';
import { type ValidationIssue, validateDiagramAst } from '../core/dsl/validateAst.js';
import type { BundledPageAsset, Diagram, PageNode } from '../core/model/types.js';

export type { ValidationIssue };

export interface ValidateOptions {
    baseDir?: string;
}

export interface BundledPageAssets {
    pages: Record<string, BundledPageAsset>;
    watchedFiles: string[];
}

const MIME_TYPES = new Map<string, string>([
    ['.png', 'image/png'],
    ['.jpg', 'image/jpeg'],
    ['.jpeg', 'image/jpeg'],
    ['.webp', 'image/webp'],
    ['.gif', 'image/gif'],
    ['.svg', 'image/svg+xml'],
    ['.ico', 'image/x-icon'],
    ['.woff2', 'font/woff2'],
    ['.woff', 'font/woff'],
    ['.ttf', 'font/ttf'],
    ['.otf', 'font/otf'],
    ['.eot', 'application/vnd.ms-fontobject'],
    ['.css', 'text/css'],
]);

function inferMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    return MIME_TYPES.get(ext) ?? 'application/octet-stream';
}

function isPathInsideDir(candidatePath: string, baseDir: string): boolean {
    const rel = path.relative(baseDir, candidatePath);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveLocalPath(
    rawRef: string,
    currentDir: string,
    rootBaseDir: string,
): { absPath: string; escapesBase: boolean } {
    const clean = stripQueryAndHash(rawRef);
    if (clean.startsWith('/')) {
        const stripped = clean.replace(/^\/+/, '');
        const absPath = path.resolve(rootBaseDir, stripped);
        const escapesBase = !isPathInsideDir(absPath, rootBaseDir) || absPath === rootBaseDir;
        return { absPath, escapesBase };
    }
    return { absPath: path.resolve(currentDir, clean), escapesBase: false };
}

function resolveLocalAssetPathOrThrow(rawRef: string, currentDir: string, baseDir: string): string {
    const { absPath, escapesBase } = resolveLocalPath(rawRef, currentDir, baseDir);
    if (escapesBase) {
        throw new Error(`Local asset path '${rawRef.trim()}' escapes base directory '${baseDir}'.`);
    }
    return absPath;
}

function fileExists(filePath: string): boolean {
    try {
        return fs.statSync(filePath).isFile();
    } catch {
        return false;
    }
}

function checkAssetRefOnDisk(
    rawRef: string,
    pageId: string,
    currentDir: string,
    rootBaseDir: string,
    isCss: boolean,
    visitedCss: Set<string>,
    issues: ValidationIssue[],
    reportExternal: boolean,
): void {
    const trimmed = rawRef.trim();
    const refKind = classifyAssetRef(trimmed);
    if (refKind === 'ignore' || refKind === 'data') return;

    if (refKind === 'external') {
        if (reportExternal) {
            issues.push({
                severity: 'warning',
                code: 'external-url',
                message: `Page '${pageId}' references external URL '${trimmed}' which requires network access.`,
            });
        }
        return;
    }

    const { absPath, escapesBase } = resolveLocalPath(trimmed, currentDir, rootBaseDir);
    if (escapesBase) {
        issues.push({
            severity: 'error',
            code: 'missing-asset',
            message: `Page '${pageId}' references local asset '${trimmed}' that escapes base directory '${rootBaseDir}'.`,
        });
        return;
    }
    if (!fileExists(absPath)) {
        issues.push({
            severity: 'error',
            code: 'missing-asset',
            message: `Page '${pageId}' references missing local asset '${trimmed}' (resolved to '${absPath}').`,
        });
        return;
    }

    if (isCss) {
        let canonical: string;
        try {
            canonical = fs.realpathSync(absPath);
        } catch {
            canonical = absPath;
        }
        if (visitedCss.has(canonical)) return;
        visitedCss.add(canonical);

        const cssContent = fs.readFileSync(absPath, 'utf8');
        validateCssRefsOnDisk(
            cssContent,
            pageId,
            path.dirname(absPath),
            rootBaseDir,
            visitedCss,
            issues,
            true,
        );
    }
}

function validateCssRefsOnDisk(
    cssText: string,
    pageId: string,
    currentDir: string,
    rootBaseDir: string,
    visitedCss: Set<string>,
    issues: ValidationIssue[],
    reportExternal: boolean,
): void {
    const { imports, urls } = scanCssRefs(cssText);
    for (const imp of imports) {
        checkAssetRefOnDisk(
            imp,
            pageId,
            currentDir,
            rootBaseDir,
            true,
            visitedCss,
            issues,
            reportExternal,
        );
    }
    for (const url of urls) {
        checkAssetRefOnDisk(
            url,
            pageId,
            currentDir,
            rootBaseDir,
            false,
            visitedCss,
            issues,
            reportExternal,
        );
    }
}

function validateHtmlRefsOnDisk(
    htmlText: string,
    pageId: string,
    currentDir: string,
    rootBaseDir: string,
    visitedCss: Set<string>,
    issues: ValidationIssue[],
    reportExternal: boolean,
): void {
    const scanned = scanHtmlRefs(htmlText);
    for (const link of scanned.links) {
        checkAssetRefOnDisk(
            link.href,
            pageId,
            currentDir,
            rootBaseDir,
            link.isStylesheet,
            visitedCss,
            issues,
            reportExternal,
        );
    }
    for (const imgSrc of scanned.images) {
        checkAssetRefOnDisk(
            imgSrc,
            pageId,
            currentDir,
            rootBaseDir,
            false,
            visitedCss,
            issues,
            reportExternal,
        );
    }
    for (const cssBody of [...scanned.styleBlocks, ...scanned.inlineStyles]) {
        validateCssRefsOnDisk(
            cssBody,
            pageId,
            currentDir,
            rootBaseDir,
            visitedCss,
            issues,
            reportExternal,
        );
    }
}

function validatePageOnDisk(
    page: PageNode,
    resolvedBaseDir: string,
    issues: ValidationIssue[],
): void {
    const src = page.source;
    if (!src) return;

    if (src.type === 'html') {
        if (src.content.trim().length > 0) {
            validateHtmlRefsOnDisk(
                src.content,
                page.id,
                resolvedBaseDir,
                resolvedBaseDir,
                new Set<string>(),
                issues,
                false,
            );
        }
        return;
    }

    if (src.type !== 'src' && src.type !== 'image') return;
    const trimmedPath = src.path.trim();
    if (trimmedPath.length === 0) return;

    const refKind = classifyAssetRef(trimmedPath);
    if (refKind === 'external' || (src.type === 'image' && refKind === 'data')) {
        return;
    }

    const { absPath, escapesBase } = resolveLocalPath(
        trimmedPath,
        resolvedBaseDir,
        resolvedBaseDir,
    );
    if (escapesBase) {
        issues.push({
            severity: 'error',
            code: 'missing-asset',
            message: `Page '${page.id}' references ${src.type} file '${trimmedPath}' that escapes base directory '${resolvedBaseDir}'.`,
        });
        return;
    }
    if (!fileExists(absPath)) {
        issues.push({
            severity: 'error',
            code: 'missing-asset',
            message: `Page '${page.id}' references missing ${src.type} file '${trimmedPath}' (resolved to '${absPath}').`,
        });
        return;
    }

    if (src.type === 'src') {
        const htmlContent = fs.readFileSync(absPath, 'utf8');
        validateHtmlRefsOnDisk(
            htmlContent,
            page.id,
            path.dirname(absPath),
            resolvedBaseDir,
            new Set<string>(),
            issues,
            true,
        );
    }
}

/** Validate a parsed `Diagram` AST and optionally verify local page assets on disk. */
export function validateDiagram(diagram: Diagram, options?: ValidateOptions): ValidationIssue[] {
    const issues = validateDiagramAst(diagram);
    if (options?.baseDir) {
        const resolvedBaseDir = path.resolve(options.baseDir);
        for (const page of diagram.pages) {
            validatePageOnDisk(page, resolvedBaseDir, issues);
        }
    }
    return issues;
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
