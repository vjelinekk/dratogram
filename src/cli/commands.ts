import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import {
  type AnalyzerLang,
  analyzeSourceFiles,
  collectSourceFilesFromDisk,
  generateDiffDiagram,
  graphToDiagram,
} from '../analyzers/index.js';
import {
  DslSyntaxError,
  parseDiagram,
  serializeDiagram,
} from '../core/dsl/index.js';
import { mergeLayout, parseLayoutJson } from '../core/layout/index.js';
import type { LayoutFile } from '../core/model/types.js';
import { bundlePageAssets, validateDiagram } from '../node/fsAssets.js';
import { type ViewerPayload, buildStandaloneHtml } from '../node/htmlBuilder.js';

const execFileAsync = promisify(execFile);

export interface CliIo {
  cwd?: string;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
}

export interface ValidateCommandOptions extends CliIo {
  filePath: string;
}

export interface BuildCommandOptions extends CliIo {
  filePath: string;
  outPath?: string;
  layoutPath?: string;
  watch?: boolean;
  onBuild?: () => void;
}

export interface BuildCommandResult {
  exitCode: number;
  outPath: string;
  close?: () => void;
}

export interface GenerateCommandOptions extends CliIo {
  paths?: string[];
  outPath: string;
  langs?: AnalyzerLang[];
  diffRef?: string;
  contextDepth?: number;
  detectLayers?: boolean;
  build?: boolean;
  title?: string;
}

class ReportedCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportedCliError';
  }
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}\n`);
}

function resolveStreams(io?: CliIo): {
  cwd: string;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
} {
  return {
    cwd: io?.cwd ? path.resolve(io.cwd) : process.cwd(),
    stdout: io?.stdout ?? process.stdout,
    stderr: io?.stderr ?? process.stderr,
  };
}

function defaultHtmlOutPath(dgPath: string): string {
  if (dgPath.toLowerCase().endsWith('.dg')) {
    return `${dgPath.slice(0, -3)}.html`;
  }
  return `${dgPath}.html`;
}

function resolveViewerTemplatePath(): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(moduleDir, '../viewer/index.html'),
    path.resolve(moduleDir, '../../dist/viewer/index.html'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `Viewer template not found (checked ${candidates.join(', ')}). Run "npm run build:viewer" first.`,
  );
}

async function readAndValidateDiagram(
  dgPath: string,
  stderr: NodeJS.WritableStream,
) {
  let source: string;
  try {
    source = await fsp.readFile(dgPath, 'utf8');
  } catch (err) {
    writeLine(stderr, `Error reading "${dgPath}": ${(err as Error).message}`);
    throw new ReportedCliError('read failed');
  }

  let diagram;
  try {
    diagram = parseDiagram(source);
  } catch (err) {
    if (err instanceof DslSyntaxError) {
      writeLine(stderr, `${dgPath}:${err.line}:${err.col}: ${err.message}`);
    } else {
      writeLine(stderr, `Parse error in "${dgPath}": ${(err as Error).message}`);
    }
    throw new ReportedCliError('parse failed');
  }

  const issues = validateDiagram(diagram, { baseDir: path.dirname(dgPath) });
  let errorCount = 0;
  for (const issue of issues) {
    if (issue.severity === 'warning') {
      writeLine(stderr, `[warning] ${issue.code}: ${issue.message}`);
    } else {
      errorCount += 1;
      writeLine(stderr, `[error] ${issue.code}: ${issue.message}`);
    }
  }

  if (errorCount > 0) {
    throw new ReportedCliError(`Validation failed with ${errorCount} error(s)`);
  }

  return { diagram, issues };
}

/**
 * Parse and validate a `.dg` diagram file, reporting syntax errors with `line:col`,
 * asset/reference errors (exit 1), and external URL warnings (exit 0).
 */
export async function runValidate(options: ValidateCommandOptions): Promise<number> {
  const { cwd, stdout, stderr } = resolveStreams(options);
  const dgPath = path.resolve(cwd, options.filePath);

  try {
    const { issues } = await readAndValidateDiagram(dgPath, stderr);
    const warnings = issues.filter((i) => i.severity === 'warning').length;
    const suffix = warnings > 0 ? ` (${warnings} warning${warnings === 1 ? '' : 's'})` : '';
    writeLine(stdout, `Valid: ${dgPath}${suffix}`);
    return 0;
  } catch (err) {
    if (!(err instanceof ReportedCliError)) {
      writeLine(stderr, `Validation error: ${(err as Error).message}`);
    }
    return 1;
  }
}

async function readExistingLayout(layoutPath: string): Promise<LayoutFile | null> {
  try {
    const raw = await fsp.readFile(layoutPath, 'utf8');
    return parseLayoutJson(raw);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw new Error(`Invalid layout file "${layoutPath}": ${(err as Error).message}`);
  }
}

async function executeBuildPass(params: {
  dgPath: string;
  outPath: string;
  layoutPath: string;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  onBuild?: () => void;
}): Promise<string[]> {
  const { dgPath, outPath, layoutPath, stdout, stderr, onBuild } = params;
  const { diagram } = await readAndValidateDiagram(dgPath, stderr);
  const existingLayout = await readExistingLayout(layoutPath);
  const mergeResult = await mergeLayout(diagram, existingLayout);
  const bundled = await bundlePageAssets(diagram, path.dirname(dgPath));
  const templatePath = resolveViewerTemplatePath();
  const templateHtml = await fsp.readFile(templatePath, 'utf8');

  const payload: ViewerPayload = {
    diagram,
    layout: mergeResult.layout,
    newNodesByView: mergeResult.newNodesByView,
    assets: bundled.pages,
    suggestedLayoutFilename: path.basename(layoutPath),
  };

  const standaloneHtml = buildStandaloneHtml({ payload, templateHtml });
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.writeFile(outPath, standaloneHtml, 'utf8');
  writeLine(stdout, `Built ${outPath}`);
  onBuild?.();

  return bundled.watchedFiles;
}

/**
 * Build a standalone `.html` diagram file from `<file.dg>` (merging optional `.dg.layout.json`
 * without mutating it, and transitively bundling local page assets). Optionally watches inputs.
 */
export async function runBuild(options: BuildCommandOptions): Promise<BuildCommandResult> {
  const { cwd, stdout, stderr } = resolveStreams(options);
  const dgPath = path.resolve(cwd, options.filePath);
  const outPath = options.outPath
    ? path.resolve(cwd, options.outPath)
    : defaultHtmlOutPath(dgPath);
  const layoutPath = options.layoutPath
    ? path.resolve(cwd, options.layoutPath)
    : `${dgPath}.layout.json`;

  let initialWatchedAssets: string[];
  try {
    initialWatchedAssets = await executeBuildPass({
      dgPath,
      outPath,
      layoutPath,
      stdout,
      stderr,
      onBuild: options.onBuild,
    });
  } catch (err) {
    if (!(err instanceof ReportedCliError)) {
      writeLine(stderr, `Build error: ${(err as Error).message}`);
    }
    return { exitCode: 1, outPath };
  }

  if (!options.watch) {
    return { exitCode: 0, outPath };
  }

  let closed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let building = false;
  let pendingRebuild = false;
  const watchers = new Map<string, fs.FSWatcher>();
  let watchedTargetsByDir = new Map<string, Set<string>>();

  const syncWatchers = (assetFiles: string[]): void => {
    const nextTargetsByDir = new Map<string, Set<string>>();
    const addTarget = (filePath: string): void => {
      const resolved = path.resolve(filePath);
      const dir = path.dirname(resolved);
      const name = path.basename(resolved);
      let set = nextTargetsByDir.get(dir);
      if (!set) {
        set = new Set<string>();
        nextTargetsByDir.set(dir, set);
      }
      set.add(name);
    };

    addTarget(dgPath);
    addTarget(layoutPath);
    for (const assetFile of assetFiles) {
      addTarget(assetFile);
    }

    watchedTargetsByDir = nextTargetsByDir;

    for (const [dir, watcher] of watchers) {
      if (!nextTargetsByDir.has(dir)) {
        watcher.close();
        watchers.delete(dir);
      }
    }

    for (const dir of nextTargetsByDir.keys()) {
      if (watchers.has(dir) || !fs.existsSync(dir)) {
        continue;
      }
      const watcher = fs.watch(dir, (_eventType, filename) => {
        if (closed) return;
        const targets = watchedTargetsByDir.get(dir);
        if (!targets) return;
        if (filename !== null && filename !== undefined) {
          const nameStr = String(filename);
          if (!targets.has(nameStr)) {
            return;
          }
        }
        scheduleRebuild();
      });
      watcher.on('error', (err) => {
        if (!closed) {
          writeLine(stderr, `Watch warning (${dir}): ${err.message}`);
        }
      });
      watchers.set(dir, watcher);
    }
  };

  const triggerRebuild = async (): Promise<void> => {
    if (closed) return;
    if (building) {
      pendingRebuild = true;
      return;
    }
    building = true;
    try {
      const nextAssets = await executeBuildPass({
        dgPath,
        outPath,
        layoutPath,
        stdout,
        stderr,
        onBuild: options.onBuild,
      });
      if (!closed) {
        syncWatchers(nextAssets);
      }
    } catch (err) {
      if (!(err instanceof ReportedCliError)) {
        writeLine(stderr, `Rebuild error: ${(err as Error).message}`);
      }
    } finally {
      building = false;
      if (pendingRebuild && !closed) {
        pendingRebuild = false;
        void triggerRebuild();
      }
    }
  };

  const scheduleRebuild = (): void => {
    if (closed) return;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void triggerRebuild();
    }, 100);
  };

  syncWatchers(initialWatchedAssets);
  writeLine(stdout, `Watching ${dgPath} and related assets...`);

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    for (const watcher of watchers.values()) {
      watcher.close();
    }
    watchers.clear();
  };

  return { exitCode: 0, outPath, close };
}

async function findGitTopLevel(startPath: string): Promise<string | undefined> {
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
    const { stdout } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], {
      cwd: probe,
      encoding: 'utf8',
    });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

function realpathPreservingLeaf(absPath: string): string {
  try {
    return fs.realpathSync(absPath);
  } catch {
    const parent = path.dirname(absPath);
    if (parent === absPath) return absPath;
    return path.join(realpathPreservingLeaf(parent), path.basename(absPath));
  }
}

function isInsideDir(candidate: string, dir: string): boolean {
  const realCand = realpathPreservingLeaf(candidate);
  const realDir = realpathPreservingLeaf(dir);
  const rel = path.relative(realDir, realCand);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function computeCommonAncestorDir(absPaths: string[]): string {
  const dirPaths = absPaths.map((p) => {
    try {
      return fs.statSync(p).isDirectory() ? p : path.dirname(p);
    } catch {
      return path.dirname(p);
    }
  });
  let common = dirPaths[0];
  for (let i = 1; i < dirPaths.length; i += 1) {
    while (!isInsideDir(dirPaths[i], common)) {
      const parent = path.dirname(common);
      if (parent === common) break;
      common = parent;
    }
  }
  return common;
}

/**
 * Generate a `.dg` class diagram deterministically from disk paths or a `--diff <git-ref>`.
 * Never creates or modifies an existing `<out.dg>.layout.json` file.
 */
export async function runGenerate(options: GenerateCommandOptions): Promise<number> {
  const { cwd, stdout, stderr } = resolveStreams(options);
  const outPath = path.resolve(cwd, options.outPath);
  const langs: AnalyzerLang[] = options.langs && options.langs.length > 0 ? options.langs : ['php', 'ts'];
  const contextDepth = options.contextDepth ?? 1;

  try {
    let diagram;
    if (options.diffRef !== undefined) {
      const rawPaths = options.paths && options.paths.length > 0 ? options.paths : undefined;
      const absInputPaths = rawPaths?.map((p) => path.resolve(cwd, p));
      let repoDir = await findGitTopLevel(cwd);
      if (absInputPaths && absInputPaths.length > 0) {
        if (!repoDir || !absInputPaths.every((p) => isInsideDir(p, repoDir!))) {
          const targetRepo = await findGitTopLevel(absInputPaths[0]);
          if (targetRepo && absInputPaths.every((p) => isInsideDir(p, targetRepo))) {
            repoDir = targetRepo;
          } else {
            const boundary = repoDir ?? targetRepo ?? cwd;
            const badPath = rawPaths!.find(
              (_raw, idx) => !isInsideDir(absInputPaths[idx], boundary),
            );
            throw new Error(
              `Path "${badPath ?? rawPaths![0]}" is outside git repository "${boundary}".`,
            );
          }
        }
      }
      if (!repoDir) {
        throw new Error(`Not inside a git repository: ${cwd}`);
      }

      const realRepoDir = fs.realpathSync(repoDir);
      let coversRepoRoot = false;
      const scopedPaths: string[] = [];
      for (let i = 0; i < (absInputPaths?.length ?? 0); i += 1) {
        const target = realpathPreservingLeaf(absInputPaths![i]);
        const rel = path
          .relative(realRepoDir, target)
          .replace(/\\/g, '/')
          .replace(/\/+$/, '');
        if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) {
          throw new Error(
            `Path "${rawPaths![i]}" resolves outside git repository "${realRepoDir}".`,
          );
        }
        if (rel === '' || rel === '.') {
          coversRepoRoot = true;
        } else {
          scopedPaths.push(rel);
        }
      }

      diagram = await generateDiffDiagram({
        repoDir: realRepoDir,
        diffRef: options.diffRef,
        paths: !coversRepoRoot && scopedPaths.length > 0 ? scopedPaths : undefined,
        langs,
        contextDepth,
        detectLayers: options.detectLayers,
        title: options.title,
      });
    } else {
      const explicitPaths = options.paths && options.paths.length > 0 ? options.paths : undefined;
      if (explicitPaths) {
        for (const rawPath of explicitPaths) {
          if (rawPath.trim().length === 0) {
            throw new Error('Input path cannot be empty.');
          }
          const absPath = path.resolve(cwd, rawPath);
          let stat: fs.Stats;
          try {
            stat = await fsp.stat(absPath);
          } catch {
            throw new Error(`Input path does not exist: "${rawPath}" (resolved to "${absPath}").`);
          }
          if (!stat.isFile() && !stat.isDirectory()) {
            throw new Error(`Input path is neither a file nor a directory: "${rawPath}".`);
          }
        }
      }
      const rawPaths = explicitPaths ?? ['.'];
      const absPaths = rawPaths.map((p) => path.resolve(cwd, p));
      const allInsideCwd = absPaths.every((p) => isInsideDir(p, cwd));
      const rootDir = allInsideCwd ? cwd : computeCommonAncestorDir(absPaths);
      const files = await collectSourceFilesFromDisk(rootDir, absPaths, langs);
      const graph = await analyzeSourceFiles(files, langs, rootDir);
      const stem = path.basename(outPath).replace(/\.dg$/i, '') || 'diagram';
      diagram = graphToDiagram(graph, {
        title: options.title ?? stem,
        includeLegend: true,
        detectLayers: options.detectLayers,
      });
    }

    const dgText = serializeDiagram(diagram);
    await fsp.mkdir(path.dirname(outPath), { recursive: true });
    await fsp.writeFile(outPath, dgText, 'utf8');
    writeLine(stdout, `Generated ${outPath}`);

    if (options.build) {
      const buildRes = await runBuild({
        filePath: outPath,
        cwd,
        stdout,
        stderr,
      });
      return buildRes.exitCode;
    }

    return 0;
  } catch (err) {
    writeLine(stderr, `Generate error: ${(err as Error).message}`);
    return 1;
  }
}

function parseLangList(raw: string): AnalyzerLang[] {
  const parts = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error('Option "--lang" requires at least one language (php, ts).');
  }
  const langs: AnalyzerLang[] = [];
  for (const part of parts) {
    if (part === 'php') {
      if (!langs.includes('php')) langs.push('php');
    } else if (part === 'ts' || part === 'typescript') {
      if (!langs.includes('ts')) langs.push('ts');
    } else {
      throw new Error(`Unsupported language "${part}" in "--lang" (expected php, ts).`);
    }
  }
  return langs;
}

const HELP_TEXT = `Usage:
  dratogram build <file.dg> [-o <out.html>] [--layout <path>] [--watch]
  dratogram generate [paths...] -o <out.dg> [--lang php,ts] [--diff <git-ref>] [--context-depth 1] [--no-layers] [--build]
  dratogram validate <file.dg>
`;

/**
 * Parse CLI arguments (`build`, `generate`, `validate`) and run the selected command.
 */
export async function runCli(argv: string[], io?: CliIo): Promise<number> {
  const { cwd, stdout, stderr } = resolveStreams(io);

  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    writeLine(stdout, HELP_TEXT.trimEnd());
    return 0;
  }

  const command = argv[0];
  const rest = argv.slice(1);

  if (command === 'validate') {
    let parsed;
    try {
      parsed = parseArgs({
        args: rest,
        options: {
          help: { type: 'boolean', short: 'h', default: false },
        },
        allowPositionals: true,
        strict: true,
      });
    } catch (err) {
      writeLine(stderr, (err as Error).message);
      return 1;
    }

    if (parsed.values.help) {
      writeLine(stdout, 'Usage: dratogram validate <file.dg>');
      return 0;
    }
    if (parsed.positionals.length !== 1) {
      writeLine(stderr, 'Usage: dratogram validate <file.dg>');
      return 1;
    }

    return runValidate({
      filePath: parsed.positionals[0],
      cwd,
      stdout,
      stderr,
    });
  }

  if (command === 'build') {
    let parsed;
    try {
      parsed = parseArgs({
        args: rest,
        options: {
          output: { type: 'string', short: 'o' },
          out: { type: 'string' },
          layout: { type: 'string' },
          watch: { type: 'boolean', short: 'w', default: false },
          help: { type: 'boolean', short: 'h', default: false },
        },
        allowPositionals: true,
        strict: true,
      });
    } catch (err) {
      writeLine(stderr, (err as Error).message);
      return 1;
    }

    if (parsed.values.help) {
      writeLine(
        stdout,
        'Usage: dratogram build <file.dg> [-o <out.html>] [--layout <path>] [--watch]',
      );
      return 0;
    }
    if (parsed.positionals.length !== 1) {
      writeLine(
        stderr,
        'Usage: dratogram build <file.dg> [-o <out.html>] [--layout <path>] [--watch]',
      );
      return 1;
    }

    const result = await runBuild({
      filePath: parsed.positionals[0],
      outPath: parsed.values.output ?? parsed.values.out,
      layoutPath: parsed.values.layout,
      watch: parsed.values.watch,
      cwd,
      stdout,
      stderr,
    });

    if (result.exitCode === 0 && parsed.values.watch && result.close) {
      await new Promise<void>((resolve) => {
        const stop = (): void => {
          process.off('SIGINT', stop);
          process.off('SIGTERM', stop);
          result.close?.();
          resolve();
        };
        process.on('SIGINT', stop);
        process.on('SIGTERM', stop);
      });
    }

    return result.exitCode;
  }

  if (command === 'generate') {
    let parsed;
    try {
      parsed = parseArgs({
        args: rest,
        options: {
          output: { type: 'string', short: 'o' },
          out: { type: 'string' },
          lang: { type: 'string' },
          diff: { type: 'string' },
          'context-depth': { type: 'string' },
          title: { type: 'string' },
          'no-layers': { type: 'boolean', default: false },
          build: { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h', default: false },
        },
        allowPositionals: true,
        strict: true,
      });
    } catch (err) {
      writeLine(stderr, (err as Error).message);
      return 1;
    }

    if (parsed.values.help) {
      writeLine(
        stdout,
        'Usage: dratogram generate [paths...] -o <out.dg> [--lang php,ts] [--diff <git-ref>] [--context-depth 1] [--no-layers] [--build]',
      );
      return 0;
    }

    const outPath = parsed.values.output ?? parsed.values.out;
    if (!outPath) {
      writeLine(stderr, 'Missing required "-o <out.dg>" option for generate.');
      return 1;
    }

    let langs: AnalyzerLang[] = ['php', 'ts'];
    if (parsed.values.lang !== undefined) {
      try {
        langs = parseLangList(parsed.values.lang);
      } catch (err) {
        writeLine(stderr, (err as Error).message);
        return 1;
      }
    }

    let contextDepth = 1;
    if (parsed.values['context-depth'] !== undefined) {
      const rawDepth = parsed.values['context-depth'];
      if (!/^\d+$/.test(rawDepth)) {
        writeLine(
          stderr,
          `Invalid "--context-depth" value "${rawDepth}": expected non-negative integer.`,
        );
        return 1;
      }
      contextDepth = Number.parseInt(rawDepth, 10);
    }

    return runGenerate({
      paths: parsed.positionals,
      outPath,
      langs,
      diffRef: parsed.values.diff,
      contextDepth,
      detectLayers: !parsed.values['no-layers'],
      build: parsed.values.build,
      title: parsed.values.title,
      cwd,
      stdout,
      stderr,
    });
  }

  writeLine(stderr, `Unknown command "${command}".\n\n${HELP_TEXT.trimEnd()}`);
  return 1;
}
