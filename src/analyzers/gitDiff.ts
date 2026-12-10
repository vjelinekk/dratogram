import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Diagram } from '../core/model/types.js';
import { graphToDiagram } from './graphToDiagram.js';
import { phpAnalyzer } from './php.js';
import type {
  AnalyzedClass,
  AnalyzedEdge,
  AnalyzedGraph,
  AnalyzedMethod,
  AnalyzedProperty,
  SourceFile,
} from './types.js';
import { typeScriptAnalyzer } from './typescript.js';

const execFileAsync = promisify(execFile);

export type AnalyzerLang = 'php' | 'ts';

export interface GenerateDiffDiagramOptions {
  repoDir: string;
  diffRef: string;
  paths?: string[];
  langs: AnalyzerLang[];
  contextDepth: number;
  detectLayers?: boolean;
  title?: string;
}

export const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'vendor',
  'dist',
  'build',
  '.superpowers',
]);

const GIT_MAX_BUFFER = 64 * 1024 * 1024;

function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

function tryRealpath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function tryRealpathPreservingLeaf(absPath: string): string {
  try {
    return fs.realpathSync(absPath);
  } catch {
    const parent = path.dirname(absPath);
    if (parent === absPath) return absPath;
    return path.join(tryRealpathPreservingLeaf(parent), path.basename(absPath));
  }
}

export function isIgnoredRelPath(relPath: string): boolean {
  const posix = toPosix(relPath).replace(/^\/+|\/+$/g, '');
  if (!posix) return false;
  const segments = posix.split('/');
  return segments.some((seg) => IGNORED_DIRS.has(seg));
}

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

export function isSupportedSourceRelPath(
  relPath: string,
  allowedExtensions: Set<string>,
): boolean {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.d.ts')) return false;
  const ext = path.posix.extname(lower);
  return allowedExtensions.has(ext);
}

/**
 * Run active language analyzers (`php`, `ts`) over `SourceFile[]` and merge
 * their resulting classes and edges into a single `AnalyzedGraph`.
 */
export async function analyzeSourceFiles(
  files: SourceFile[],
  langs: AnalyzerLang[],
  rootDir: string,
): Promise<AnalyzedGraph> {
  const classes: AnalyzedClass[] = [];
  const edges: AnalyzedEdge[] = [];

  if (langs.includes('php')) {
    const phpExts = new Set(phpAnalyzer.extensions.map((e) => e.toLowerCase()));
    const phpFiles = files.filter((f) => isSupportedSourceRelPath(f.relPath, phpExts));
    if (phpFiles.length > 0) {
      const graph = await phpAnalyzer.analyze(phpFiles, { rootDir });
      classes.push(...graph.classes);
      edges.push(...graph.edges);
    }
  }

  if (langs.includes('ts')) {
    const tsExts = new Set(typeScriptAnalyzer.extensions.map((e) => e.toLowerCase()));
    const tsFiles = files.filter((f) => isSupportedSourceRelPath(f.relPath, tsExts));
    if (tsFiles.length > 0) {
      const graph = await typeScriptAnalyzer.analyze(tsFiles, { rootDir });
      classes.push(...graph.classes);
      edges.push(...graph.edges);
    }
  }

  return { classes, edges };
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
      ? tryRealpathPreservingLeaf(target)
      : tryRealpathPreservingLeaf(path.resolve(realRoot, target));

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

async function runGit(cwd: string, args: string[]): Promise<string> {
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
    throw new Error(`git ${args.join(' ')} failed: ${detail}`);
  }
}

async function resolveDiffRefs(
  gitRoot: string,
  diffRef: string,
): Promise<{ baseCommit: string; headRef: string | undefined }> {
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

function normalizeScopePaths(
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
      ? tryRealpathPreservingLeaf(trimmed)
      : tryRealpathPreservingLeaf(path.resolve(resolvedRepoInput, trimmed));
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

function isRelPathWithinScope(
  repoRelPath: string,
  scopePaths: string[],
  allowedExtensions: Set<string>,
): boolean {
  if (isIgnoredRelPath(repoRelPath)) return false;
  if (!isSupportedSourceRelPath(repoRelPath, allowedExtensions)) return false;
  if (scopePaths.length === 0) return true;
  return scopePaths.some(
    (scope) => repoRelPath === scope || repoRelPath.startsWith(`${scope}/`),
  );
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

async function readGitBlobsBatch(
  gitRoot: string,
  oids: string[],
): Promise<string[]> {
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
    offset = bodyEnd + 1; // Skip trailing LF after blob payload
  }

  return contents;
}

async function loadGitTreeFiles(
  gitRoot: string,
  realRepoDir: string,
  repoRelPrefix: string,
  ref: string,
  scopePaths: string[],
  allowedExtensions: Set<string>,
): Promise<SourceFile[]> {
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

    const posixGit = toPosix(gitPath);
    let relPath: string;
    if (repoRelPrefix === '') {
      relPath = posixGit;
    } else if (posixGit.startsWith(`${repoRelPrefix}/`)) {
      relPath = posixGit.slice(repoRelPrefix.length + 1);
    } else {
      continue;
    }

    if (!isRelPathWithinScope(relPath, scopePaths, allowedExtensions)) {
      continue;
    }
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

function edgeComparisonKey(edge: AnalyzedEdge): string {
  return [
    `${edge.from.nodeId}.${edge.from.memberId ?? ''}`,
    `${edge.to.nodeId}.${edge.to.memberId ?? ''}`,
    edge.style,
    edge.direction ?? 'forward',
    edge.kind,
    edge.label ?? '',
  ].join('|');
}

function isMethodChanged(base: AnalyzedMethod, head: AnalyzedMethod): boolean {
  return (
    base.visibility !== head.visibility ||
    base.params !== head.params ||
    (base.returnType ?? '') !== (head.returnType ?? '') ||
    (base.bodySignature ?? '') !== (head.bodySignature ?? '')
  );
}

function areStringSetsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function buildOutgoingClassRelMap(edges: AnalyzedEdge[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.from.memberId !== undefined || edge.kind === 'call') continue;
    let set = map.get(edge.from.nodeId);
    if (!set) {
      set = new Set<string>();
      map.set(edge.from.nodeId, set);
    }
    set.add(edgeComparisonKey(edge));
  }
  return map;
}

function arePropsEqual(a: AnalyzedProperty[], b: AnalyzedProperty[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].visibility !== b[i].visibility ||
      a[i].name !== b[i].name ||
      (a[i].type ?? '') !== (b[i].type ?? '')
    ) {
      return false;
    }
  }
  return true;
}

function cloneClassWithMethods(
  cls: AnalyzedClass,
  status: AnalyzedClass['status'],
  methods: AnalyzedMethod[],
): AnalyzedClass {
  return {
    ...cls,
    props: cls.props.map((p) => ({ ...p })),
    methods,
    status,
  };
}

function runContextBfs(
  seeds: Set<string>,
  edges: AnalyzedEdge[],
  maxDepth: number,
): Set<string> {
  const visited = new Set<string>(seeds);
  if (maxDepth <= 0 || seeds.size === 0) {
    return visited;
  }

  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string): void => {
    let set = adj.get(a);
    if (!set) {
      set = new Set<string>();
      adj.set(a, set);
    }
    set.add(b);
  };

  for (const edge of edges) {
    if (edge.from.nodeId === edge.to.nodeId) continue;
    link(edge.from.nodeId, edge.to.nodeId);
    link(edge.to.nodeId, edge.from.nodeId);
  }

  const queue: Array<{ id: string; depth: number }> = [];
  for (const seed of seeds) {
    queue.push({ id: seed, depth: 0 });
  }

  let headIdx = 0;
  while (headIdx < queue.length) {
    const { id, depth } = queue[headIdx++];
    if (depth >= maxDepth) continue;
    const neighbors = adj.get(id);
    if (!neighbors) continue;
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push({ id: neighbor, depth: depth + 1 });
      }
    }
  }

  return visited;
}

/**
 * Compare `<base>` against `<head>` (commit or working tree) across the configured
 * language analyzers and produce a diff-highlighted `Diagram` with `contextDepth`
 * neighboring callers/callees.
 */
export async function generateDiffDiagram(
  options: GenerateDiffDiagramOptions,
): Promise<Diagram> {
  const resolvedRepoInput = path.resolve(options.repoDir);
  const realRepoDir = tryRealpath(resolvedRepoInput);
  const gitTopRaw = (await runGit(realRepoDir, ['rev-parse', '--show-toplevel'])).trim();
  const gitRoot = tryRealpath(gitTopRaw);
  const repoRelPrefix = toPosix(path.relative(gitRoot, realRepoDir));
  if (repoRelPrefix.startsWith('..')) {
    throw new Error(`Directory "${options.repoDir}" is outside git repository "${gitRoot}".`);
  }

  const title = options.title ?? `Git Diff (${options.diffRef})`;
  const allowedExtensions = getExtensionsForLangs(options.langs);
  const scopePaths = normalizeScopePaths(options.paths, resolvedRepoInput, realRepoDir);
  const { baseCommit, headRef } = await resolveDiffRefs(gitRoot, options.diffRef);

  const toRepoRelPath = (gitPath: string): string | undefined => {
    const posix = toPosix(gitPath);
    if (repoRelPrefix === '') return posix;
    if (posix.startsWith(`${repoRelPrefix}/`)) {
      return posix.slice(repoRelPrefix.length + 1);
    }
    return undefined;
  };

  const diffRaw = await runGit(
    gitRoot,
    headRef !== undefined
      ? ['diff', '--name-status', '-z', '--no-renames', baseCommit, headRef]
      : ['diff', '--name-status', '-z', '--no-renames', baseCommit],
  );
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

  const changedRelPaths = new Set<string>();
  for (const entry of diffEntries) {
    const relPath = toRepoRelPath(entry.gitPath);
    if (!relPath) continue;
    if (!isRelPathWithinScope(relPath, scopePaths, allowedExtensions)) continue;
    changedRelPaths.add(relPath);
  }

  if (changedRelPaths.size === 0) {
    return graphToDiagram({ classes: [], edges: [] }, { title, includeLegend: true });
  }

  const [baseFiles, headFiles] = await Promise.all([
    loadGitTreeFiles(
      gitRoot,
      realRepoDir,
      repoRelPrefix,
      baseCommit,
      scopePaths,
      allowedExtensions,
    ),
    headRef !== undefined
      ? loadGitTreeFiles(
          gitRoot,
          realRepoDir,
          repoRelPrefix,
          headRef,
          scopePaths,
          allowedExtensions,
        )
      : collectSourceFilesFromDisk(
          realRepoDir,
          scopePaths.length > 0 ? scopePaths : undefined,
          options.langs,
        ),
  ]);

  const [baseGraph, headGraph] = await Promise.all([
    analyzeSourceFiles(baseFiles, options.langs, realRepoDir),
    analyzeSourceFiles(headFiles, options.langs, realRepoDir),
  ]);

  const baseClassById = new Map<string, AnalyzedClass>();
  for (const cls of baseGraph.classes) {
    baseClassById.set(cls.id, cls);
  }
  const headClassById = new Map<string, AnalyzedClass>();
  for (const cls of headGraph.classes) {
    headClassById.set(cls.id, cls);
  }

  const baseEdgeKeys = new Set<string>(baseGraph.edges.map(edgeComparisonKey));
  const baseClassRelMap = buildOutgoingClassRelMap(baseGraph.edges);
  const headClassRelMap = buildOutgoingClassRelMap(headGraph.edges);
  const emptyRelSet = new Set<string>();

  const diffClassIds = new Set<string>();
  const newClassIds = new Set<string>();
  const newMethodKeys = new Set<string>();
  const diffedHeadClasses: AnalyzedClass[] = [];
  const removedClasses: AnalyzedClass[] = [];

  for (const headCls of headGraph.classes) {
    const baseCls = baseClassById.get(headCls.id);
    const fileChanged = changedRelPaths.has(headCls.file);

    if (!baseCls) {
      if (fileChanged) {
        diffClassIds.add(headCls.id);
        newClassIds.add(headCls.id);
        const methods = headCls.methods.map((m) => {
          newMethodKeys.add(`${headCls.id}.${m.id}`);
          return { ...m, status: 'new' as const, tag: 'NOVÁ' };
        });
        diffedHeadClasses.push(cloneClassWithMethods(headCls, 'new', methods));
      } else {
        diffedHeadClasses.push(
          cloneClassWithMethods(
            headCls,
            'unchanged',
            headCls.methods.map((m) => ({ ...m })),
          ),
        );
      }
      continue;
    }

    if (!fileChanged) {
      diffedHeadClasses.push(
        cloneClassWithMethods(
          headCls,
          'unchanged',
          headCls.methods.map((m) => ({ ...m })),
        ),
      );
      continue;
    }

    const baseMethodById = new Map<string, AnalyzedMethod>(
      baseCls.methods.map((m) => [m.id, m]),
    );
    const headMethodIds = new Set<string>(headCls.methods.map((m) => m.id));
    const mergedMethods: AnalyzedMethod[] = [];
    let hasChanges =
      headCls.kind !== baseCls.kind ||
      !arePropsEqual(baseCls.props, headCls.props) ||
      !areStringSetsEqual(
        baseClassRelMap.get(headCls.id) ?? emptyRelSet,
        headClassRelMap.get(headCls.id) ?? emptyRelSet,
      );

    for (const headMethod of headCls.methods) {
      const baseMethod = baseMethodById.get(headMethod.id);
      if (!baseMethod) {
        hasChanges = true;
        newMethodKeys.add(`${headCls.id}.${headMethod.id}`);
        mergedMethods.push({ ...headMethod, status: 'new', tag: 'NOVÁ' });
      } else if (isMethodChanged(baseMethod, headMethod)) {
        hasChanges = true;
        mergedMethods.push({ ...headMethod, status: 'changed', tag: 'ZMĚNA' });
      } else {
        mergedMethods.push({ ...headMethod });
      }
    }

    for (const baseMethod of baseCls.methods) {
      if (!headMethodIds.has(baseMethod.id)) {
        hasChanges = true;
        mergedMethods.push({ ...baseMethod, status: 'removed', tag: 'ODEBRÁNA' });
      }
    }

    const status = hasChanges ? 'changed' : 'unchanged';
    if (status === 'changed') {
      diffClassIds.add(headCls.id);
    }
    diffedHeadClasses.push(cloneClassWithMethods(headCls, status, mergedMethods));
  }

  for (const baseCls of baseGraph.classes) {
    if (!headClassById.has(baseCls.id) && changedRelPaths.has(baseCls.file)) {
      diffClassIds.add(baseCls.id);
      const removedMethods: AnalyzedMethod[] = baseCls.methods.map((m) => ({
        ...m,
        status: 'removed',
        tag: 'ODEBRÁNA',
      }));
      removedClasses.push(cloneClassWithMethods(baseCls, 'removed', removedMethods));
    }
  }

  if (diffClassIds.size === 0) {
    return graphToDiagram({ classes: [], edges: [] }, { title, includeLegend: true });
  }

  const visibleNodeIds = runContextBfs(
    diffClassIds,
    headGraph.edges,
    Math.max(0, options.contextDepth),
  );

  const includedClasses: AnalyzedClass[] = [
    ...diffedHeadClasses.filter((cls) => visibleNodeIds.has(cls.id)),
    ...removedClasses,
  ];
  const includedClassIds = new Set<string>(includedClasses.map((cls) => cls.id));

  const includedEdges: AnalyzedEdge[] = [];
  for (const edge of headGraph.edges) {
    if (!includedClassIds.has(edge.from.nodeId) || !includedClassIds.has(edge.to.nodeId)) {
      continue;
    }

    const isNewEdge =
      !baseEdgeKeys.has(edgeComparisonKey(edge)) ||
      newClassIds.has(edge.from.nodeId) ||
      newClassIds.has(edge.to.nodeId) ||
      (edge.from.memberId !== undefined &&
        newMethodKeys.has(`${edge.from.nodeId}.${edge.from.memberId}`)) ||
      (edge.to.memberId !== undefined &&
        newMethodKeys.has(`${edge.to.nodeId}.${edge.to.memberId}`));

    includedEdges.push({
      ...edge,
      from: { ...edge.from },
      to: { ...edge.to },
      ...(isNewEdge ? { status: 'new' as const } : {}),
    });
  }

  return graphToDiagram(
    { classes: includedClasses, edges: includedEdges },
    { title, includeLegend: true, detectLayers: options.detectLayers },
  );
}
