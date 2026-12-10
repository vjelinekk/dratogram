import fs from 'node:fs';
import path from 'node:path';
import { formatEndpoint } from '../model/edgeKey.js';
import type { ClassNode, Diagram, EdgeEndpoint, PageNode } from '../model/types.js';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface ValidateOptions {
  baseDir?: string;
}

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const LINK_TAG_RE = /<link\b([^>]*)>/gi;
const IMG_TAG_RE = /<img\b([^>]*)>/gi;
const STYLE_TAG_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const INLINE_STYLE_ATTR_RE = /(?:^|[\s/])style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSS_IMPORT_RE =
  /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)|"([^"]*)"|'([^']*)')[^;]*;?/gi;
const CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi;

function isExternalUrl(ref: string): boolean {
  return /^https?:\/\//i.test(ref) || ref.startsWith('//');
}

function isDataUri(ref: string): boolean {
  return /^data:/i.test(ref);
}

function isIgnoredRef(ref: string): boolean {
  return ref.length === 0 || ref.startsWith('#') || /^(?:data|blob|mailto|tel|javascript):/i.test(ref);
}

function stripQueryAndHash(ref: string): string {
  const idx = ref.search(/[?#]/);
  return idx === -1 ? ref : ref.slice(0, idx);
}

function isPathInsideDir(candidatePath: string, baseDir: string): boolean {
  const rel = path.relative(baseDir, candidatePath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveLocalPath(
  ref: string,
  currentDir: string,
  rootBaseDir: string,
): { absPath: string; escapesBase: boolean } {
  const clean = stripQueryAndHash(ref);
  if (clean.startsWith('/')) {
    const stripped = clean.replace(/^\/+/, '');
    const absPath = path.resolve(rootBaseDir, stripped);
    const escapesBase = !isPathInsideDir(absPath, rootBaseDir) || absPath === rootBaseDir;
    return { absPath, escapesBase };
  }
  return { absPath: path.resolve(currentDir, clean), escapesBase: false };
}

function fileExists(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function extractHtmlAttr(attrs: string, attrName: string): string | undefined {
  const pattern = new RegExp(
    `(?:^|[\\s/])${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`,
    'i',
  );
  const match = pattern.exec(attrs);
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3] ?? '';
}

function checkAssetRef(
  rawRef: string,
  pageId: string,
  currentDir: string | undefined,
  rootBaseDir: string | undefined,
  isCss: boolean,
  visitedCss: Set<string>,
  issues: ValidationIssue[],
): void {
  const trimmed = rawRef.trim();
  if (isIgnoredRef(trimmed)) return;

  if (isExternalUrl(trimmed)) {
    issues.push({
      severity: 'warning',
      code: 'external-url',
      message: `Page '${pageId}' references external URL '${trimmed}' which requires network access.`,
    });
    return;
  }

  if (!currentDir || !rootBaseDir) return;

  const clean = stripQueryAndHash(trimmed);
  if (clean.length === 0) return;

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
    let canonical = absPath;
    try {
      canonical = fs.realpathSync(absPath);
    } catch {
      canonical = absPath;
    }
    if (visitedCss.has(canonical)) return;
    visitedCss.add(canonical);

    const cssContent = fs.readFileSync(absPath, 'utf8');
    scanCssContent(cssContent, pageId, path.dirname(absPath), rootBaseDir, visitedCss, issues);
  }
}

function scanCssContent(
  css: string,
  pageId: string,
  currentDir: string | undefined,
  rootBaseDir: string | undefined,
  visitedCss: Set<string>,
  issues: ValidationIssue[],
): void {
  const withoutComments = css.replace(CSS_COMMENT_RE, '');

  const withoutImports = withoutComments.replace(
    CSS_IMPORT_RE,
    (_full, u1?: string, u2?: string, u3?: string, s1?: string, s2?: string) => {
      const target = u1 ?? u2 ?? u3 ?? s1 ?? s2;
      if (target !== undefined) {
        checkAssetRef(target, pageId, currentDir, rootBaseDir, true, visitedCss, issues);
      }
      return '';
    },
  );

  CSS_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSS_URL_RE.exec(withoutImports)) !== null) {
    const target = match[1] ?? match[2] ?? match[3];
    if (target !== undefined) {
      checkAssetRef(target, pageId, currentDir, rootBaseDir, false, visitedCss, issues);
    }
  }
}

function scanHtmlContent(
  html: string,
  pageId: string,
  currentDir: string | undefined,
  rootBaseDir: string | undefined,
  visitedCss: Set<string>,
  issues: ValidationIssue[],
): void {
  const withoutComments = html.replace(HTML_COMMENT_RE, '');

  LINK_TAG_RE.lastIndex = 0;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = LINK_TAG_RE.exec(withoutComments)) !== null) {
    const attrs = linkMatch[1];
    const href = extractHtmlAttr(attrs, 'href');
    if (href === undefined) continue;
    const rel = extractHtmlAttr(attrs, 'rel') ?? '';
    const relTokens = rel.toLowerCase().split(/\s+/).filter(Boolean);
    const isStylesheet =
      relTokens.includes('stylesheet') || stripQueryAndHash(href).toLowerCase().endsWith('.css');
    checkAssetRef(href, pageId, currentDir, rootBaseDir, isStylesheet, visitedCss, issues);
  }

  IMG_TAG_RE.lastIndex = 0;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = IMG_TAG_RE.exec(withoutComments)) !== null) {
    const src = extractHtmlAttr(imgMatch[1], 'src');
    if (src !== undefined) {
      checkAssetRef(src, pageId, currentDir, rootBaseDir, false, visitedCss, issues);
    }
  }

  STYLE_TAG_RE.lastIndex = 0;
  let styleMatch: RegExpExecArray | null;
  while ((styleMatch = STYLE_TAG_RE.exec(withoutComments)) !== null) {
    scanCssContent(styleMatch[1], pageId, currentDir, rootBaseDir, visitedCss, issues);
  }

  INLINE_STYLE_ATTR_RE.lastIndex = 0;
  let inlineStyleMatch: RegExpExecArray | null;
  while ((inlineStyleMatch = INLINE_STYLE_ATTR_RE.exec(withoutComments)) !== null) {
    const styleBody = inlineStyleMatch[1] ?? inlineStyleMatch[2] ?? '';
    scanCssContent(styleBody, pageId, currentDir, rootBaseDir, visitedCss, issues);
  }
}

function validateUniqueIds(diagram: Diagram, issues: ValidationIssue[]): void {
  const seenTopLevel = new Map<string, string>();
  const register = (id: string, kind: string): void => {
    const existing = seenTopLevel.get(id);
    if (existing !== undefined) {
      issues.push({
        severity: 'error',
        code: 'duplicate-id',
        message: `Duplicate identifier '${id}' on ${kind} (already used by ${existing}).`,
      });
    } else {
      seenTopLevel.set(id, kind);
    }
  };

  for (const cls of diagram.classes) {
    register(cls.id, 'class');
    const seenMethods = new Set<string>();
    for (const method of cls.methods) {
      if (seenMethods.has(method.id)) {
        issues.push({
          severity: 'error',
          code: 'duplicate-member-id',
          message: `Duplicate method id '${method.id}' in class '${cls.id}'.`,
        });
      } else {
        seenMethods.add(method.id);
      }
    }
  }

  for (const page of diagram.pages) {
    register(page.id, 'page');
  }

  for (const group of diagram.groups) {
    register(group.id, 'group');
  }

  for (const note of diagram.notes) {
    register(note.id, 'note');
  }
}

function validateClassEdgeEndpoint(
  endpoint: EdgeEndpoint,
  classMap: Map<string, ClassNode>,
  issues: ValidationIssue[],
): void {
  const cls = classMap.get(endpoint.nodeId);
  if (!cls) {
    issues.push({
      severity: 'error',
      code: 'unknown-edge-endpoint',
      message: `Edge references unknown node '${formatEndpoint(endpoint.nodeId, endpoint.memberId)}'.`,
    });
    return;
  }

  if (endpoint.memberId !== undefined) {
    const hasMethod = cls.methods.some((m) => m.id === endpoint.memberId);
    if (!hasMethod) {
      issues.push({
        severity: 'error',
        code: 'unknown-edge-member',
        message: `Edge references unknown method '${endpoint.nodeId}.${endpoint.memberId}'.`,
      });
    }
  }
}

function validatePageEdgeEndpoint(
  endpoint: EdgeEndpoint,
  pageMap: Map<string, PageNode>,
  issues: ValidationIssue[],
): void {
  if (endpoint.memberId !== undefined) {
    issues.push({
      severity: 'error',
      code: 'page-member-endpoint',
      message: `Pages diagram edge endpoint '${endpoint.nodeId}.${endpoint.memberId}' cannot reference a member; pages connect page to page only.`,
    });
    return;
  }

  if (!pageMap.has(endpoint.nodeId)) {
    issues.push({
      severity: 'error',
      code: 'unknown-edge-endpoint',
      message: `Edge references unknown page '${endpoint.nodeId}'.`,
    });
  }
}

function validatePageSources(
  pages: PageNode[],
  baseDir: string | undefined,
  issues: ValidationIssue[],
): void {
  const resolvedBaseDir = baseDir ? path.resolve(baseDir) : undefined;

  for (const page of pages) {
    const src = page.source;
    if (!src || (src.type !== 'html' && src.type !== 'src' && src.type !== 'image')) {
      issues.push({
        severity: 'error',
        code: 'missing-page-source',
        message: `Page '${page.id}' is missing a preview source (html, src, or image).`,
      });
      continue;
    }

    if (src.type === 'html') {
      if (src.content.trim().length === 0) {
        issues.push({
          severity: 'error',
          code: 'missing-page-source',
          message: `Page '${page.id}' is missing a preview source (html, src, or image).`,
        });
        continue;
      }
      scanHtmlContent(src.content, page.id, resolvedBaseDir, resolvedBaseDir, new Set<string>(), issues);
      continue;
    }

    const trimmedPath = src.path.trim();
    if (trimmedPath.length === 0) {
      issues.push({
        severity: 'error',
        code: 'missing-page-source',
        message: `Page '${page.id}' has an empty '${src.type}' source path.`,
      });
      continue;
    }

    if (src.type === 'image' && isDataUri(trimmedPath)) {
      continue;
    }

    if (isExternalUrl(trimmedPath)) {
      if (src.type === 'src') {
        issues.push({
          severity: 'error',
          code: 'external-url',
          message: `Page '${page.id}' uses external URL '${trimmedPath}' in 'src', which must be a local HTML file for offline bundling.`,
        });
      } else {
        issues.push({
          severity: 'warning',
          code: 'external-url',
          message: `Page '${page.id}' references external URL '${trimmedPath}' which requires network access.`,
        });
      }
      continue;
    }

    if (!resolvedBaseDir) continue;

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
      continue;
    }
    if (!fileExists(absPath)) {
      issues.push({
        severity: 'error',
        code: 'missing-asset',
        message: `Page '${page.id}' references missing ${src.type} file '${trimmedPath}' (resolved to '${absPath}').`,
      });
      continue;
    }

    if (src.type === 'src') {
      const htmlContent = fs.readFileSync(absPath, 'utf8');
      scanHtmlContent(
        htmlContent,
        page.id,
        path.dirname(absPath),
        resolvedBaseDir,
        new Set<string>(),
        issues,
      );
    }
  }
}

/** Validate a parsed `Diagram` AST semantically and optionally check local page assets on disk. */
export function validateDiagram(diagram: Diagram, options?: ValidateOptions): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  validateUniqueIds(diagram, issues);

  if (diagram.kind === 'classes' && diagram.pages.length > 0) {
    for (const page of diagram.pages) {
      issues.push({
        severity: 'error',
        code: 'wrong-diagram-node',
        message: `Page '${page.id}' is not allowed in a 'classes' diagram.`,
      });
    }
  } else if (diagram.kind === 'pages' && diagram.classes.length > 0) {
    for (const cls of diagram.classes) {
      issues.push({
        severity: 'error',
        code: 'wrong-diagram-node',
        message: `Class '${cls.id}' is not allowed in a 'pages' diagram.`,
      });
    }
  }

  const classMap = new Map<string, ClassNode>();
  for (const cls of diagram.classes) {
    if (!classMap.has(cls.id)) {
      classMap.set(cls.id, cls);
    }
  }

  const pageMap = new Map<string, PageNode>();
  for (const page of diagram.pages) {
    if (!pageMap.has(page.id)) {
      pageMap.set(page.id, page);
    }
  }

  for (const edge of diagram.edges) {
    if (diagram.kind === 'pages') {
      validatePageEdgeEndpoint(edge.from, pageMap, issues);
      validatePageEdgeEndpoint(edge.to, pageMap, issues);
    } else {
      validateClassEdgeEndpoint(edge.from, classMap, issues);
      validateClassEdgeEndpoint(edge.to, classMap, issues);
    }
  }

  const validGroupNodes = diagram.kind === 'pages' ? pageMap : classMap;
  const declaredLayers = new Set<string>();
  for (const layer of diagram.layers ?? []) {
    if (declaredLayers.has(layer.id)) {
      issues.push({
        severity: 'error',
        code: 'duplicate-layer-id',
        message: `Duplicate layer identifier '${layer.id}'.`,
      });
    } else {
      declaredLayers.add(layer.id);
    }
  }

  for (const node of [...diagram.classes, ...diagram.pages]) {
    if (node.layer !== undefined && !declaredLayers.has(node.layer)) {
      issues.push({
        severity: 'error',
        code: 'unknown-layer',
        message: `Node '${node.id}' references unknown layer '${node.layer}'.`,
      });
    }
  }

  for (const group of diagram.groups) {
    for (const memberId of group.members) {
      if (!validGroupNodes.has(memberId)) {
        issues.push({
          severity: 'error',
          code: 'unknown-group-member',
          message: `Group '${group.id}' references unknown node '${memberId}'.`,
        });
      }
    }
  }

  validatePageSources(diagram.pages, options?.baseDir, issues);

  return issues;
}
