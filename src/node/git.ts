import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export interface DiffSpec {
    baseCommit: string;
    headRef: string | undefined;
}

export interface GitChangedFile {
    status: string;
    relPath: string;
}

export interface GitTreeFile {
    path: string;
    relPath: string;
    content: string;
}

export interface ListGitChangedFilesOptions {
    gitRoot: string;
    baseCommit: string;
    headRef?: string;
    repoRelPrefix?: string;
}

export interface LoadGitTreeFilesOptions {
    gitRoot: string;
    realRepoDir: string;
    repoRelPrefix: string;
    ref: string;
    includeRelPath?: (relPath: string) => boolean;
}

function toPosix(p: string): string {
    return p.replace(/\\/g, '/');
}

function toRepoRelPath(gitPath: string, repoRelPrefix: string): string | undefined {
    const posix = toPosix(gitPath);
    if (repoRelPrefix === '') return posix;
    if (posix.startsWith(`${repoRelPrefix}/`)) {
        return posix.slice(repoRelPrefix.length + 1);
    }
    return undefined;
}

function parseNulSeparatedStrings(raw: string): string[] {
    if (!raw) return [];
    const parts = raw.split('\0');
    if (parts[parts.length - 1] === '') {
        parts.pop();
    }
    return parts;
}

function parseNameStatusZ(raw: string): Array<{ status: string; gitPath: string }> {
    const tokens = parseNulSeparatedStrings(raw);
    const entries: Array<{ status: string; gitPath: string }> = [];
    let i = 0;

    while (i < tokens.length) {
        const status = tokens[i];
        const kind = status[0];
        if (kind === 'R' || kind === 'C') {
            const oldPath = tokens[i + 1];
            const newPath = tokens[i + 2];
            if (oldPath !== undefined) entries.push({ status: 'D', gitPath: oldPath });
            if (newPath !== undefined) entries.push({ status: 'A', gitPath: newPath });
            i += 3;
        } else {
            const filePath = tokens[i + 1];
            if (filePath !== undefined) {
                entries.push({ status: kind, gitPath: filePath });
            }
            i += 2;
        }
    }

    return entries;
}

/** Execute a git command in `cwd` and return its UTF-8 stdout. */
export async function runGit(cwd: string, args: string[]): Promise<string> {
    try {
        const { stdout } = await execFileAsync('git', args, {
            cwd,
            encoding: 'utf8',
            maxBuffer: GIT_MAX_BUFFER,
        });
        return stdout;
    } catch (err) {
        const execErr = err as Error & { stderr?: string };
        const detail = execErr.stderr?.trim() || execErr.message;
        throw new Error(`git ${args.join(' ')} failed: ${detail}`, { cause: err });
    }
}

/** Locate the nearest enclosing git repository root for `startPath`, or `undefined`. */
export async function findGitTopLevel(startPath: string): Promise<string | undefined> {
    let probe = startPath;
    try {
        const stat = await fsp.stat(probe);
        if (!stat.isDirectory()) {
            probe = path.dirname(probe);
        }
    } catch {
        probe = path.dirname(probe);
    }

    if (!fs.existsSync(probe)) {
        return undefined;
    }

    try {
        const stdout = await runGit(probe, ['rev-parse', '--show-toplevel']);
        return stdout.trim() || undefined;
    } catch {
        return undefined;
    }
}

/** Resolve `<base>`, `<base>..<head>`, or `<base>...<head>` into verified git refs. */
export async function resolveDiffSpec(gitRoot: string, diffRef: string): Promise<DiffSpec> {
    const tripleIdx = diffRef.indexOf('...');
    if (tripleIdx !== -1) {
        const left = diffRef.slice(0, tripleIdx).trim() || 'HEAD';
        const right = diffRef.slice(tripleIdx + 3).trim() || 'HEAD';
        await runGit(gitRoot, ['rev-parse', '--verify', `${left}^{commit}`]);
        await runGit(gitRoot, ['rev-parse', '--verify', `${right}^{commit}`]);
        const baseCommit = (await runGit(gitRoot, ['merge-base', left, right])).trim();
        return { baseCommit, headRef: right };
    }

    const doubleIdx = diffRef.indexOf('..');
    if (doubleIdx !== -1) {
        const left = diffRef.slice(0, doubleIdx).trim() || 'HEAD';
        const right = diffRef.slice(doubleIdx + 2).trim() || 'HEAD';
        await runGit(gitRoot, ['rev-parse', '--verify', `${left}^{commit}`]);
        await runGit(gitRoot, ['rev-parse', '--verify', `${right}^{commit}`]);
        return { baseCommit: left, headRef: right };
    }

    await runGit(gitRoot, ['rev-parse', '--verify', `${diffRef}^{commit}`]);
    return { baseCommit: diffRef, headRef: undefined };
}

/**
 * List changed files between `baseCommit` and `headRef` (or the working tree plus
 * untracked files when `headRef` is omitted), mapped relative to `repoRelPrefix`.
 */
export async function listGitChangedFiles(
    options: ListGitChangedFilesOptions,
): Promise<GitChangedFile[]> {
    const { gitRoot, baseCommit, headRef, repoRelPrefix = '' } = options;
    const diffArgs =
        headRef !== undefined
            ? ['diff', '--name-status', '-z', '--no-renames', baseCommit, headRef]
            : ['diff', '--name-status', '-z', '--no-renames', baseCommit];
    const diffRaw = await runGit(gitRoot, diffArgs);
    const diffEntries = parseNameStatusZ(diffRaw);

    if (headRef === undefined) {
        const untrackedRaw = await runGit(gitRoot, [
            'ls-files',
            '--full-name',
            '--others',
            '--exclude-standard',
            '-z',
        ]);
        for (const untrackedPath of parseNulSeparatedStrings(untrackedRaw)) {
            diffEntries.push({ status: 'A', gitPath: untrackedPath });
        }
    }

    const results: GitChangedFile[] = [];
    for (const entry of diffEntries) {
        const relPath = toRepoRelPath(entry.gitPath, repoRelPrefix);
        if (relPath !== undefined) {
            results.push({ status: entry.status, relPath });
        }
    }
    return results;
}

/** Read multiple git blob OIDs via a single `git cat-file --batch` subprocess. */
export async function readGitBlobsBatch(gitRoot: string, oids: string[]): Promise<string[]> {
    if (oids.length === 0) return [];

    const stdoutBuffer = await new Promise<Buffer>((resolve, reject) => {
        const child = spawn('git', ['cat-file', '--batch'], {
            cwd: gitRoot,
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        const outChunks: Buffer[] = [];
        const errChunks: Buffer[] = [];

        child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
        child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
        child.on('error', (err) => {
            reject(new Error(`git cat-file --batch failed: ${err.message}`));
        });
        child.on('close', (code) => {
            if (code !== 0) {
                const stderrText = Buffer.concat(errChunks).toString('utf8').trim();
                reject(new Error(`git cat-file --batch exited with code ${code}: ${stderrText}`));
                return;
            }
            resolve(Buffer.concat(outChunks));
        });

        child.stdin.end(`${oids.join('\n')}\n`, 'utf8');
    });

    const contents: string[] = [];
    let offset = 0;

    for (const oid of oids) {
        const newlineIdx = stdoutBuffer.indexOf(0x0a, offset);
        if (newlineIdx === -1) {
            throw new Error(`Unexpected EOF reading git cat-file --batch header for ${oid}`);
        }
        const header = stdoutBuffer.subarray(offset, newlineIdx).toString('utf8');
        const match = /^([0-9a-f]+)\s+blob\s+(\d+)$/.exec(header);
        if (!match) {
            throw new Error(`Unexpected git cat-file --batch header for ${oid}: ${header}`);
        }

        const byteLen = Number.parseInt(match[2], 10);
        const bodyStart = newlineIdx + 1;
        const bodyEnd = bodyStart + byteLen;
        if (bodyEnd > stdoutBuffer.length) {
            throw new Error(`Truncated git cat-file --batch body for ${oid}`);
        }

        contents.push(stdoutBuffer.subarray(bodyStart, bodyEnd).toString('utf8'));
        offset = bodyEnd + 1;
    }

    return contents;
}

/**
 * Load regular blob files (`100644`/`100755`, ignoring symlinks and submodules) from
 * `ref` under `repoRelPrefix`, optionally filtered by `includeRelPath`.
 */
export async function loadGitTreeFiles(options: LoadGitTreeFilesOptions): Promise<GitTreeFile[]> {
    const { gitRoot, realRepoDir, repoRelPrefix, ref, includeRelPath } = options;
    const lsOut = await runGit(gitRoot, ['ls-tree', '-r', '-z', ref]);
    const rawEntries = parseNulSeparatedStrings(lsOut);
    const matching: Array<{ oid: string; relPath: string }> = [];

    for (const rawEntry of rawEntries) {
        const tabIdx = rawEntry.indexOf('\t');
        if (tabIdx === -1) continue;
        const meta = rawEntry.slice(0, tabIdx);
        const gitPath = rawEntry.slice(tabIdx + 1);
        const [mode, type, oid] = meta.split(' ');

        // Skip symlinks (120000), submodules/gitlinks (160000), and non-blob entries
        if ((mode !== '100644' && mode !== '100755') || type !== 'blob' || !oid) {
            continue;
        }

        const relPath = toRepoRelPath(gitPath, repoRelPrefix);
        if (!relPath) continue;
        if (includeRelPath && !includeRelPath(relPath)) continue;

        matching.push({ oid, relPath });
    }

    matching.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

    const contents = await readGitBlobsBatch(
        gitRoot,
        matching.map((item) => item.oid),
    );

    return matching.map((item, idx) => ({
        path: path.join(realRepoDir, item.relPath),
        relPath: item.relPath,
        content: contents[idx],
    }));
}
