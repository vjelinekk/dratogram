import type Parser from 'web-tree-sitter';
import type { AnalyzedClass, AnalyzedMethod, AnalyzedProperty } from '../types.js';

export interface MethodImpl {
    memberId: string;
    bodyNode: Parser.SyntaxNode;
    localParamTypes: Map<string, string[]>;
}

export interface ExtractedPhpEntry {
    analyzed: AnalyzedClass;
    fqn: string;
    namespace: string;
    useAliases: Map<string, string>;
    extendsRaw: string[];
    implementsRaw: string[];
    traitsRaw: string[];
    ctorParamTypesRaw: string[][];
    injectPropTargetsRaw: string[][];
    nonInjectPropTargetsRaw: string[][];
    propTypeRefs: Map<string, string[]>;
    methodByNameLower: Map<string, string>;
    methodImpls: MethodImpl[];
    extendsEntries: ExtractedPhpEntry[];
    traitEntries: ExtractedPhpEntry[];
}

export interface MemberExtractionContext {
    addProp: (prop: AnalyzedProperty) => void;
    methods: AnalyzedMethod[];
    usedMethodIds: Set<string>;
    methodByNameLower: Map<string, string>;
    methodImpls: MethodImpl[];
    ctorParamTypesRaw: string[][];
    injectPropTargetsRaw: string[][];
    nonInjectPropTargetsRaw: string[][];
    propTypeRefs: Map<string, string[]>;
}
