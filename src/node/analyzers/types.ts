import type { EdgeDirection, EdgeStyle, StatusKind, Visibility } from '../../core/model/index.js';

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
    isStatic?: boolean;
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

/** Options for computing a pure structural diff between two analyzed graphs. */
export interface ComputeDiffGraphOptions {
    baseGraph: AnalyzedGraph;
    headGraph: AnalyzedGraph;
    /** Optional changed repo-relative paths; when omitted, all classes are compared. */
    changedRelPaths?: Set<string>;
    contextDepth: number;
}

/** Options for converting an `AnalyzedGraph` into a serializable `Diagram`. */
export interface GraphToDiagramOptions {
    title: string;
    includeLegend?: boolean;
    detectLayers?: boolean;
    note?: string;
}

/** Options for generating a class diagram from a git diff reference or commit range. */
export interface GenerateDiffDiagramOptions {
    repoDir: string;
    diffRef: string;
    paths?: string[];
    langs: AnalyzerLang[];
    contextDepth: number;
    detectLayers?: boolean;
    title?: string;
}
