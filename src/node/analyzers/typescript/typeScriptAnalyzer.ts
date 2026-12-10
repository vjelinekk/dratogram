import ts from 'typescript';
import { TS_EXTENSIONS } from '../constants.js';
import type { AnalyzeOptions, AnalyzedGraph, CodeAnalyzer, SourceFile } from '../types.js';
import {
    buildVirtualRegistry,
    createInMemoryCompilerHost,
    loadCompilerOptions,
    normalizePath,
} from './compilerHost.js';
import { extractRelationships } from './extractCalls.js';
import { collectClassDeclarations } from './extractDeclarations.js';
import { collectModuleDeclarations, hasExportedRuntimeMembers } from './extractModules.js';
import type { ExtractedDeclEntry, MethodTarget } from './types.js';

/** TypeScript & TSX AST/TypeChecker code analyzer implementing `CodeAnalyzer`. */
export const typeScriptAnalyzer: CodeAnalyzer = {
    id: 'typescript',
    extensions: TS_EXTENSIONS,

    async analyze(files: SourceFile[], options: AnalyzeOptions): Promise<AnalyzedGraph> {
        if (files.length === 0) {
            return { classes: [], edges: [] };
        }

        const absRootDir = normalizePath(options.rootDir);
        const registry = buildVirtualRegistry(files, absRootDir);
        if (registry.rootNames.length === 0) {
            return { classes: [], edges: [] };
        }

        const compilerOptions = loadCompilerOptions(absRootDir, options.tsconfigPath);
        const host = createInMemoryCompilerHost(compilerOptions, registry);
        const program = ts.createProgram(registry.rootNames, compilerOptions, host);
        const checker = program.getTypeChecker();

        const usedClassIds = new Set<string>();
        const declToClassId = new Map<ts.Node, string>();
        const declToMethodTarget = new Map<ts.Node, MethodTarget>();
        const serviceDeclToClassId = new Map<ts.Node, string>();
        const entries: ExtractedDeclEntry[] = [];

        for (const rootName of registry.rootNames) {
            const tsSourceFile = program.getSourceFile(rootName);
            const inputFile = registry.sourceFileByRootName.get(rootName);
            if (!tsSourceFile || !inputFile || tsSourceFile.isDeclarationFile) continue;

            const relPath = inputFile.relPath.replace(/\\/g, '/');
            const hasRuntimeExports = hasExportedRuntimeMembers(tsSourceFile);

            collectClassDeclarations(
                tsSourceFile,
                tsSourceFile,
                relPath,
                [],
                checker,
                usedClassIds,
                declToClassId,
                declToMethodTarget,
                entries,
                hasRuntimeExports,
            );

            collectModuleDeclarations({
                sourceFile: tsSourceFile,
                relPath,
                checker,
                usedClassIds,
                declToClassId,
                declToMethodTarget,
                serviceDeclToClassId,
                entries,
            });
        }

        const edges = extractRelationships(
            entries,
            checker,
            declToClassId,
            declToMethodTarget,
            serviceDeclToClassId,
        );

        return {
            classes: entries.map((entry) => entry.analyzed),
            edges,
        };
    },
};
