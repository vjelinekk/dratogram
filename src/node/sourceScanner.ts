import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { phpAnalyzer } from './analyzers/php/index.js';
import type { AnalyzerLang, SourceFile } from './analyzers/types.js';
import { typeScriptAnalyzer } from './analyzers/typescript/index.js';

export const IGNORED_DIRS = new Set([
    '.git',
    'node_modules',
    'vendor',
    'dist',
    'build',
    '.superpowers',
]);

function toPosix(p: string): string {
    return p.replace(/\\/g, '/');
}

/** Resolve symlinks if the path exists, falling back to `path.resolve`. */
export function tryRealpath(p: string): string {
    try {
        return fs.realpathSync(p);
    } catch {
        return path.resolve(p);
    }
}

/** Resolve symlinks along existing ancestor directories while keeping a missing leaf name. */
export function realpathPreservingLeaf(absPath: string): string {
    try {
        return fs.realpathSync(absPath);
    } catch {
        const parent = path.dirname(absPath);
        if (parent === absPath) return absPath;
        return path.join(realpathPreservingLeaf(parent), path.basename(absPath));
    }
}

/** Return true if any segment of `relPath` belongs to `IGNORED_DIRS`. */
export function isIgnoredRelPath(relPath: string): boolean {
    const posix = toPosix(relPath).replace(/^\/+|\/+$/g, '');
    if (!posix) return false;
    return posix.split('/').some((seg) => IGNORED_DIRS.has(seg));
}

/** Collect lowercase file extensions handled by the given analyzer languages. */
export function getExtensionsForLangs(langs: AnalyzerLang[]): Set<string> {
    const exts = new Set<string>();
    for (const lang of langs) {
        if (lang === 'php') {
            for (const ext of phpAnalyzer.extensions) {
                exts.add(ext.toLowerCase());
            }
        } else if (lang === 'ts') {
            for (const ext of typeScriptAnalyzer.extensions) {
                exts.add(ext.toLowerCase());
            }
        }
    }
    return exts;
}

/** Return true if `relPath` has an allowed extension and is not a `.d.ts` declaration file. */
export function isSupportedSourceRelPath(relPath: string, allowedExtensions: Set<string>): boolean {
    const lower = relPath.toLowerCase();
    if (lower.endsWith('.d.ts')) return false;
    const ext = path.posix.extname(lower);
    return allowedExtensions.has(ext);
}

/**
 * Normalize CLI/API scope paths into repo-relative POSIX paths, rejecting empty
 * strings or paths that resolve outside `realRepoDir`.
 */
export function normalizeScopePaths(
    paths: string[] | undefined,
    resolvedRepoInput: string,
    realRepoDir: string,
): string[] {
    if (!paths || paths.length === 0) return [];
    const normalized: string[] = [];
    let coversAll = false;

    for (const rawPath of paths) {
        const trimmed = rawPath.trim();
        if (!trimmed) {
            throw new Error('Diff scope path cannot be empty.');
        }

        const absTarget = path.isAbsolute(trimmed)
            ? realpathPreservingLeaf(trimmed)
            : realpathPreservingLeaf(path.resolve(resolvedRepoInput, trimmed));
        const rel = path.relative(realRepoDir, absTarget);
        const posix = toPosix(rel).replace(/\/+$/, '');

        if (posix === '..' || posix.startsWith('../') || path.isAbsolute(posix)) {
            throw new Error(
                `Diff scope path "${rawPath}" resolves outside repository directory "${realRepoDir}".`,
            );
        }

        if (posix === '' || posix === '.') {
            coversAll = true;
        } else {
            normalized.push(posix);
        }
    }

    return coversAll ? [] : normalized;
}

/** Return true if `repoRelPath` is a non-ignored supported source file within `scopePaths`. */
export function isRelPathWithinScope(
    repoRelPath: string,
    scopePaths: string[],
    allowedExtensions: Set<string>,
): boolean {
    if (isIgnoredRelPath(repoRelPath)) return false;
    if (!isSupportedSourceRelPath(repoRelPath, allowedExtensions)) return false;
    if (scopePaths.length === 0) return true;
    return scopePaths.some((scope) => repoRelPath === scope || repoRelPath.startsWith(`${scope}/`));
}

/**
 * Walk `targetPaths` (files or directories) under `rootDir`, ignoring standard
 * build/dependency folders, and load matching source files into memory.
 */
export async function collectSourceFilesFromDisk(
    rootDir: string,
    targetPaths: string[] | undefined,
    langs: AnalyzerLang[],
): Promise<SourceFile[]> {
    const realRoot = tryRealpath(rootDir);
    const allowedExtensions = getExtensionsForLangs(langs);
    const seenRelPaths = new Set<string>();
    const collected: SourceFile[] = [];

    const scanFile = async (absFile: string): Promise<void> => {
        const rel = toPosix(path.relative(realRoot, absFile));
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
        if (isIgnoredRelPath(rel) || !isSupportedSourceRelPath(rel, allowedExtensions)) return;
        if (seenRelPaths.has(rel)) return;
        seenRelPaths.add(rel);
        const content = await fsp.readFile(absFile, 'utf8');
        collected.push({ path: absFile, relPath: rel, content });
    };

    const walkDir = async (absDir: string): Promise<void> => {
        const entries = await fsp.readdir(absDir, { withFileTypes: true });
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
            if (IGNORED_DIRS.has(entry.name)) continue;
            const fullPath = path.join(absDir, entry.name);
            if (entry.isDirectory()) {
                await walkDir(fullPath);
            } else if (entry.isFile()) {
                await scanFile(fullPath);
            }
        }
    };

    const rawTargets = targetPaths && targetPaths.length > 0 ? targetPaths : ['.'];
    for (const target of rawTargets) {
        const absTarget = path.isAbsolute(target)
            ? realpathPreservingLeaf(target)
            : realpathPreservingLeaf(path.resolve(realRoot, target));

        let stat: fs.Stats;
        try {
            stat = await fsp.stat(absTarget);
        } catch {
            continue;
        }

        if (stat.isDirectory()) {
            await walkDir(absTarget);
        } else if (stat.isFile()) {
            await scanFile(absTarget);
        }
    }

    collected.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
    return collected;
}
