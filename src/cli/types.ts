import type { AnalyzerLang } from '../node/analyzers/index.js';

export interface CliIo {
    cwd?: string;
    stdout?: NodeJS.WritableStream;
    stderr?: NodeJS.WritableStream;
}

export interface ResolvedCliIo {
    cwd: string;
    stdout: NodeJS.WritableStream;
    stderr: NodeJS.WritableStream;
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

export interface ValidateCommandOptions extends CliIo {
    filePath: string;
}

export interface BuildWatcherOptions {
    dgPath: string;
    layoutPath: string;
    initialAssets: string[];
    stdout: NodeJS.WritableStream;
    stderr: NodeJS.WritableStream;
    rebuild: () => Promise<string[]>;
}

export interface BuildWatcherHandle {
    close: () => void;
}
