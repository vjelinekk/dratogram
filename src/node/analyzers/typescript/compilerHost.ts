import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { SourceFile } from '../types.js';

const EXTENSION_FALLBACKS = ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '/index.ts', '/index.tsx'];

const DEFAULT_COMPILER_OPTIONS: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    esModuleInterop: true,
    skipLibCheck: true,
    allowJs: true,
    resolveJsonModule: true,
    experimentalDecorators: true,
};

export interface VirtualRegistry {
    overrideByPath: Map<string, SourceFile>;
    virtualDirs: Set<string>;
    rootNames: string[];
    sourceFileByRootName: Map<string, SourceFile>;
}

/** Normalize a filesystem path to forward-slash POSIX form via `path.resolve`. */
export function normalizePath(p: string): string {
    return path.resolve(p).replace(/\\/g, '/');
}

function tryRealpath(p: string): string | undefined {
    try {
        return fs.realpathSync(p).replace(/\\/g, '/');
    } catch {
        return undefined;
    }
}

/** Index in-memory `SourceFile[]` snapshots and virtual directories for TS host lookup. */
export function buildVirtualRegistry(files: SourceFile[], rootDir: string): VirtualRegistry {
    const overrideByPath = new Map<string, SourceFile>();
    const virtualDirs = new Set<string>();
    const rootNames: string[] = [];
    const sourceFileByRootName = new Map<string, SourceFile>();
    const realRootDir = tryRealpath(rootDir);

    const registerDirChain = (filePath: string): void => {
        let dir = path.posix.dirname(filePath);
        while (dir && !virtualDirs.has(dir)) {
            virtualDirs.add(dir);
            const parent = path.posix.dirname(dir);
            if (parent === dir) break;
            dir = parent;
        }
    };

    for (const sf of files) {
        const cleanRel = sf.relPath.replace(/\\/g, '/');
        if (cleanRel.endsWith('.d.ts')) continue;

        const absPath = sf.path
            ? normalizePath(sf.path)
            : normalizePath(path.resolve(rootDir, cleanRel));

        overrideByPath.set(absPath, sf);
        registerDirChain(absPath);

        if (realRootDir && realRootDir !== rootDir && absPath.startsWith(`${rootDir}/`)) {
            const realAlias = `${realRootDir}${absPath.slice(rootDir.length)}`;
            overrideByPath.set(realAlias, sf);
            registerDirChain(realAlias);
        }

        const parentDir = path.dirname(absPath);
        const realParent = tryRealpath(parentDir);
        if (realParent) {
            const realFilePath = `${realParent}/${path.posix.basename(absPath)}`;
            if (realFilePath !== absPath) {
                overrideByPath.set(realFilePath, sf);
                registerDirChain(realFilePath);
            }
        }

        rootNames.push(absPath);
        sourceFileByRootName.set(absPath, sf);
    }

    return { overrideByPath, virtualDirs, rootNames, sourceFileByRootName };
}

/** Load `tsconfig.json` compiler options or fall back to strict ES2022 defaults. */
export function loadCompilerOptions(
    rootDir: string,
    explicitTsconfig?: string,
): ts.CompilerOptions {
    const configPath = explicitTsconfig
        ? path.resolve(rootDir, explicitTsconfig)
        : ts.findConfigFile(rootDir, ts.sys.fileExists, 'tsconfig.json');

    if (!configPath || !ts.sys.fileExists(configPath)) {
        return { ...DEFAULT_COMPILER_OPTIONS };
    }

    const readResult = ts.readConfigFile(configPath, ts.sys.readFile);
    if (readResult.error || !readResult.config) {
        return { ...DEFAULT_COMPILER_OPTIONS };
    }

    const parsed = ts.parseJsonConfigFileContent(
        readResult.config,
        ts.sys,
        path.dirname(configPath),
    );
    if (parsed.errors.length > 0) {
        return { ...DEFAULT_COMPILER_OPTIONS };
    }

    return {
        ...parsed.options,
        jsx: parsed.options.jsx ?? ts.JsxEmit.ReactJSX,
        skipLibCheck: true,
        noEmit: true,
    };
}

function getTsExtension(filePath: string): ts.Extension {
    if (filePath.endsWith('.tsx')) return ts.Extension.Tsx;
    if (filePath.endsWith('.mts')) return ts.Extension.Mts;
    if (filePath.endsWith('.cts')) return ts.Extension.Cts;
    if (filePath.endsWith('.d.ts')) return ts.Extension.Dts;
    return ts.Extension.Ts;
}

function createModuleResolver(
    host: ts.CompilerHost,
    registry: VirtualRegistry,
): NonNullable<ts.CompilerHost['resolveModuleNames']> {
    return (moduleNames, containingFile, _reusedNames, redirectedReference, options) =>
        moduleNames.map((moduleName) => {
            const resolved = ts.resolveModuleName(
                moduleName,
                containingFile,
                options,
                host,
                undefined,
                redirectedReference,
            );
            if (resolved.resolvedModule) {
                return resolved.resolvedModule;
            }

            if (!moduleName.startsWith('.')) {
                return undefined;
            }

            const baseDir = path.posix.dirname(normalizePath(containingFile));
            const rawTarget = path.posix.normalize(path.posix.join(baseDir, moduleName));
            const stripped = rawTarget.replace(/\.(?:[mc]?js|jsx)$/i, '');

            for (const ext of EXTENSION_FALLBACKS) {
                const candidate = `${stripped}${ext}`;
                if (registry.overrideByPath.has(candidate)) {
                    return {
                        resolvedFileName: candidate,
                        extension: getTsExtension(candidate),
                        isExternalLibraryImport: false,
                    };
                }
            }
            return undefined;
        });
}

/** Create a TypeScript `CompilerHost` serving in-memory `SourceFile` overrides before disk. */
export function createInMemoryCompilerHost(
    compilerOptions: ts.CompilerOptions,
    registry: VirtualRegistry,
): ts.CompilerHost {
    const baseHost = ts.createCompilerHost(compilerOptions, true);
    const parsedCache = new Map<string, ts.SourceFile>();

    const host: ts.CompilerHost = {
        ...baseHost,
        fileExists(fileName: string): boolean {
            const norm = normalizePath(fileName);
            if (registry.overrideByPath.has(norm)) return true;
            return baseHost.fileExists(fileName);
        },
        readFile(fileName: string): string | undefined {
            const norm = normalizePath(fileName);
            const hit = registry.overrideByPath.get(norm);
            if (hit !== undefined) return hit.content;
            return baseHost.readFile(fileName);
        },
        directoryExists(dirName: string): boolean {
            const norm = normalizePath(dirName);
            if (registry.virtualDirs.has(norm)) return true;
            return baseHost.directoryExists ? baseHost.directoryExists(dirName) : false;
        },
        realpath(p: string): string {
            const norm = normalizePath(p);
            if (registry.overrideByPath.has(norm) || registry.virtualDirs.has(norm)) {
                return norm;
            }
            return baseHost.realpath ? baseHost.realpath(p) : p;
        },
        getSourceFile(
            fileName: string,
            languageVersionOrOptions: ts.ScriptTarget | ts.CreateSourceFileOptions,
            onError?: (message: string) => void,
            shouldCreateNewSourceFile?: boolean,
        ): ts.SourceFile | undefined {
            const norm = normalizePath(fileName);
            const hit = registry.overrideByPath.get(norm);
            if (hit !== undefined) {
                if (!shouldCreateNewSourceFile) {
                    const cached = parsedCache.get(norm);
                    if (cached) return cached;
                }
                const sf = ts.createSourceFile(
                    fileName,
                    hit.content,
                    languageVersionOrOptions,
                    true,
                );
                parsedCache.set(norm, sf);
                return sf;
            }
            return baseHost.getSourceFile(
                fileName,
                languageVersionOrOptions,
                onError,
                shouldCreateNewSourceFile,
            );
        },
    };

    host.resolveModuleNames = createModuleResolver(host, registry);
    return host;
}
