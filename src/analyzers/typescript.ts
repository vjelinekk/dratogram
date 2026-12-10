import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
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

const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts'];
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

interface VirtualRegistry {
  overrideByPath: Map<string, SourceFile>;
  virtualDirs: Set<string>;
  rootNames: string[];
  sourceFileByRootName: Map<string, SourceFile>;
}

interface ExtractedDeclEntry {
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

function normalizePath(p: string): string {
  return path.resolve(p).replace(/\\/g, '/');
}

function tryRealpath(p: string): string | undefined {
  try {
    return fs.realpathSync(p).replace(/\\/g, '/');
  } catch {
    return undefined;
  }
}

function buildVirtualRegistry(files: SourceFile[], rootDir: string): VirtualRegistry {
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

function loadCompilerOptions(rootDir: string, explicitTsconfig?: string): ts.CompilerOptions {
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

function createInMemoryCompilerHost(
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
        const sf = ts.createSourceFile(fileName, hit.content, languageVersionOrOptions, true);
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

  host.resolveModuleNames = (
    moduleNames: string[],
    containingFile: string,
    _reusedNames: string[] | undefined,
    redirectedReference: ts.ResolvedProjectReference | undefined,
    options: ts.CompilerOptions,
  ): Array<ts.ResolvedModule | undefined> => {
    return moduleNames.map((moduleName) => {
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
  };

  return host;
}

function getMemberVisibility(node: ts.Node, nameNode?: ts.PropertyName): Visibility {
  if (nameNode && ts.isPrivateIdentifier(nameNode)) {
    return '-';
  }
  if (ts.canHaveModifiers(node)) {
    const mods = ts.getModifiers(node);
    if (mods) {
      for (const mod of mods) {
        if (mod.kind === ts.SyntaxKind.PrivateKeyword) return '-';
        if (mod.kind === ts.SyntaxKind.ProtectedKeyword) return '#';
        if (mod.kind === ts.SyntaxKind.PublicKeyword) return '+';
      }
    }
  }
  return '+';
}

function extractPropertyName(nameNode: ts.PropertyName, sf: ts.SourceFile): string {
  if (ts.isPrivateIdentifier(nameNode)) {
    return sanitizeIdentSegment(nameNode.text.replace(/^#/, ''));
  }
  if (ts.isIdentifier(nameNode)) {
    return sanitizeIdentSegment(nameNode.text);
  }
  if (ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode)) {
    return sanitizeIdentSegment(nameNode.text);
  }
  return sanitizeIdentSegment(nameNode.getText(sf));
}

function formatTypeNodeOrInferred(
  typeNode: ts.TypeNode | undefined,
  locationNode: ts.Node,
  sf: ts.SourceFile,
  checker: ts.TypeChecker,
): string | undefined {
  if (typeNode) {
    return sanitizeDslText(typeNode.getText(sf));
  }
  const type = checker.getTypeAtLocation(locationNode);
  const raw = checker.typeToString(
    type,
    locationNode,
    ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
  );
  const cleaned = sanitizeDslText(raw);
  return cleaned.length > 0 ? cleaned : undefined;
}

function formatParameterList(
  params: readonly ts.ParameterDeclaration[],
  sf: ts.SourceFile,
  checker: ts.TypeChecker,
): string {
  const formatted: string[] = [];
  for (const param of params) {
    const rest = param.dotDotDotToken ? '...' : '';
    const nameText = sanitizeDslText(param.name.getText(sf));
    const optional = param.questionToken || param.initializer ? '?' : '';
    const typeText = formatTypeNodeOrInferred(param.type, param, sf, checker);
    formatted.push(typeText ? `${rest}${nameText}${optional}: ${typeText}` : `${rest}${nameText}${optional}`);
  }
  return formatted.join(', ');
}

function formatReturnType(
  sigDecl: ts.SignatureDeclaration,
  sf: ts.SourceFile,
  checker: ts.TypeChecker,
): string | undefined {
  if (sigDecl.type) {
    return sanitizeDslText(sigDecl.type.getText(sf));
  }
  const signature = checker.getSignatureFromDeclaration(sigDecl);
  if (!signature) return undefined;
  const retType = checker.getReturnTypeOfSignature(signature);
  const raw = checker.typeToString(
    retType,
    sigDecl,
    ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope,
  );
  const cleaned = sanitizeDslText(raw);
  return cleaned.length > 0 ? cleaned : undefined;
}

function computeBodySignature(body: ts.Block | undefined, sf: ts.SourceFile): string | undefined {
  if (!body) return undefined;
  return body.getText(sf).replace(/\s+/g, ' ').trim();
}

function allocateMethodId(baseName: string, usedIds: Set<string>): string {
  const safeBase = sanitizeIdentSegment(baseName);
  if (!usedIds.has(safeBase)) {
    usedIds.add(safeBase);
    return safeBase;
  }
  let ordinal = 2;
  while (usedIds.has(`${safeBase}_${ordinal}`)) {
    ordinal += 1;
  }
  const unique = `${safeBase}_${ordinal}`;
  usedIds.add(unique);
  return unique;
}

function hasStaticModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return Boolean(ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword));
}

function isParameterProperty(param: ts.ParameterDeclaration): boolean {
  if (!ts.canHaveModifiers(param)) return false;
  const mods = ts.getModifiers(param);
  if (!mods) return false;
  return mods.some(
    (m) =>
      m.kind === ts.SyntaxKind.PrivateKeyword ||
      m.kind === ts.SyntaxKind.ProtectedKeyword ||
      m.kind === ts.SyntaxKind.PublicKeyword ||
      m.kind === ts.SyntaxKind.ReadonlyKeyword,
  );
}

function collectTypeClassIds(
  type: ts.Type,
  checker: ts.TypeChecker,
  declToClassId: Map<ts.Node, string>,
  visited = new Set<ts.Type>(),
  out = new Set<string>(),
): Set<string> {
  if (visited.has(type)) return out;
  visited.add(type);

  const checkSymbol = (sym: ts.Symbol | undefined): void => {
    if (!sym) return;
    const resolved =
      sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
    for (const decl of resolved.declarations ?? []) {
      const classId = declToClassId.get(decl);
      if (classId) out.add(classId);
    }
  };

  checkSymbol(type.getSymbol());
  checkSymbol(type.aliasSymbol);

  if (type.isUnionOrIntersection()) {
    for (const member of type.types) {
      collectTypeClassIds(member, checker, declToClassId, visited, out);
    }
  }

  const typeArgs = (type as ts.TypeReference).typeArguments
    ?? checker.getTypeArguments(type as ts.TypeReference);
  if (typeArgs && typeArgs.length > 0) {
    for (const arg of typeArgs) {
      collectTypeClassIds(arg, checker, declToClassId, visited, out);
    }
  }

  return out;
}

function extractDeclaration(
  decl: ts.ClassDeclaration | ts.InterfaceDeclaration | ts.EnumDeclaration,
  sf: ts.SourceFile,
  relPath: string,
  nsChain: string[],
  checker: ts.TypeChecker,
  usedClassIds: Set<string>,
  declToClassId: Map<ts.Node, string>,
  declToMethodTarget: Map<ts.Node, { nodeId: string; memberId: string }>,
): ExtractedDeclEntry {
  const fileDir = path.posix.dirname(relPath);
  const baseDir = fileDir === '.' ? '' : fileDir;
  const namespace = nsChain.length > 0
    ? [baseDir, ...nsChain].filter(Boolean).join('/')
    : baseDir;

  const fallbackStem = path.posix.basename(relPath, path.posix.extname(relPath));
  const title = decl.name?.text ?? (fallbackStem || 'DefaultExport');
  const baseId = buildQualifiedId(namespace, title);

  let classId = baseId;
  if (usedClassIds.has(classId)) {
    let ordinal = 2;
    while (usedClassIds.has(`${baseId}_${ordinal}`)) {
      ordinal += 1;
    }
    classId = `${baseId}_${ordinal}`;
  }
  usedClassIds.add(classId);
  declToClassId.set(decl, classId);

  const props: AnalyzedProperty[] = [];
  const propNames = new Set<string>();
  const methods: AnalyzedMethod[] = [];
  const usedMethodIds = new Set<string>();
  const methodImplementations: Array<{ memberId: string; bodyNode: ts.Block }> = [];
  const extraExecutableBodies: ts.Node[] = [];

  const addProp = (prop: AnalyzedProperty): void => {
    if (propNames.has(prop.name)) return;
    propNames.add(prop.name);
    props.push(prop);
  };

  let kind: string = 'class';
  if (ts.isInterfaceDeclaration(decl)) {
    kind = 'interface';
    for (const member of decl.members) {
      if (ts.isPropertySignature(member)) {
        const name = extractPropertyName(member.name, sf);
        const type = formatTypeNodeOrInferred(member.type, member, sf, checker);
        addProp({ visibility: '+', name, ...(type ? { type } : {}) });
      } else if (ts.isMethodSignature(member)) {
        const name = extractPropertyName(member.name, sf);
        const methodId = allocateMethodId(name, usedMethodIds);
        const params = formatParameterList(member.parameters, sf, checker);
        const returnType = formatReturnType(member, sf, checker);
        methods.push({
          id: methodId,
          visibility: '+',
          name,
          params,
          ...(returnType ? { returnType } : {}),
        });
        declToMethodTarget.set(member, { nodeId: classId, memberId: methodId });
      }
    }
  } else if (ts.isEnumDeclaration(decl)) {
    kind = 'enum';
    for (const member of decl.members) {
      const name = extractPropertyName(member.name, sf);
      let type: string | undefined;
      if (
        member.initializer &&
        (ts.isStringLiteral(member.initializer) || ts.isNumericLiteral(member.initializer))
      ) {
        type = sanitizeDslText(member.initializer.getText(sf));
      }
      addProp({ visibility: '', name, ...(type ? { type } : {}) });
    }
  } else {
    // ClassDeclaration
    const overloadGroups = new Map<string, { primaryId: string; overloads: ts.MethodDeclaration[] }>();

    for (const member of decl.members) {
      if (ts.isConstructorDeclaration(member)) {
        for (const param of member.parameters) {
          if (isParameterProperty(param) && ts.isIdentifier(param.name)) {
            const name = sanitizeIdentSegment(param.name.text);
            const visibility = getMemberVisibility(param);
            const type = formatTypeNodeOrInferred(param.type, param, sf, checker);
            addProp({ visibility, name, ...(type ? { type } : {}) });
          }
        }
        if (member.body) {
          extraExecutableBodies.push(member.body);
        }
      } else if (ts.isPropertyDeclaration(member)) {
        const name = extractPropertyName(member.name, sf);
        const visibility = getMemberVisibility(member, member.name);
        const type = formatTypeNodeOrInferred(member.type, member, sf, checker);
        addProp({ visibility, name, ...(type ? { type } : {}) });
        if (member.initializer) {
          extraExecutableBodies.push(member.initializer);
        }
      } else if (ts.isMethodDeclaration(member)) {
        const name = extractPropertyName(member.name, sf);
        const visibility = getMemberVisibility(member, member.name);
        const groupKey = `${hasStaticModifier(member) ? 'static' : 'inst'}:${name}`;
        const existingGroup = overloadGroups.get(groupKey);

        if (member.body && existingGroup && existingGroup.overloads.length > 0) {
          // Overload implementation body belongs to the primary overload signature.
          const primaryId = existingGroup.primaryId;
          declToMethodTarget.set(member, { nodeId: classId, memberId: primaryId });
          const primaryMethod = methods.find((m) => m.id === primaryId);
          if (primaryMethod) {
            primaryMethod.bodySignature = computeBodySignature(member.body, sf);
          }
          methodImplementations.push({ memberId: primaryId, bodyNode: member.body });
          overloadGroups.delete(groupKey);
          continue;
        }

        const methodId = allocateMethodId(name, usedMethodIds);
        const params = formatParameterList(member.parameters, sf, checker);
        const returnType = formatReturnType(member, sf, checker);
        const bodySignature = computeBodySignature(member.body, sf);
        methods.push({
          id: methodId,
          visibility,
          name,
          params,
          ...(returnType ? { returnType } : {}),
          ...(bodySignature ? { bodySignature } : {}),
        });
        declToMethodTarget.set(member, { nodeId: classId, memberId: methodId });

        if (!member.body) {
          if (existingGroup) {
            existingGroup.overloads.push(member);
          } else {
            overloadGroups.set(groupKey, { primaryId: methodId, overloads: [member] });
          }
        } else {
          methodImplementations.push({ memberId: methodId, bodyNode: member.body });
        }
      } else if (
        (ts.isGetAccessorDeclaration(member) ||
          ts.isSetAccessorDeclaration(member) ||
          ts.isClassStaticBlockDeclaration(member)) &&
        member.body
      ) {
        extraExecutableBodies.push(member.body);
      }
    }
  }

  return {
    node: decl,
    sourceFile: sf,
    relPath,
    analyzed: {
      id: classId,
      title,
      kind,
      file: relPath,
      namespace,
      props,
      methods,
    },
    methodImplementations,
    extraExecutableBodies,
  };
}

function collectClassDeclarations(
  container: ts.SourceFile | ts.ModuleBlock,
  sf: ts.SourceFile,
  relPath: string,
  nsChain: string[],
  checker: ts.TypeChecker,
  usedClassIds: Set<string>,
  declToClassId: Map<ts.Node, string>,
  declToMethodTarget: Map<ts.Node, { nodeId: string; memberId: string }>,
  entries: ExtractedDeclEntry[],
): void {
  ts.forEachChild(container, (node) => {
    if (
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isEnumDeclaration(node)
    ) {
      entries.push(
        extractDeclaration(
          node,
          sf,
          relPath,
          nsChain,
          checker,
          usedClassIds,
          declToClassId,
          declToMethodTarget,
        ),
      );
    } else if (ts.isModuleDeclaration(node) && node.body) {
      if (ts.isModuleBlock(node.body)) {
        const modName = node.name.text;
        collectClassDeclarations(
          node.body,
          sf,
          relPath,
          [...nsChain, modName],
          checker,
          usedClassIds,
          declToClassId,
          declToMethodTarget,
          entries,
        );
      }
    }
  });
}

function resolveCallTarget(
  callExpr: ts.CallExpression,
  checker: ts.TypeChecker,
  declToMethodTarget: Map<ts.Node, { nodeId: string; memberId: string }>,
): { nodeId: string; memberId: string } | undefined {
  const candidates: ts.Node[] = [];

  const resolvedSig = checker.getResolvedSignature(callExpr);
  const sigDecl = resolvedSig?.getDeclaration();
  if (sigDecl) candidates.push(sigDecl);

  let sym = checker.getSymbolAtLocation(callExpr.expression);
  if (sym) {
    if (sym.flags & ts.SymbolFlags.Alias) {
      sym = checker.getAliasedSymbol(sym);
    }
    for (const decl of sym.declarations ?? []) {
      candidates.push(decl);
    }
  }

  for (const candidate of candidates) {
    const target = declToMethodTarget.get(candidate);
    if (target) return target;
  }
  return undefined;
}

function scanCallsInNode(
  root: ts.Node,
  from: { nodeId: string; memberId?: string },
  checker: ts.TypeChecker,
  declToMethodTarget: Map<ts.Node, { nodeId: string; memberId: string }>,
  edges: AnalyzedEdge[],
): void {
  const visit = (node: ts.Node): void => {
    if (
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isEnumDeclaration(node)
    ) {
      return;
    }

    if (ts.isCallExpression(node)) {
      const target = resolveCallTarget(node, checker, declToMethodTarget);
      if (target && !(target.nodeId === from.nodeId && target.memberId === from.memberId)) {
        edges.push({
          from: from.memberId ? { nodeId: from.nodeId, memberId: from.memberId } : { nodeId: from.nodeId },
          to: target,
          style: 'solid',
          direction: 'forward',
          kind: 'call',
        });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(root);
}

function extractRelationships(
  entries: ExtractedDeclEntry[],
  checker: ts.TypeChecker,
  declToClassId: Map<ts.Node, string>,
  declToMethodTarget: Map<ts.Node, { nodeId: string; memberId: string }>,
): AnalyzedEdge[] {
  const edges: AnalyzedEdge[] = [];

  for (const entry of entries) {
    const { node, analyzed } = entry;
    const diTargets = new Set<string>();

    if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      for (const clause of node.heritageClauses ?? []) {
        const kind = clause.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
        for (const exprType of clause.types) {
          const type = checker.getTypeAtLocation(exprType.expression);
          const targets = collectTypeClassIds(type, checker, declToClassId);
          for (const targetId of targets) {
            if (targetId === analyzed.id) continue;
            edges.push({
              from: { nodeId: analyzed.id },
              to: { nodeId: targetId },
              style: 'dashed',
              direction: 'forward',
              kind,
              label: kind,
            });
          }
        }
      }
    }

    if (ts.isClassDeclaration(node)) {
      for (const member of node.members) {
        if (ts.isConstructorDeclaration(member)) {
          for (const param of member.parameters) {
            const paramType = param.type
              ? checker.getTypeFromTypeNode(param.type)
              : checker.getTypeAtLocation(param);
            const targets = collectTypeClassIds(paramType, checker, declToClassId);
            for (const targetId of targets) {
              if (targetId === analyzed.id || diTargets.has(targetId)) continue;
              diTargets.add(targetId);
              edges.push({
                from: { nodeId: analyzed.id },
                to: { nodeId: targetId },
                style: 'dashed',
                direction: 'forward',
                kind: 'di',
                label: 'DI',
              });
            }
          }
        }
      }
    }

    if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      for (const member of node.members) {
        if (ts.isPropertyDeclaration(member) || ts.isPropertySignature(member)) {
          const propType = member.type
            ? checker.getTypeFromTypeNode(member.type)
            : checker.getTypeAtLocation(member);
          const targets = collectTypeClassIds(propType, checker, declToClassId);
          for (const targetId of targets) {
            if (targetId === analyzed.id || diTargets.has(targetId)) continue;
            edges.push({
              from: { nodeId: analyzed.id },
              to: { nodeId: targetId },
              style: 'dashed',
              direction: 'forward',
              kind: 'uses',
              label: 'uses',
            });
          }
        }
      }
    }

    for (const impl of entry.methodImplementations) {
      scanCallsInNode(
        impl.bodyNode,
        { nodeId: analyzed.id, memberId: impl.memberId },
        checker,
        declToMethodTarget,
        edges,
      );
    }

    for (const body of entry.extraExecutableBodies) {
      scanCallsInNode(
        body,
        { nodeId: analyzed.id },
        checker,
        declToMethodTarget,
        edges,
      );
    }
  }

  return edges;
}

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
    const declToMethodTarget = new Map<ts.Node, { nodeId: string; memberId: string }>();
    const entries: ExtractedDeclEntry[] = [];

    for (const rootName of registry.rootNames) {
      const tsSourceFile = program.getSourceFile(rootName);
      const inputFile = registry.sourceFileByRootName.get(rootName);
      if (!tsSourceFile || !inputFile || tsSourceFile.isDeclarationFile) continue;

      const relPath = inputFile.relPath.replace(/\\/g, '/');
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
      );
    }

    const edges = extractRelationships(entries, checker, declToClassId, declToMethodTarget);

    return {
      classes: entries.map((entry) => entry.analyzed),
      edges,
    };
  },
};
