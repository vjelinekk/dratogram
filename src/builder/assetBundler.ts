import fs from 'node:fs/promises';
import path from 'node:path';
import type { BundledPageAsset, Diagram } from '../model/types.js';

export interface BundledPageAssets {
  pages: Record<string, BundledPageAsset>;
  watchedFiles: string[];
}

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.css': 'text/css',
};

function inferMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function isExternalUrl(ref: string): boolean {
  return /^https?:\/\//i.test(ref) || ref.startsWith('//');
}

function isDataUri(ref: string): boolean {
  return /^data:/i.test(ref);
}

function isLocalAssetRef(rawRef: string): boolean {
  const ref = rawRef.trim();
  if (!ref || ref.startsWith('#') || ref.startsWith('//')) {
    return false;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(ref)) {
    return false;
  }
  const clean = stripQueryAndHash(ref);
  if (clean.length === 0) return false;
  if (clean.startsWith('/') && clean.replace(/^\/+/, '').length === 0) {
    return false;
  }
  return true;
}

function stripQueryAndHash(rawRef: string): string {
  return rawRef.trim().replace(/[?#].*$/, '');
}

function isPathInsideDir(candidatePath: string, baseDir: string): boolean {
  const rel = path.relative(baseDir, candidatePath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveLocalAssetPath(rawRef: string, currentDir: string, baseDir: string): string {
  const clean = stripQueryAndHash(rawRef);
  if (clean.startsWith('/')) {
    const stripped = clean.replace(/^\/+/, '');
    const absPath = path.resolve(baseDir, stripped);
    if (!isPathInsideDir(absPath, baseDir) || absPath === baseDir) {
      throw new Error(
        `Local asset path '${rawRef.trim()}' escapes base directory '${baseDir}'.`,
      );
    }
    return absPath;
  }
  return path.resolve(currentDir, clean);
}

async function readBufferOrThrow(filePath: string, kind: string): Promise<Buffer> {
  try {
    return await fs.readFile(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new Error(`Missing local ${kind} asset: ${filePath}`);
    }
    throw new Error(
      `Failed to read local ${kind} asset ${filePath}: ${(err as Error).message}`,
    );
  }
}

async function readTextOrThrow(filePath: string, kind: string): Promise<string> {
  const buf = await readBufferOrThrow(filePath, kind);
  return buf.toString('utf8');
}

async function encodeAssetAsDataUri(
  filePath: string,
  watchedSet: Set<string>,
  kind: string,
): Promise<string> {
  const buf = await readBufferOrThrow(filePath, kind);
  watchedSet.add(filePath);
  const mime = inferMimeType(filePath);
  return `data:${mime};base64,${buf.toString('base64')}`;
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

const CSS_COMMENT_OR_IMPORT_RE =
  /\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)|"([^"]*)"|'([^']*)')([^;]*);/gi;

const CSS_COMMENT_OR_URL_RE =
  /\/\*[\s\S]*?\*\/|url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi;

async function rewriteCssUrls(
  cssText: string,
  cssDir: string,
  baseDir: string,
  watchedSet: Set<string>,
): Promise<string> {
  return replaceAsync(cssText, CSS_COMMENT_OR_URL_RE, async (match) => {
    const rawRef = match[1] ?? match[2] ?? match[3];
    if (rawRef === undefined) {
      return match[0];
    }
    if (!isLocalAssetRef(rawRef)) {
      return match[0];
    }
    const assetPath = resolveLocalAssetPath(rawRef, cssDir, baseDir);
    const dataUri = await encodeAssetAsDataUri(assetPath, watchedSet, 'CSS');
    return `url(${dataUri})`;
  });
}

async function bundleCss(
  cssText: string,
  cssDir: string,
  baseDir: string,
  watchedSet: Set<string>,
  visitedCss: Set<string>,
): Promise<string> {
  const withImports = await replaceAsync(
    cssText,
    CSS_COMMENT_OR_IMPORT_RE,
    async (match) => {
      const rawRef = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
      if (rawRef === undefined) {
        return match[0];
      }
      if (!isLocalAssetRef(rawRef)) {
        return match[0];
      }

      const importedPath = resolveLocalAssetPath(rawRef, cssDir, baseDir);
      if (visitedCss.has(importedPath)) {
        return '';
      }

      visitedCss.add(importedPath);
      const importedText = await readTextOrThrow(importedPath, 'stylesheet');
      watchedSet.add(importedPath);
      const inlined = await bundleCss(
        importedText,
        path.dirname(importedPath),
        baseDir,
        watchedSet,
        visitedCss,
      );

      const mediaOrLayer = (match[6] ?? '').trim();
      if (
        mediaOrLayer &&
        !mediaOrLayer.startsWith('layer(') &&
        !mediaOrLayer.startsWith('supports(')
      ) {
        return `@media ${mediaOrLayer} {\n${inlined}\n}`;
      }
      return inlined;
    },
  );

  return rewriteCssUrls(withImports, cssDir, baseDir, watchedSet);
}

function getAttributeValue(attrs: string, name: string): string | undefined {
  const attrRe = new RegExp(
    `(?:^|[\\s/])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`,
    'i',
  );
  const match = attrRe.exec(attrs);
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3];
}

const INLINE_STYLE_TAG_RE =
  /<!--[\s\S]*?-->|<style(\b(?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/style>/gi;

const LINK_TAG_RE =
  /<!--[\s\S]*?-->|<link\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;

const STYLE_ATTR_RE =
  /<!--[\s\S]*?-->|((?:^|[\s/])style\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;

const IMG_TAG_RE =
  /<!--[\s\S]*?-->|<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;

async function bundleHtml(
  html: string,
  htmlDir: string,
  baseDir: string,
  watchedSet: Set<string>,
): Promise<string> {
  // 1. Rewrite inline <style>...</style> blocks before replacing <link> tags
  let output = await replaceAsync(html, INLINE_STYLE_TAG_RE, async (match) => {
    const attrs = match[1];
    const cssBody = match[2];
    if (attrs === undefined || cssBody === undefined) {
      return match[0];
    }
    const bundledCss = await bundleCss(cssBody, htmlDir, baseDir, watchedSet, new Set());
    return `<style${attrs}>${bundledCss}</style>`;
  });

  // 2. Inline local <link rel="stylesheet" href="..."> tags
  output = await replaceAsync(output, LINK_TAG_RE, async (match) => {
    const attrs = match[1];
    if (attrs === undefined) {
      return match[0];
    }

    const rel = getAttributeValue(attrs, 'rel');
    if (!rel || !rel.toLowerCase().split(/\s+/).includes('stylesheet')) {
      return match[0];
    }

    const href = getAttributeValue(attrs, 'href');
    if (!href || !isLocalAssetRef(href)) {
      return match[0];
    }

    const cssPath = resolveLocalAssetPath(href, htmlDir, baseDir);
    const cssText = await readTextOrThrow(cssPath, 'stylesheet');
    watchedSet.add(cssPath);

    const visitedCss = new Set<string>([cssPath]);
    const bundledCss = await bundleCss(
      cssText,
      path.dirname(cssPath),
      baseDir,
      watchedSet,
      visitedCss,
    );
    return `<style>\n${bundledCss}\n</style>`;
  });

  // 3. Rewrite url(...) in inline style="..." attributes
  output = await replaceAsync(output, STYLE_ATTR_RE, async (match) => {
    const prefix = match[1];
    if (prefix === undefined) {
      return match[0];
    }
    if (match[2] !== undefined) {
      const rewritten = await rewriteCssUrls(match[2], htmlDir, baseDir, watchedSet);
      return `${prefix}"${rewritten}"`;
    }
    if (match[3] !== undefined) {
      const rewritten = await rewriteCssUrls(match[3], htmlDir, baseDir, watchedSet);
      return `${prefix}'${rewritten}'`;
    }
    return match[0];
  });

  // 4. Inline local <img src="..."> tags as base64 data URIs
  output = await replaceAsync(output, IMG_TAG_RE, async (match) => {
    const attrs = match[1];
    if (attrs === undefined) {
      return match[0];
    }

    const srcAttrRe =
      /((?:^|[\s/])src\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i;
    const srcMatch = srcAttrRe.exec(attrs);
    if (!srcMatch) {
      return match[0];
    }

    const rawSrc = srcMatch[2] ?? srcMatch[3] ?? srcMatch[4] ?? '';
    if (!isLocalAssetRef(rawSrc)) {
      return match[0];
    }

    const imgPath = resolveLocalAssetPath(rawSrc, htmlDir, baseDir);
    const dataUri = await encodeAssetAsDataUri(imgPath, watchedSet, 'image');
    const updatedAttrs =
      attrs.slice(0, srcMatch.index) +
      `${srcMatch[1]}"${dataUri}"` +
      attrs.slice(srcMatch.index + srcMatch[0].length);
    return `<img${updatedAttrs}>`;
  });

  return output;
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
    if (page.source.type === 'html') {
      const bundled = await bundleHtml(
        page.source.content,
        resolvedBaseDir,
        resolvedBaseDir,
        watchedSet,
      );
      pages[page.id] = { kind: 'html', content: bundled };
    } else if (page.source.type === 'src') {
      const trimmedPath = page.source.path.trim();
      if (trimmedPath.length === 0) {
        throw new Error(`Page '${page.id}' has an empty 'src' source path.`);
      }
      if (isExternalUrl(trimmedPath)) {
        throw new Error(
          `Page '${page.id}' cannot bundle external 'src' URL offline: ${page.source.path}`,
        );
      }
      const htmlPath = resolveLocalAssetPath(trimmedPath, resolvedBaseDir, resolvedBaseDir);
      const rawHtml = await readTextOrThrow(htmlPath, 'page HTML');
      watchedSet.add(htmlPath);
      const bundled = await bundleHtml(
        rawHtml,
        path.dirname(htmlPath),
        resolvedBaseDir,
        watchedSet,
      );
      pages[page.id] = { kind: 'html', content: bundled };
    } else if (page.source.type === 'image') {
      const trimmedPath = page.source.path.trim();
      if (trimmedPath.length === 0) {
        throw new Error(`Page '${page.id}' has an empty 'image' source path.`);
      }
      if (isDataUri(trimmedPath) || isExternalUrl(trimmedPath)) {
        pages[page.id] = { kind: 'image', content: page.source.path };
        continue;
      }
      const imgPath = resolveLocalAssetPath(trimmedPath, resolvedBaseDir, resolvedBaseDir);
      const dataUri = await encodeAssetAsDataUri(imgPath, watchedSet, 'page image');
      pages[page.id] = { kind: 'image', content: dataUri };
    }
  }

  return {
    pages,
    watchedFiles: Array.from(watchedSet),
  };
}
