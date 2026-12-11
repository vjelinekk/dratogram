import path from 'node:path';
import { stripQueryAndHash } from '../../core/assets/index.js';

export function isPathInsideDir(candidatePath: string, baseDir: string): boolean {
    const rel = path.relative(baseDir, candidatePath);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function resolveLocalPath(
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

export function resolveLocalAssetPathOrThrow(
    rawRef: string,
    currentDir: string,
    baseDir: string,
): string {
    const { absPath, escapesBase } = resolveLocalPath(rawRef, currentDir, baseDir);
    if (escapesBase) {
        throw new Error(`Local asset path '${rawRef.trim()}' escapes base directory '${baseDir}'.`);
    }
    return absPath;
}
