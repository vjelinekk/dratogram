import fs from 'node:fs';
import path from 'node:path';
import { classifyAssetRef, scanCssRefs, scanHtmlRefs } from '../../core/assets/index.js';
import { type ValidationIssue, validateDiagramAst } from '../../core/dsl/index.js';
import type { Diagram, PageNode } from '../../core/model/index.js';
import { resolveLocalPath } from '../io/localPath.js';
import type { ValidateOptions } from '../types.js';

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
