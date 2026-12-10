import fs from 'node:fs';
import path from 'node:path';
import type { Diagram } from '../../core/model/types.js';
import { findGitTopLevel, listGitChangedFiles, loadGitTreeFiles, resolveDiffSpec } from '../git.js';
import {
    collectSourceFilesFromDisk,
    getExtensionsForLangs,
    isRelPathWithinScope,
    isSupportedSourceRelPath,
    normalizeScopePaths,
    tryRealpath,
} from '../sourceScanner.js';
import { computeDiffGraph } from './diffGraph.js';
import { graphToDiagram } from './graphToDiagram.js';
import { phpAnalyzer } from './php/index.js';
import type {
    AnalyzedClass,
    AnalyzedEdge,
    AnalyzedGraph,
    AnalyzerLang,
    SourceFile,
} from './types.js';
import { typeScriptAnalyzer } from './typescript/index.js';

export interface GenerateDiffDiagramOptions {
    repoDir: string;
    diffRef: string;
    paths?: string[];
    langs: AnalyzerLang[];
    contextDepth: number;
    detectLayers?: boolean;
    title?: string;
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

async function resolveRepoContext(repoDir: string): Promise<{
    resolvedRepoInput: string;
    realRepoDir: string;
    gitRoot: string;
    repoRelPrefix: string;
}> {
    const resolvedRepoInput = path.resolve(repoDir);
    const realRepoDir = tryRealpath(resolvedRepoInput);
    if (!fs.existsSync(realRepoDir)) {
        throw new Error(`Directory "${repoDir}" does not exist.`);
    }
    const gitTopRaw = await findGitTopLevel(realRepoDir);
    if (!gitTopRaw) {
        throw new Error(`Not inside a git repository: ${repoDir}`);
    }
    const gitRoot = tryRealpath(gitTopRaw);
    const repoRelPrefix = path.relative(gitRoot, realRepoDir).replace(/\\/g, '/');
    if (repoRelPrefix.startsWith('..')) {
        throw new Error(`Directory "${repoDir}" is outside git repository "${gitRoot}".`);
    }
    return { resolvedRepoInput, realRepoDir, gitRoot, repoRelPrefix };
}

/**
 * Compare `<base>` against `<head>` (commit or working tree) across the configured
 * language analyzers and produce a diff-highlighted `Diagram` with `contextDepth`
 * neighboring callers/callees.
 */
export async function generateDiffDiagram(options: GenerateDiffDiagramOptions): Promise<Diagram> {
    const { resolvedRepoInput, realRepoDir, gitRoot, repoRelPrefix } = await resolveRepoContext(
        options.repoDir,
    );

    const title = options.title ?? `Git Diff (${options.diffRef})`;
    const allowedExtensions = getExtensionsForLangs(options.langs);
    const scopePaths = normalizeScopePaths(options.paths, resolvedRepoInput, realRepoDir);
    const { baseCommit, headRef } = await resolveDiffSpec(gitRoot, options.diffRef);

    const changedEntries = await listGitChangedFiles({
        gitRoot,
        baseCommit,
        headRef,
        repoRelPrefix,
    });
    const changedRelPaths = new Set<string>();
    for (const entry of changedEntries) {
        if (isRelPathWithinScope(entry.relPath, scopePaths, allowedExtensions)) {
            changedRelPaths.add(entry.relPath);
        }
    }

    if (changedRelPaths.size === 0) {
        return graphToDiagram({ classes: [], edges: [] }, { title, includeLegend: true });
    }

    const includeRelPath = (relPath: string): boolean =>
        isRelPathWithinScope(relPath, scopePaths, allowedExtensions);

    const [baseFiles, headFiles] = await Promise.all([
        loadGitTreeFiles({
            gitRoot,
            realRepoDir,
            repoRelPrefix,
            ref: baseCommit,
            includeRelPath,
        }),
        headRef !== undefined
            ? loadGitTreeFiles({
                  gitRoot,
                  realRepoDir,
                  repoRelPrefix,
                  ref: headRef,
                  includeRelPath,
              })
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

    const diffGraph = computeDiffGraph({
        baseGraph,
        headGraph,
        changedRelPaths,
        contextDepth: options.contextDepth,
    });

    return graphToDiagram(diffGraph, {
        title,
        includeLegend: true,
        detectLayers: options.detectLayers,
    });
}
