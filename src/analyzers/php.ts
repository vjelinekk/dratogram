import { createRequire } from 'node:module';
import path from 'node:path';
import Parser from 'web-tree-sitter';
import type { Visibility } from '../core/model/types.js';
import {
  buildQualifiedId,
  sanitizeDslText,
  sanitizeIdentSegment,
} from './graphToDiagram.js';
import type {
  AnalyzeOptions,
  AnalyzedClass,
  AnalyzedEdge,
  AnalyzedGraph,
  AnalyzedMethod,
  AnalyzedProperty,
  CodeAnalyzer,
  SourceFile,
} from './types.js';

const PHP_EXTENSIONS = ['.php'];

const PHP_BUILTIN_TYPES = new Set([
  'int',
  'float',
  'string',
  'bool',
  'array',
  'object',
  'callable',
  'iterable',
  'void',
  'never',
  'mixed',
  'null',
  'false',
  'true',
  'resource',
]);

const CLASS_LIKE_NODE_TYPES = new Set([
  'class_declaration',
  'interface_declaration',
  'trait_declaration',
  'enum_declaration',
]);

interface MethodImpl {
  memberId: string;
  bodyNode: Parser.SyntaxNode;
  localParamTypes: Map<string, string[]>;
}

interface ExtractedPhpEntry {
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

interface MemberExtractionContext {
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

let phpLanguagePromise: Promise<Parser.Language> | null = null;

async function getPhpLanguage(): Promise<Parser.Language> {
  if (!phpLanguagePromise) {
    phpLanguagePromise = (async () => {
      await Parser.init();
      const require = createRequire(import.meta.url);
      const wasmPath = require.resolve('tree-sitter-wasms/out/tree-sitter-php.wasm');
      return Parser.Language.load(wasmPath);
    })().catch((err) => {
      phpLanguagePromise = null;
      throw err;
    });
  }
  return phpLanguagePromise;
}

function isPhpFile(file: SourceFile): boolean {
  const target = (file.relPath || file.path).toLowerCase();
  return target.endsWith('.php');
}

function allocateUniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let ordinal = 2;
  while (used.has(`${base}_${ordinal}`)) {
    ordinal += 1;
  }
  const unique = `${base}_${ordinal}`;
  used.add(unique);
  return unique;
}

function stripNamespaceSlashes(raw: string): string {
  return raw.trim().replace(/^\\+|\\+$/g, '');
}

function extractVisibility(node: Parser.SyntaxNode): Visibility {
  for (const child of node.namedChildren) {
    if (child.type === 'visibility_modifier') {
      const mod = child.text.trim().toLowerCase();
      if (mod === 'private') return '-';
      if (mod === 'protected') return '#';
      return '+';
    }
  }
  return '+';
}

function extractVarName(varNode: Parser.SyntaxNode): string {
  const nameChild =
    varNode.childForFieldName('name') ??
    varNode.namedChildren.find((c) => c.type === 'name');
  if (nameChild) return nameChild.text;
  return varNode.text.replace(/^\$+/, '');
}

function hasInjectAttribute(node: Parser.SyntaxNode): boolean {
  const attrList = node.childForFieldName('attributes');
  if (!attrList) return false;
  for (const attr of attrList.descendantsOfType('attribute')) {
    const nameNode = attr.namedChildren.find(
      (c) => c.type === 'name' || c.type === 'qualified_name',
    );
    if (!nameNode) continue;
    const segments = stripNamespaceSlashes(nameNode.text).split('\\');
    if (segments[segments.length - 1]?.toLowerCase() === 'inject') {
      return true;
    }
  }
  return false;
}

function collectTypeRefs(typeNode: Parser.SyntaxNode | null): string[] {
  if (!typeNode) return [];
  const refs: string[] = [];
  for (const named of typeNode.descendantsOfType('named_type')) {
    const raw = named.text.trim();
    if (raw.length > 0) refs.push(raw);
  }
  if (typeNode.type === 'named_type' && refs.length === 0) {
    const raw = typeNode.text.trim();
    if (raw.length > 0) refs.push(raw);
  }
  return refs;
}

function extractClauseTypeNames(clauseNode: Parser.SyntaxNode): string[] {
  const names: string[] = [];
  for (const child of clauseNode.namedChildren) {
    if (child.type === 'name' || child.type === 'qualified_name') {
      const text = child.text.trim();
      if (text.length > 0) names.push(text);
    }
  }
  return names;
}

function resolvePhpName(
  rawName: string,
  namespace: string,
  useAliases: Map<string, string>,
  selfFqn?: string,
  parentFqn?: string,
): string | undefined {
  const trimmed = rawName.trim();
  if (trimmed.length === 0) return undefined;

  const lower = trimmed.toLowerCase();
  if (lower === 'self' || lower === 'static') return selfFqn;
  if (lower === 'parent') return parentFqn;

  if (trimmed.startsWith('\\')) {
    const clean = stripNamespaceSlashes(trimmed);
    return clean.length > 0 && !PHP_BUILTIN_TYPES.has(clean.toLowerCase()) ? clean : undefined;
  }

  if (PHP_BUILTIN_TYPES.has(lower)) return undefined;

  const segments = trimmed.split('\\').filter((s) => s.length > 0);
  if (segments.length === 0) return undefined;

  const aliased = useAliases.get(segments[0].toLowerCase());
  if (aliased) {
    return segments.length === 1 ? aliased : `${aliased}\\${segments.slice(1).join('\\')}`;
  }

  return namespace.length > 0 ? `${namespace}\\${segments.join('\\')}` : segments.join('\\');
}

function hasFunctionOrConstKeyword(node: Parser.SyntaxNode): boolean {
  return node.children.some((c) => !c.isNamed && (c.type === 'function' || c.type === 'const'));
}

function findUseTargetNode(node: Parser.SyntaxNode): Parser.SyntaxNode | undefined {
  return node.namedChildren.find(
    (c) =>
      c.type === 'qualified_name' ||
      c.type === 'namespace_name' ||
      c.type === 'name',
  );
}

function registerUseClause(
  clauseNode: Parser.SyntaxNode,
  prefix: string,
  useAliases: Map<string, string>,
): void {
  const targetNode = findUseTargetNode(clauseNode);
  if (!targetNode) return;

  const rawTarget = stripNamespaceSlashes(targetNode.text);
  if (rawTarget.length === 0) return;

  const fqn = prefix.length > 0 ? `${prefix}\\${rawTarget}` : rawTarget;
  const aliasClause = clauseNode.namedChildren.find((c) => c.type === 'namespace_aliasing_clause');
  const aliasName =
    aliasClause?.namedChildren.find((c) => c.type === 'name')?.text ??
    rawTarget.split('\\').pop() ??
    rawTarget;
  useAliases.set(aliasName.toLowerCase(), fqn);
}

function extractUseDeclaration(
  useDecl: Parser.SyntaxNode,
  useAliases: Map<string, string>,
): void {
  if (hasFunctionOrConstKeyword(useDecl)) return;

  const groupNode = useDecl.namedChildren.find((c) => c.type === 'namespace_use_group');
  if (groupNode) {
    const prefixNode = findUseTargetNode(useDecl);
    const prefix = prefixNode ? stripNamespaceSlashes(prefixNode.text) : '';
    for (const clause of groupNode.namedChildren) {
      if (clause.type === 'namespace_use_group_clause' && !hasFunctionOrConstKeyword(clause)) {
        registerUseClause(clause, prefix, useAliases);
      }
    }
    return;
  }

  for (const clause of useDecl.namedChildren) {
    if (clause.type === 'namespace_use_clause') {
      registerUseClause(clause, '', useAliases);
    }
  }
}

function recordCtorBodyPropertyAssignments(
  bodyNode: Parser.SyntaxNode,
  paramTypes: Map<string, string[]>,
  propTypeRefs: Map<string, string[]>,
): void {
  for (const assign of bodyNode.descendantsOfType('assignment_expression')) {
    const left = assign.childForFieldName('left');
    const right = assign.childForFieldName('right');
    if (left?.type !== 'member_access_expression' || right?.type !== 'variable_name') {
      continue;
    }
    const obj = left.childForFieldName('object');
    const prop = left.childForFieldName('name');
    if (obj?.type !== 'variable_name' || extractVarName(obj) !== 'this' || prop?.type !== 'name') {
      continue;
    }
    const propName = prop.text;
    const existing = propTypeRefs.get(propName);
    if (existing && existing.length > 0) continue;
    const rhsTypes = paramTypes.get(extractVarName(right));
    if (rhsTypes && rhsTypes.length > 0) {
      propTypeRefs.set(propName, rhsTypes);
      propTypeRefs.set(sanitizeIdentSegment(propName), rhsTypes);
    }
  }
}

function parseFormalParameters(
  paramsNode: Parser.SyntaxNode | null,
  ctx: MemberExtractionContext,
  isConstructor: boolean,
): { paramsText: string; localParamTypes: Map<string, string[]> } {
  const formatted: string[] = [];
  const localParamTypes = new Map<string, string[]>();
  if (!paramsNode) {
    return { paramsText: '', localParamTypes };
  }

  for (const param of paramsNode.namedChildren) {
    if (
      param.type !== 'simple_parameter' &&
      param.type !== 'property_promotion_parameter' &&
      param.type !== 'variadic_parameter'
    ) {
      continue;
    }

    const typeNode = param.childForFieldName('type');
    const typeText = typeNode ? sanitizeDslText(typeNode.text) : undefined;
    const typeRefs = collectTypeRefs(typeNode);

    const varNode = param.childForFieldName('name');
    const rawName = varNode ? extractVarName(varNode) : '';
    const cleanName = sanitizeIdentSegment(rawName);
    const hasDefault = param.childForFieldName('default_value') !== null;
    const isVariadic = param.type === 'variadic_parameter';
    const hasRef = param.childForFieldName('reference_modifier') !== null;

    const prefix = `${isVariadic ? '...' : ''}${hasRef ? '&' : ''}`;
    const optional = hasDefault ? '?' : '';
    formatted.push(
      typeText && typeText.length > 0
        ? `${prefix}${cleanName}${optional}: ${typeText}`
        : `${prefix}${cleanName}${optional}`,
    );

    if (typeRefs.length > 0 && rawName.length > 0) {
      localParamTypes.set(rawName, typeRefs);
    }

    if (isConstructor) {
      if (typeRefs.length > 0) {
        ctx.ctorParamTypesRaw.push(typeRefs);
      }
      if (param.type === 'property_promotion_parameter' && rawName.length > 0) {
        const visibility = extractVisibility(param);
        ctx.addProp({
          visibility,
          name: cleanName,
          ...(typeText && typeText.length > 0 ? { type: typeText } : {}),
        });
        if (typeRefs.length > 0) {
          ctx.propTypeRefs.set(rawName, typeRefs);
          ctx.propTypeRefs.set(cleanName, typeRefs);
        }
      }
    }
  }

  return { paramsText: formatted.join(', '), localParamTypes };
}

function extractEnumCase(member: Parser.SyntaxNode, ctx: MemberExtractionContext): void {
  const caseNameRaw = member.childForFieldName('name')?.text.trim() ?? '';
  if (caseNameRaw.length === 0) return;
  const caseName = sanitizeIdentSegment(caseNameRaw);
  const valueNode = member.childForFieldName('value');
  const caseType = valueNode ? sanitizeDslText(valueNode.text) : undefined;
  ctx.addProp({
    visibility: '',
    name: caseName,
    ...(caseType && caseType.length > 0 ? { type: caseType } : {}),
  });
}

function extractPropertyMember(member: Parser.SyntaxNode, ctx: MemberExtractionContext): void {
  const visibility = extractVisibility(member);
  const typeNode = member.childForFieldName('type');
  const typeText = typeNode ? sanitizeDslText(typeNode.text) : undefined;
  const typeRefs = collectTypeRefs(typeNode);
  const isInject = hasInjectAttribute(member);

  for (const elem of member.namedChildren) {
    if (elem.type !== 'property_element') continue;
    const varNode = elem.namedChildren.find((c) => c.type === 'variable_name');
    if (!varNode) continue;
    const rawPropName = extractVarName(varNode);
    const cleanPropName = sanitizeIdentSegment(rawPropName);
    ctx.addProp({
      visibility,
      name: cleanPropName,
      ...(typeText && typeText.length > 0 ? { type: typeText } : {}),
    });
    if (typeRefs.length > 0) {
      ctx.propTypeRefs.set(rawPropName, typeRefs);
      ctx.propTypeRefs.set(cleanPropName, typeRefs);
      if (isInject) {
        ctx.injectPropTargetsRaw.push(typeRefs);
      } else {
        ctx.nonInjectPropTargetsRaw.push(typeRefs);
      }
    }
  }
}

function extractMethodMember(member: Parser.SyntaxNode, ctx: MemberExtractionContext): void {
  const rawMethodName = member.childForFieldName('name')?.text.trim() ?? '';
  if (rawMethodName.length === 0) return;

  const cleanMethodName = sanitizeIdentSegment(rawMethodName);
  const methodId = allocateUniqueId(cleanMethodName, ctx.usedMethodIds);
  if (!ctx.methodByNameLower.has(rawMethodName.toLowerCase())) {
    ctx.methodByNameLower.set(rawMethodName.toLowerCase(), methodId);
  }

  const visibility = extractVisibility(member);
  const isConstructor = rawMethodName.toLowerCase() === '__construct';
  const { paramsText, localParamTypes } = parseFormalParameters(
    member.childForFieldName('parameters'),
    ctx,
    isConstructor,
  );

  const returnNode = member.childForFieldName('return_type');
  const returnType = returnNode ? sanitizeDslText(returnNode.text) : undefined;
  const methodBody = member.childForFieldName('body');
  const bodySignature = methodBody ? methodBody.text.replace(/\s+/g, ' ').trim() : undefined;

  if (isConstructor && methodBody) {
    recordCtorBodyPropertyAssignments(methodBody, localParamTypes, ctx.propTypeRefs);
  }

  ctx.methods.push({
    id: methodId,
    visibility,
    name: cleanMethodName,
    params: paramsText,
    ...(returnType && returnType.length > 0 ? { returnType } : {}),
    ...(bodySignature ? { bodySignature } : {}),
  });

  if (methodBody) {
    ctx.methodImpls.push({
      memberId: methodId,
      bodyNode: methodBody,
      localParamTypes,
    });
  }
}

function extractClassLikeEntry(
  decl: Parser.SyntaxNode,
  relPath: string,
  namespace: string,
  useAliases: Map<string, string>,
  usedClassIds: Set<string>,
): ExtractedPhpEntry | undefined {
  const title = decl.childForFieldName('name')?.text.trim() ?? '';
  if (title.length === 0) return undefined;

  const kind = decl.type.replace(/_declaration$/, '');
  const fqn = namespace.length > 0 ? `${namespace}\\${title}` : title;
  const dirPart = path.posix.dirname(relPath);
  const idBase = namespace.length > 0
    ? buildQualifiedId(namespace, title)
    : buildQualifiedId(dirPart === '.' ? '' : dirPart, title);
  const classId = allocateUniqueId(idBase, usedClassIds);

  const extendsRaw: string[] = [];
  const implementsRaw: string[] = [];
  const traitsRaw: string[] = [];
  for (const child of decl.namedChildren) {
    if (child.type === 'base_clause') extendsRaw.push(...extractClauseTypeNames(child));
    else if (child.type === 'class_interface_clause') {
      implementsRaw.push(...extractClauseTypeNames(child));
    }
  }

  const props: AnalyzedProperty[] = [];
  const seenPropNames = new Set<string>();
  const ctx: MemberExtractionContext = {
    addProp: (prop) => {
      if (seenPropNames.has(prop.name)) return;
      seenPropNames.add(prop.name);
      props.push(prop);
    },
    methods: [],
    usedMethodIds: new Set<string>(),
    methodByNameLower: new Map<string, string>(),
    methodImpls: [],
    ctorParamTypesRaw: [],
    injectPropTargetsRaw: [],
    nonInjectPropTargetsRaw: [],
    propTypeRefs: new Map<string, string[]>(),
  };

  const bodyList = decl.childForFieldName('body');
  if (bodyList) {
    for (const member of bodyList.namedChildren) {
      if (member.type === 'use_declaration') traitsRaw.push(...extractClauseTypeNames(member));
      else if (member.type === 'enum_case') extractEnumCase(member, ctx);
      else if (member.type === 'property_declaration') extractPropertyMember(member, ctx);
      else if (member.type === 'method_declaration') extractMethodMember(member, ctx);
    }
  }

  return {
    analyzed: {
      id: classId,
      title,
      kind,
      file: relPath,
      namespace,
      props,
      methods: ctx.methods,
    },
    fqn,
    namespace,
    useAliases,
    extendsRaw,
    implementsRaw,
    traitsRaw,
    ctorParamTypesRaw: ctx.ctorParamTypesRaw,
    injectPropTargetsRaw: ctx.injectPropTargetsRaw,
    nonInjectPropTargetsRaw: ctx.nonInjectPropTargetsRaw,
    propTypeRefs: ctx.propTypeRefs,
    methodByNameLower: ctx.methodByNameLower,
    methodImpls: ctx.methodImpls,
    extendsEntries: [],
    traitEntries: [],
  };
}

function collectScopeDeclarations(
  nodes: Parser.SyntaxNode[],
  relPath: string,
  initialNamespace: string,
  initialAliases: Map<string, string>,
  usedClassIds: Set<string>,
  entries: ExtractedPhpEntry[],
): void {
  let currentNamespace = initialNamespace;
  let currentAliases = initialAliases;

  const visitStatement = (node: Parser.SyntaxNode): void => {
    if (node.type === 'namespace_definition') {
      const nsNameNode = node.childForFieldName('name');
      const nsName = nsNameNode ? stripNamespaceSlashes(nsNameNode.text) : '';
      const body = node.childForFieldName('body');
      if (body) {
        collectScopeDeclarations(
          body.namedChildren,
          relPath,
          nsName,
          new Map<string, string>(),
          usedClassIds,
          entries,
        );
      } else {
        currentNamespace = nsName;
        currentAliases = new Map<string, string>();
      }
      return;
    }

    if (node.type === 'namespace_use_declaration') {
      extractUseDeclaration(node, currentAliases);
      return;
    }

    if (CLASS_LIKE_NODE_TYPES.has(node.type)) {
      const entry = extractClassLikeEntry(
        node,
        relPath,
        currentNamespace,
        currentAliases,
        usedClassIds,
      );
      if (entry) entries.push(entry);
      return;
    }

    if (
      node.type === 'compound_statement' ||
      node.type === 'if_statement' ||
      node.type === 'else_clause' ||
      node.type === 'else_if_clause'
    ) {
      for (const child of node.namedChildren) {
        visitStatement(child);
      }
    }
  };

  for (const node of nodes) {
    visitStatement(node);
  }
}

function lookupEntry(
  fqn: string,
  byFqn: Map<string, ExtractedPhpEntry>,
  byFqnLower: Map<string, ExtractedPhpEntry>,
): ExtractedPhpEntry | undefined {
  return byFqn.get(fqn) ?? byFqnLower.get(fqn.toLowerCase());
}

function resolveRefToEntry(
  rawRef: string,
  contextEntry: ExtractedPhpEntry,
  byFqn: Map<string, ExtractedPhpEntry>,
  byFqnLower: Map<string, ExtractedPhpEntry>,
): ExtractedPhpEntry | undefined {
  const parentFqn = contextEntry.extendsEntries[0]?.fqn;
  const fqn = resolvePhpName(
    rawRef,
    contextEntry.namespace,
    contextEntry.useAliases,
    contextEntry.fqn,
    parentFqn,
  );
  if (!fqn) return undefined;
  return lookupEntry(fqn, byFqn, byFqnLower);
}

function resolveMethodOnEntry(
  target: ExtractedPhpEntry,
  methodName: string,
  visited = new Set<string>(),
): { nodeId: string; memberId: string } | undefined {
  if (visited.has(target.analyzed.id)) return undefined;
  visited.add(target.analyzed.id);

  const direct = target.methodByNameLower.get(methodName.toLowerCase());
  if (direct) {
    return { nodeId: target.analyzed.id, memberId: direct };
  }

  for (const traitEntry of target.traitEntries) {
    const hit = resolveMethodOnEntry(traitEntry, methodName, visited);
    if (hit) return hit;
  }

  for (const parentEntry of target.extendsEntries) {
    const hit = resolveMethodOnEntry(parentEntry, methodName, visited);
    if (hit) return hit;
  }

  return undefined;
}

function resolvePropertyTargets(
  entry: ExtractedPhpEntry,
  propName: string,
  byFqn: Map<string, ExtractedPhpEntry>,
  byFqnLower: Map<string, ExtractedPhpEntry>,
  visited = new Set<string>(),
): ExtractedPhpEntry[] {
  if (visited.has(entry.analyzed.id)) return [];
  visited.add(entry.analyzed.id);

  const refs = entry.propTypeRefs.get(propName);
  if (refs && refs.length > 0) {
    const resolved: ExtractedPhpEntry[] = [];
    for (const ref of refs) {
      const target = resolveRefToEntry(ref, entry, byFqn, byFqnLower);
      if (target) resolved.push(target);
    }
    if (resolved.length > 0) return resolved;
  }

  for (const traitEntry of entry.traitEntries) {
    const hit = resolvePropertyTargets(traitEntry, propName, byFqn, byFqnLower, visited);
    if (hit.length > 0) return hit;
  }

  for (const parentEntry of entry.extendsEntries) {
    const hit = resolvePropertyTargets(parentEntry, propName, byFqn, byFqnLower, visited);
    if (hit.length > 0) return hit;
  }

  return [];
}

function resolveMethodsAcrossEntries(
  entries: ExtractedPhpEntry[],
  methodName: string,
): Array<{ nodeId: string; memberId: string }> {
  const targets: Array<{ nodeId: string; memberId: string }> = [];
  for (const targetEntry of entries) {
    const resolvedMethod = resolveMethodOnEntry(targetEntry, methodName);
    if (resolvedMethod) targets.push(resolvedMethod);
  }
  return targets;
}

function resolveMemberCallTargets(
  callNode: Parser.SyntaxNode,
  entry: ExtractedPhpEntry,
  localParamTypes: Map<string, string[]>,
  byFqn: Map<string, ExtractedPhpEntry>,
  byFqnLower: Map<string, ExtractedPhpEntry>,
): Array<{ nodeId: string; memberId: string }> {
  const nameNode = callNode.childForFieldName('name');
  if (nameNode?.type !== 'name') return [];
  const objNode = callNode.childForFieldName('object');
  if (!objNode) return [];

  const targetEntries: ExtractedPhpEntry[] = [];

  if (objNode.type === 'variable_name') {
    const varName = extractVarName(objNode);
    if (varName === 'this') {
      targetEntries.push(entry);
    } else {
      const paramRefs = localParamTypes.get(varName);
      if (!paramRefs) return [];
      for (const ref of paramRefs) {
        const resolved = resolveRefToEntry(ref, entry, byFqn, byFqnLower);
        if (resolved) targetEntries.push(resolved);
      }
    }
  } else if (
    objNode.type === 'member_access_expression' ||
    objNode.type === 'nullsafe_member_access_expression'
  ) {
    const innerObj = objNode.childForFieldName('object');
    const propNode = objNode.childForFieldName('name');
    if (
      innerObj?.type !== 'variable_name' ||
      extractVarName(innerObj) !== 'this' ||
      propNode?.type !== 'name'
    ) {
      return [];
    }
    targetEntries.push(
      ...resolvePropertyTargets(entry, propNode.text, byFqn, byFqnLower),
    );
  } else {
    return [];
  }

  return resolveMethodsAcrossEntries(targetEntries, nameNode.text);
}

function resolveScopedCallTargets(
  callNode: Parser.SyntaxNode,
  entry: ExtractedPhpEntry,
  byFqn: Map<string, ExtractedPhpEntry>,
  byFqnLower: Map<string, ExtractedPhpEntry>,
): Array<{ nodeId: string; memberId: string }> {
  const scopeNode = callNode.childForFieldName('scope');
  const nameNode = callNode.childForFieldName('name');
  if (!scopeNode || nameNode?.type !== 'name') return [];

  const targetEntries: ExtractedPhpEntry[] = [];
  if (scopeNode.type === 'relative_scope') {
    const scopeText = scopeNode.text.trim().toLowerCase();
    if (scopeText === 'self' || scopeText === 'static') {
      targetEntries.push(entry);
    } else if (scopeText === 'parent') {
      targetEntries.push(...entry.extendsEntries);
    }
  } else if (scopeNode.type === 'name' || scopeNode.type === 'qualified_name') {
    const resolved = resolveRefToEntry(scopeNode.text, entry, byFqn, byFqnLower);
    if (resolved) targetEntries.push(resolved);
  } else {
    return [];
  }

  return resolveMethodsAcrossEntries(targetEntries, nameNode.text);
}

function scanCallsInMethodBody(
  bodyNode: Parser.SyntaxNode,
  fromMemberId: string,
  entry: ExtractedPhpEntry,
  localParamTypes: Map<string, string[]>,
  byFqn: Map<string, ExtractedPhpEntry>,
  byFqnLower: Map<string, ExtractedPhpEntry>,
  addEdge: (edge: AnalyzedEdge) => void,
): void {
  const emitCalls = (targets: Array<{ nodeId: string; memberId: string }>): void => {
    for (const target of targets) {
      if (target.nodeId === entry.analyzed.id && target.memberId === fromMemberId) continue;
      addEdge({
        from: { nodeId: entry.analyzed.id, memberId: fromMemberId },
        to: target,
        style: 'solid',
        direction: 'forward',
        kind: 'call',
      });
    }
  };

  const visit = (node: Parser.SyntaxNode): void => {
    if (CLASS_LIKE_NODE_TYPES.has(node.type)) return;
    if (
      (node.type === 'declaration_list' || node.type === 'enum_declaration_list') &&
      node.parent?.type === 'object_creation_expression'
    ) {
      return;
    }

    if (
      node.type === 'member_call_expression' ||
      node.type === 'nullsafe_member_call_expression'
    ) {
      emitCalls(resolveMemberCallTargets(node, entry, localParamTypes, byFqn, byFqnLower));
    } else if (node.type === 'scoped_call_expression') {
      emitCalls(resolveScopedCallTargets(node, entry, byFqn, byFqnLower));
    }

    for (const child of node.namedChildren) {
      visit(child);
    }
  };

  visit(bodyNode);
}

function buildRelationships(entries: ExtractedPhpEntry[]): AnalyzedEdge[] {
  const byFqn = new Map<string, ExtractedPhpEntry>();
  const byFqnLower = new Map<string, ExtractedPhpEntry>();

  for (const entry of entries) {
    if (!byFqn.has(entry.fqn)) byFqn.set(entry.fqn, entry);
    const lower = entry.fqn.toLowerCase();
    if (!byFqnLower.has(lower)) byFqnLower.set(lower, entry);
  }

  for (const entry of entries) {
    for (const rawExtends of entry.extendsRaw) {
      const target = resolveRefToEntry(rawExtends, entry, byFqn, byFqnLower);
      if (target && target.analyzed.id !== entry.analyzed.id) {
        entry.extendsEntries.push(target);
      }
    }
    for (const rawTrait of entry.traitsRaw) {
      const target = resolveRefToEntry(rawTrait, entry, byFqn, byFqnLower);
      if (target && target.analyzed.id !== entry.analyzed.id) {
        entry.traitEntries.push(target);
      }
    }
  }

  const edges: AnalyzedEdge[] = [];
  const seenEdgeKeys = new Set<string>();
  const addEdge = (edge: AnalyzedEdge): void => {
    const key = [
      edge.from.nodeId,
      edge.from.memberId ?? '',
      edge.to.nodeId,
      edge.to.memberId ?? '',
      edge.style,
      edge.kind,
    ].join('|');
    if (seenEdgeKeys.has(key)) return;
    seenEdgeKeys.add(key);
    edges.push(edge);
  };

  for (const entry of entries) {
    const fromId = entry.analyzed.id;

    for (const parentEntry of entry.extendsEntries) {
      addEdge({
        from: { nodeId: fromId },
        to: { nodeId: parentEntry.analyzed.id },
        style: 'dashed',
        direction: 'forward',
        kind: 'extends',
        label: 'extends',
      });
    }

    for (const rawImplements of entry.implementsRaw) {
      const target = resolveRefToEntry(rawImplements, entry, byFqn, byFqnLower);
      if (target && target.analyzed.id !== fromId) {
        addEdge({
          from: { nodeId: fromId },
          to: { nodeId: target.analyzed.id },
          style: 'dashed',
          direction: 'forward',
          kind: 'implements',
          label: 'implements',
        });
      }
    }

    for (const traitEntry of entry.traitEntries) {
      addEdge({
        from: { nodeId: fromId },
        to: { nodeId: traitEntry.analyzed.id },
        style: 'dashed',
        direction: 'forward',
        kind: 'uses',
        label: 'uses',
      });
    }

    const diTargets = new Set<string>();
    const addDiTargets = (refGroups: string[][]): void => {
      for (const refs of refGroups) {
        for (const ref of refs) {
          const target = resolveRefToEntry(ref, entry, byFqn, byFqnLower);
          if (!target || target.analyzed.id === fromId || diTargets.has(target.analyzed.id)) {
            continue;
          }
          diTargets.add(target.analyzed.id);
          addEdge({
            from: { nodeId: fromId },
            to: { nodeId: target.analyzed.id },
            style: 'dashed',
            direction: 'forward',
            kind: 'di',
            label: 'DI',
          });
        }
      }
    };

    addDiTargets(entry.ctorParamTypesRaw);
    addDiTargets(entry.injectPropTargetsRaw);

    for (const refs of entry.nonInjectPropTargetsRaw) {
      for (const ref of refs) {
        const target = resolveRefToEntry(ref, entry, byFqn, byFqnLower);
        if (!target || target.analyzed.id === fromId || diTargets.has(target.analyzed.id)) {
          continue;
        }
        addEdge({
          from: { nodeId: fromId },
          to: { nodeId: target.analyzed.id },
          style: 'dashed',
          direction: 'forward',
          kind: 'uses',
          label: 'uses',
        });
      }
    }

    for (const impl of entry.methodImpls) {
      scanCallsInMethodBody(
        impl.bodyNode,
        impl.memberId,
        entry,
        impl.localParamTypes,
        byFqn,
        byFqnLower,
        addEdge,
      );
    }
  }

  return edges;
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
