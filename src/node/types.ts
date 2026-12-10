import type { BundledPageAsset, ViewerPayload } from '../core/model/index.js';

export interface ValidateOptions {
    baseDir?: string;
}

export interface BundledPageAssets {
    pages: Record<string, BundledPageAsset>;
    watchedFiles: string[];
}

export interface BuildStandaloneHtmlOptions {
    payload: ViewerPayload;
    templateHtml: string;
}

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
