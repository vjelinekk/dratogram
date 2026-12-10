import path from 'node:path';
import ts from 'typescript';
import { allocateUniqueId, buildQualifiedId, sanitizeIdentSegment } from '../sanitize.js';
import type { AnalyzedMethod, AnalyzedProperty } from '../types.js';
import {
    computeBodySignature,
    extractPropertyName,
    formatParameterList,
    formatReturnType,
    formatTypeNodeOrInferred,
    hasExportModifier,
} from './extractDeclarations.js';
import type { ExtractedDeclEntry, FileExtractionContext } from './types.js';

interface ExportedCallable {
    name: string;
    primaryDecl: ts.Node;
    signatureDecl: ts.SignatureDeclaration;
    aliasDecls: ts.Node[];
    bodyNode?: ts.Node;
    isReactHoc: boolean;
}

interface ExportedServiceObject {
    name: string;
    varDecl: ts.VariableDeclaration;
    objLiteral: ts.ObjectLiteralExpression;
}

const REACT_HOC_NAMES = new Set(['memo', 'forwardRef']);

function unwrapReactHoc(expr: ts.Expression): {
    fn: ts.ArrowFunction | ts.FunctionExpression;
    isReactHoc: boolean;
} | null {
    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
        return { fn: expr, isReactHoc: false };
    }
    if (ts.isCallExpression(expr) && expr.arguments.length > 0) {
        const callee = expr.expression;
        const calleeName = ts.isIdentifier(callee)
            ? callee.text
            : ts.isPropertyAccessExpression(callee)
              ? callee.name.text
              : '';
        if (REACT_HOC_NAMES.has(calleeName)) {
            const inner = unwrapReactHoc(expr.arguments[0]);
            if (inner) return { fn: inner.fn, isReactHoc: true };
        }
    }
    return null;
}

function isServiceObjectLiteral(expr: ts.Expression): expr is ts.ObjectLiteralExpression {
    if (!ts.isObjectLiteralExpression(expr)) return false;
    return expr.properties.some(
        (prop) =>
            ts.isMethodDeclaration(prop) ||
            (ts.isPropertyAssignment(prop) &&
                (ts.isArrowFunction(prop.initializer) ||
                    ts.isFunctionExpression(prop.initializer))),
    );
}

/** Return true if a file only contains import/re-export statements and no local declarations. */
export function isPureBarrelFile(sf: ts.SourceFile): boolean {
    if (sf.statements.length === 0) return true;
    return sf.statements.every(
        (stmt) =>
            ts.isImportDeclaration(stmt) ||
            ts.isExportDeclaration(stmt) ||
            ts.isEmptyStatement(stmt),
    );
}

/** Collect exported callables, service objects, and file-local helper bodies from a SourceFile. */
function scanFileRuntimeMembers(sf: ts.SourceFile): {
    callables: ExportedCallable[];
    services: ExportedServiceObject[];
    localHelperBodies: ts.Node[];
} {
    const callables: ExportedCallable[] = [];
    const services: ExportedServiceObject[] = [];
    const localHelperBodies: ts.Node[] = [];
    const funcOverloads = new Map<string, ts.FunctionDeclaration[]>();

    for (const stmt of sf.statements) {
        if (ts.isFunctionDeclaration(stmt) && stmt.name) {
            if (!hasExportModifier(stmt)) {
                if (stmt.body) localHelperBodies.push(stmt.body);
                continue;
            }
            const name = stmt.name.text;
            if (!stmt.body) {
                const list = funcOverloads.get(name) ?? [];
                list.push(stmt);
                funcOverloads.set(name, list);
            } else {
                const overloads = funcOverloads.get(name) ?? [];
                funcOverloads.delete(name);
                callables.push({
                    name,
                    primaryDecl: stmt,
                    signatureDecl: stmt,
                    aliasDecls: overloads,
                    bodyNode: stmt.body,
                    isReactHoc: false,
                });
            }
        } else if (ts.isVariableStatement(stmt)) {
            const isExported = hasExportModifier(stmt);
            for (const decl of stmt.declarationList.declarations) {
                if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
                const unwrapped = unwrapReactHoc(decl.initializer);
                if (unwrapped) {
                    if (isExported) {
                        callables.push({
                            name: decl.name.text,
                            primaryDecl: decl,
                            signatureDecl: unwrapped.fn,
                            aliasDecls: [unwrapped.fn],
                            bodyNode: unwrapped.fn.body,
                            isReactHoc: unwrapped.isReactHoc,
                        });
                    } else {
                        localHelperBodies.push(unwrapped.fn.body);
                    }
                } else if (isExported && isServiceObjectLiteral(decl.initializer)) {
                    services.push({
                        name: decl.name.text,
                        varDecl: decl,
                        objLiteral: decl.initializer,
                    });
                }
            }
        } else if (ts.isClassDeclaration(stmt) && !hasExportModifier(stmt)) {
            localHelperBodies.push(stmt);
        }
    }

    return { callables, services, localHelperBodies };
}

/** Return true if the source file exports at least one function, component, hook, or service object. */
export function hasExportedRuntimeMembers(sf: ts.SourceFile): boolean {
    if (isPureBarrelFile(sf)) return false;
    const { callables, services } = scanFileRuntimeMembers(sf);
    return callables.length > 0 || services.length > 0;
}

function buildCallableMethod(
    callable: ExportedCallable,
    nodeId: string,
    usedMethodIds: Set<string>,
    ctx: FileExtractionContext,
): { method: AnalyzedMethod; bodyNode?: ts.Node } {
    const methodId = allocateUniqueId(sanitizeIdentSegment(callable.name), usedMethodIds);
    const params = formatParameterList(
        callable.signatureDecl.parameters,
        ctx.sourceFile,
        ctx.checker,
    );
    const returnType = formatReturnType(callable.signatureDecl, ctx.sourceFile, ctx.checker);
    const bodySignature = computeBodySignature(callable.bodyNode, ctx.sourceFile);

    const target = { nodeId, memberId: methodId };
    ctx.declToMethodTarget.set(callable.primaryDecl, target);
    ctx.declToMethodTarget.set(callable.signatureDecl, target);
    for (const alias of callable.aliasDecls) {
        ctx.declToMethodTarget.set(alias, target);
    }

    return {
        method: {
            id: methodId,
            visibility: '+',
            name: callable.name,
            params,
            ...(returnType ? { returnType } : {}),
            ...(bodySignature ? { bodySignature } : {}),
        },
        bodyNode: callable.bodyNode,
    };
}

function buildServiceObjectEntry(
    svc: ExportedServiceObject,
    namespace: string,
    ctx: FileExtractionContext,
): ExtractedDeclEntry {
    const classId = allocateUniqueId(buildQualifiedId(namespace, svc.name), ctx.usedClassIds);
    ctx.declToClassId.set(svc.varDecl, classId);
    ctx.serviceDeclToClassId.set(svc.varDecl, classId);

    const props: AnalyzedProperty[] = [];
    const methods: AnalyzedMethod[] = [];
    const usedMethodIds = new Set<string>();
    const methodImplementations: Array<{ memberId: string; bodyNode: ts.Node }> = [];

    for (const prop of svc.objLiteral.properties) {
        if (ts.isMethodDeclaration(prop)) {
            const name = extractPropertyName(prop.name, ctx.sourceFile);
            const methodId = allocateUniqueId(sanitizeIdentSegment(name), usedMethodIds);
            const params = formatParameterList(prop.parameters, ctx.sourceFile, ctx.checker);
            const returnType = formatReturnType(prop, ctx.sourceFile, ctx.checker);
            const bodySignature = computeBodySignature(prop.body, ctx.sourceFile);
            methods.push({
                id: methodId,
                visibility: '+',
                name,
                params,
                ...(returnType ? { returnType } : {}),
                ...(bodySignature ? { bodySignature } : {}),
            });
            ctx.declToMethodTarget.set(prop, { nodeId: classId, memberId: methodId });
            if (prop.body) methodImplementations.push({ memberId: methodId, bodyNode: prop.body });
        } else if (ts.isPropertyAssignment(prop)) {
            const name = extractPropertyName(prop.name, ctx.sourceFile);
            if (ts.isArrowFunction(prop.initializer) || ts.isFunctionExpression(prop.initializer)) {
                const fn = prop.initializer;
                const methodId = allocateUniqueId(sanitizeIdentSegment(name), usedMethodIds);
                const params = formatParameterList(fn.parameters, ctx.sourceFile, ctx.checker);
                const returnType = formatReturnType(fn, ctx.sourceFile, ctx.checker);
                const bodySignature = computeBodySignature(fn.body, ctx.sourceFile);
                methods.push({
                    id: methodId,
                    visibility: '+',
                    name,
                    params,
                    ...(returnType ? { returnType } : {}),
                    ...(bodySignature ? { bodySignature } : {}),
                });
                ctx.declToMethodTarget.set(prop, { nodeId: classId, memberId: methodId });
                ctx.declToMethodTarget.set(fn, { nodeId: classId, memberId: methodId });
                methodImplementations.push({ memberId: methodId, bodyNode: fn.body });
            } else {
                const type = formatTypeNodeOrInferred(
                    undefined,
                    prop.initializer,
                    ctx.sourceFile,
                    ctx.checker,
                );
                props.push({ visibility: '+', name, ...(type ? { type } : {}) });
            }
        }
    }

    return {
        node: svc.varDecl,
        sourceFile: ctx.sourceFile,
        relPath: ctx.relPath,
        analyzed: {
            id: classId,
            title: svc.name,
            kind: 'service',
            file: ctx.relPath,
            namespace,
            props,
            methods,
        },
        methodImplementations,
        extraExecutableBodies: [],
        typeAnnotation: svc.varDecl.type,
    };
}

function buildStandaloneCallableEntry(
    callable: ExportedCallable,
    kind: 'component' | 'hook',
    namespace: string,
    ctx: FileExtractionContext,
): ExtractedDeclEntry {
    const classId = allocateUniqueId(buildQualifiedId(namespace, callable.name), ctx.usedClassIds);
    ctx.declToClassId.set(callable.primaryDecl, classId);
    ctx.declToClassId.set(callable.signatureDecl, classId);
    for (const alias of callable.aliasDecls) {
        ctx.declToClassId.set(alias, classId);
    }

    const usedMethodIds = new Set<string>();
    const { method, bodyNode } = buildCallableMethod(callable, classId, usedMethodIds, ctx);

    return {
        node: callable.primaryDecl,
        sourceFile: ctx.sourceFile,
        relPath: ctx.relPath,
        analyzed: {
            id: classId,
            title: callable.name,
            kind,
            file: ctx.relPath,
            namespace,
            props: [],
            methods: [method],
        },
        methodImplementations: bodyNode ? [{ memberId: method.id, bodyNode }] : [],
        extraExecutableBodies: [],
    };
}

function buildTypesFileSummaryEntry(
    namespace: string,
    ctx: FileExtractionContext,
): ExtractedDeclEntry | null {
    const props: AnalyzedProperty[] = [];
    const seen = new Set<string>();

    for (const stmt of ctx.sourceFile.statements) {
        if (!hasExportModifier(stmt)) continue;
        if (ts.isInterfaceDeclaration(stmt)) {
            if (stmt.members.some((m) => ts.isMethodSignature(m))) continue;
            const name = sanitizeIdentSegment(stmt.name.text);
            if (!seen.has(name)) {
                seen.add(name);
                props.push({ visibility: '+', name, type: 'interface' });
            }
        } else if (ts.isTypeAliasDeclaration(stmt)) {
            const name = sanitizeIdentSegment(stmt.name.text);
            if (!seen.has(name)) {
                seen.add(name);
                props.push({ visibility: '+', name, type: 'type' });
            }
        }
    }

    if (props.length === 0) return null;

    const classId = allocateUniqueId(buildQualifiedId(namespace, 'types'), ctx.usedClassIds);
    return {
        node: ctx.sourceFile,
        sourceFile: ctx.sourceFile,
        relPath: ctx.relPath,
        analyzed: {
            id: classId,
            title: 'types',
            kind: 'types',
            file: ctx.relPath,
            namespace,
            props,
            methods: [],
        },
        methodImplementations: [],
        extraExecutableBodies: [],
    };
}

/** Extract functional modules, React components, custom hooks, service objects, and types summaries. */
export function collectModuleDeclarations(ctx: FileExtractionContext): void {
    if (isPureBarrelFile(ctx.sourceFile)) return;

    const fileDir = path.posix.dirname(ctx.relPath);
    const namespace = fileDir === '.' ? '' : fileDir;
    const ext = path.posix.extname(ctx.relPath).toLowerCase();
    const stem = path.posix.basename(ctx.relPath, path.posix.extname(ctx.relPath));
    const isTsx = ext === '.tsx';

    const { callables, services, localHelperBodies } = scanFileRuntimeMembers(ctx.sourceFile);
    const createdEntries: ExtractedDeclEntry[] = [];

    for (const svc of services) {
        const entry = buildServiceObjectEntry(svc, namespace, ctx);
        ctx.entries.push(entry);
        createdEntries.push(entry);
    }

    const moduleFunctions: ExportedCallable[] = [];
    for (const callable of callables) {
        if (isTsx && (callable.isReactHoc || /^[A-Z]/.test(callable.name))) {
            const entry = buildStandaloneCallableEntry(callable, 'component', namespace, ctx);
            ctx.entries.push(entry);
            createdEntries.push(entry);
        } else if (/^use[A-Z]/.test(callable.name)) {
            const entry = buildStandaloneCallableEntry(callable, 'hook', namespace, ctx);
            ctx.entries.push(entry);
            createdEntries.push(entry);
        } else {
            moduleFunctions.push(callable);
        }
    }

    if (moduleFunctions.length > 0) {
        const moduleTitle = stem || 'module';
        const moduleId = allocateUniqueId(
            buildQualifiedId(namespace, moduleTitle),
            ctx.usedClassIds,
        );
        const methods: AnalyzedMethod[] = [];
        const usedMethodIds = new Set<string>();
        const methodImplementations: Array<{ memberId: string; bodyNode: ts.Node }> = [];

        for (const fn of moduleFunctions) {
            const { method, bodyNode } = buildCallableMethod(fn, moduleId, usedMethodIds, ctx);
            methods.push(method);
            if (bodyNode) methodImplementations.push({ memberId: method.id, bodyNode });
        }

        const modEntry: ExtractedDeclEntry = {
            node: ctx.sourceFile,
            sourceFile: ctx.sourceFile,
            relPath: ctx.relPath,
            analyzed: {
                id: moduleId,
                title: moduleTitle,
                kind: 'module',
                file: ctx.relPath,
                namespace,
                props: [],
                methods,
            },
            methodImplementations,
            extraExecutableBodies: [...localHelperBodies],
        };
        ctx.entries.push(modEntry);
        createdEntries.push(modEntry);
    } else if (localHelperBodies.length > 0 && createdEntries.length > 0) {
        const primary = createdEntries.find((e) => e.analyzed.title === stem) ?? createdEntries[0];
        primary.extraExecutableBodies.push(...localHelperBodies);
    }

    if (stem === 'types' && createdEntries.length === 0) {
        const summary = buildTypesFileSummaryEntry(namespace, ctx);
        if (summary) ctx.entries.push(summary);
    }
}
