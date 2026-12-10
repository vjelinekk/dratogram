import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { serializeDiagram } from '../core/dsl/index.js';
import type { Diagram } from '../core/model/types.js';
import {
    type AnalyzerLang,
    analyzeSourceFiles,
    generateDiffDiagram,
    graphToDiagram,
} from '../node/analyzers/index.js';
import { findGitTopLevel } from '../node/git.js';
import { collectSourceFilesFromDisk, realpathPreservingLeaf } from '../node/sourceScanner.js';
import { runBuild } from './build.js';
import { type CliIo, formatErrorMessage, resolveStreams, writeLine } from './io.js';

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

async function resolveDiffRepoAndPaths(
    cwd: string,
    rawPaths: string[] | undefined,
): Promise<{ realRepoDir: string; scopedPaths: string[] | undefined }> {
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
        const rel = path.relative(realRepoDir, target).replace(/\\/g, '/').replace(/\/+$/, '');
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

    return {
        realRepoDir,
        scopedPaths: !coversRepoRoot && scopedPaths.length > 0 ? scopedPaths : undefined,
    };
}

async function validateExplicitInputPaths(cwd: string, explicitPaths: string[]): Promise<void> {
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

async function generateFromDiff(
    cwd: string,
    options: GenerateCommandOptions,
    langs: AnalyzerLang[],
    contextDepth: number,
): Promise<Diagram> {
    const rawPaths = options.paths && options.paths.length > 0 ? options.paths : undefined;
    const { realRepoDir, scopedPaths } = await resolveDiffRepoAndPaths(cwd, rawPaths);
    return generateDiffDiagram({
        repoDir: realRepoDir,
        diffRef: options.diffRef!,
        paths: scopedPaths,
        langs,
        contextDepth,
        detectLayers: options.detectLayers,
        title: options.title,
    });
}

async function generateFromDisk(
    cwd: string,
    outPath: string,
    options: GenerateCommandOptions,
    langs: AnalyzerLang[],
): Promise<Diagram> {
    const explicitPaths = options.paths && options.paths.length > 0 ? options.paths : undefined;
    if (explicitPaths) {
        await validateExplicitInputPaths(cwd, explicitPaths);
    }
    const rawPaths = explicitPaths ?? ['.'];
    const absPaths = rawPaths.map((p) => path.resolve(cwd, p));
    const allInsideCwd = absPaths.every((p) => isInsideDir(p, cwd));
    const rootDir = allInsideCwd ? cwd : computeCommonAncestorDir(absPaths);
    const files = await collectSourceFilesFromDisk(rootDir, absPaths, langs);
    const graph = await analyzeSourceFiles(files, langs, rootDir);
    const stem = path.basename(outPath).replace(/\.dg$/i, '') || 'diagram';
    return graphToDiagram(graph, {
        title: options.title ?? stem,
        includeLegend: true,
        detectLayers: options.detectLayers,
    });
}

/**
 * Generate a `.dg` class diagram deterministically from disk paths or a `--diff <git-ref>`.
 * Never creates or modifies an existing `<out.dg>.layout.json` file.
 */
export async function runGenerate(options: GenerateCommandOptions): Promise<number> {
    const { cwd, stdout, stderr } = resolveStreams(options);
    const outPath = path.resolve(cwd, options.outPath);
    const langs: AnalyzerLang[] =
        options.langs && options.langs.length > 0 ? options.langs : ['php', 'ts'];
    const contextDepth = options.contextDepth ?? 1;

    try {
        const diagram =
            options.diffRef !== undefined
                ? await generateFromDiff(cwd, options, langs, contextDepth)
                : await generateFromDisk(cwd, outPath, options, langs);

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
        writeLine(stderr, `Generate error: ${formatErrorMessage(err)}`);
        return 1;
    }
}
