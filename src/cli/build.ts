import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeLayout, parseLayoutJson } from '../core/layout/index.js';
import type { LayoutFile } from '../core/model/types.js';
import { bundlePageAssets } from '../node/fsAssets.js';
import { type ViewerPayload, buildStandaloneHtml } from '../node/htmlBuilder.js';
import {
    type CliIo,
    ReportedCliError,
    formatErrorMessage,
    resolveStreams,
    writeLine,
} from './io.js';
import { readAndValidateDiagram } from './validate.js';
import { createBuildWatcher } from './watch.js';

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

function defaultHtmlOutPath(dgPath: string): string {
    if (dgPath.toLowerCase().endsWith('.dg')) {
        return `${dgPath.slice(0, -3)}.html`;
    }
    return `${dgPath}.html`;
}

export function resolveViewerTemplatePath(): string {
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

export async function readExistingLayout(layoutPath: string): Promise<LayoutFile | null> {
    try {
        const raw = await fsp.readFile(layoutPath, 'utf8');
        return parseLayoutJson(raw);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            return null;
        }
        throw new Error(`Invalid layout file "${layoutPath}": ${formatErrorMessage(err)}`, {
            cause: err,
        });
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

    const passParams = {
        dgPath,
        outPath,
        layoutPath,
        stdout,
        stderr,
        onBuild: options.onBuild,
    };

    let initialWatchedAssets: string[];
    try {
        initialWatchedAssets = await executeBuildPass(passParams);
    } catch (err) {
        if (!(err instanceof ReportedCliError)) {
            writeLine(stderr, `Build error: ${formatErrorMessage(err)}`);
        }
        return { exitCode: 1, outPath };
    }

    if (!options.watch) {
        return { exitCode: 0, outPath };
    }

    const watcher = createBuildWatcher({
        dgPath,
        layoutPath,
        initialAssets: initialWatchedAssets,
        stdout,
        stderr,
        rebuild: () => executeBuildPass(passParams),
    });

    return { exitCode: 0, outPath, close: watcher.close };
}
