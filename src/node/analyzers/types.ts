import type { EdgeDirection, EdgeStyle, StatusKind, Visibility } from '../../core/model/types.js';

export type AnalyzerLang = 'php' | 'ts';

/** In-memory source file passed to a language analyzer (from disk or git snapshot). */
export interface SourceFile {
    path: string;
    relPath: string;
    content: string;
}

/** Extracted property or enum member belonging to an analyzed type. */
export interface AnalyzedProperty {
    visibility: Visibility;
    name: string;
    type?: string;
}

/** Extracted method signature and optional body fingerprint from an analyzed type. */
export interface AnalyzedMethod {
    id: string;
    visibility: Visibility;
    name: string;
    params: string;
    returnType?: string;
    status?: StatusKind;
    tag?: string;
    note?: string;
    /** Whitespace-collapsed body or signature fingerprint for diff detection. */
    bodySignature?: string;
}

/** Extracted class, interface, trait, or enum declaration. */
export interface AnalyzedClass {
    id: string;
    title: string;
    kind?: string;
    file: string;
    namespace: string;
    props: AnalyzedProperty[];
    methods: AnalyzedMethod[];
    status?: StatusKind;
    color?: string;
    tag?: string;
    note?: string;
}

/** Extracted relationship edge between classes or class methods. */
export interface AnalyzedEdge {
    id?: string;
    from: { nodeId: string; memberId?: string };
    to: { nodeId: string; memberId?: string };
    style: EdgeStyle;
    direction?: EdgeDirection;
    kind: string;
    label?: string;
    status?: StatusKind;
    color?: string;
}

/** Normalized dependency graph produced by a CodeAnalyzer. */
export interface AnalyzedGraph {
    classes: AnalyzedClass[];
    edges: AnalyzedEdge[];
}

/** Configuration passed to a CodeAnalyzer run. */
export interface AnalyzeOptions {
    rootDir: string;
    tsconfigPath?: string;
}

/** Pluggable AST-based code analyzer contract (TypeScript, PHP, etc.). */
export interface CodeAnalyzer {
    readonly id: string;
    readonly extensions: string[];
    analyze(files: SourceFile[], options: AnalyzeOptions): Promise<AnalyzedGraph>;
}
