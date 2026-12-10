import type ts from 'typescript';
import type { AnalyzedClass, SourceFile } from '../types.js';

export type MethodTarget = { nodeId: string; memberId: string };

export interface ExtractedDeclEntry {
    node: ts.Node;
    sourceFile: ts.SourceFile;
    relPath: string;
    analyzed: AnalyzedClass;
    methodImplementations: Array<{
        memberId: string;
        bodyNode: ts.Node;
    }>;
    extraExecutableBodies: ts.Node[];
    /** Optional explicit type annotation (e.g. `const x: CodeAnalyzer = ...`) for implements edges. */
    typeAnnotation?: ts.TypeNode;
}

export interface VirtualRegistry {
    overrideByPath: Map<string, SourceFile>;
    virtualDirs: Set<string>;
    rootNames: string[];
    sourceFileByRootName: Map<string, SourceFile>;
}

export interface FileExtractionContext {
    sourceFile: ts.SourceFile;
    relPath: string;
    checker: ts.TypeChecker;
    usedClassIds: Set<string>;
    declToClassId: Map<ts.Node, string>;
    declToMethodTarget: Map<ts.Node, MethodTarget>;
    serviceDeclToClassId: Map<ts.Node, string>;
    entries: ExtractedDeclEntry[];
}
