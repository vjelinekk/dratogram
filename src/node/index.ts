export { bundlePageAssets } from './builder/bundleAssets.js';
export { buildStandaloneHtml, escapeJsonForHtmlScript } from './builder/htmlBuilder.js';
export { validateDiagram } from './builder/validateFs.js';
export { IGNORED_DIRS } from './constants.js';
export {
    findGitTopLevel,
    listGitChangedFiles,
    loadGitTreeFiles,
    resolveDiffSpec,
    runGit,
} from './io/git.js';
export {
    collectSourceFilesFromDisk,
    getExtensionsForLangs,
    isIgnoredRelPath,
    isRelPathWithinScope,
    isSupportedSourceRelPath,
    normalizeScopePaths,
    realpathPreservingLeaf,
    tryRealpath,
} from './io/sourceScanner.js';
export type {
    BuildStandaloneHtmlOptions,
    BundledPageAssets,
    DiffSpec,
    GitChangedFile,
    GitTreeFile,
    ListGitChangedFilesOptions,
    LoadGitTreeFilesOptions,
    ValidateOptions,
} from './types.js';
