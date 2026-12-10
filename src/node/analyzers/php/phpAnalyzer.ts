import Parser from 'web-tree-sitter';
import { PHP_EXTENSIONS } from '../constants.js';
import type { AnalyzeOptions, AnalyzedGraph, CodeAnalyzer, SourceFile } from '../types.js';
import { buildRelationships } from './extractCalls.js';
import { collectScopeDeclarations } from './extractDeclarations.js';
import type { ExtractedPhpEntry } from './types.js';
import { getPhpLanguage } from './wasmRuntime.js';

function isPhpFile(file: SourceFile): boolean {
    const target = (file.relPath || file.path).toLowerCase();
    return target.endsWith('.php');
}

/** PHP 8.x AST analyzer backed by `web-tree-sitter` and `tree-sitter-php.wasm`. */
export const phpAnalyzer: CodeAnalyzer = {
    id: 'php',
    extensions: PHP_EXTENSIONS,

    async analyze(files: SourceFile[], _options: AnalyzeOptions): Promise<AnalyzedGraph> {
        const phpFiles = files.filter(isPhpFile);
        if (phpFiles.length === 0) {
            return { classes: [], edges: [] };
        }

        const language = await getPhpLanguage();
        const parser = new Parser();
        parser.setLanguage(language);

        const trees: Parser.Tree[] = [];
        const usedClassIds = new Set<string>();
        const entries: ExtractedPhpEntry[] = [];

        try {
            for (const file of phpFiles) {
                const relPath = file.relPath.replace(/\\/g, '/');
                const tree = parser.parse(file.content);
                trees.push(tree);

                collectScopeDeclarations(
                    tree.rootNode.namedChildren,
                    relPath,
                    '',
                    new Map<string, string>(),
                    usedClassIds,
                    entries,
                );
            }

            const edges = buildRelationships(entries);

            return {
                classes: entries.map((entry) => entry.analyzed),
                edges,
            };
        } finally {
            for (const tree of trees) {
                tree.delete();
            }
            parser.delete();
        }
    },
};
