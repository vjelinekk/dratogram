import type ts from 'typescript';
import type { AnalyzedClass, SourceFile } from '../types.js';

export type MethodTarget = { nodeId: string; memberId: string };

export interface ExtractedDeclEntry {
    node: ts.ClassDeclaration | ts.InterfaceDeclaration | ts.EnumDeclaration;
    sourceFile: ts.SourceFile;
    relPath: string;
    analyzed: AnalyzedClass;
    methodImplementations: Array<{
        memberId: string;
        bodyNode: ts.Block;
    }>;
    extraExecutableBodies: ts.Node[];
}

export interface VirtualRegistry {
    overrideByPath: Map<string, SourceFile>;
    virtualDirs: Set<string>;
    rootNames: string[];
    sourceFileByRootName: Map<string, SourceFile>;
}
