import { classifyAssetRef, scanCssRefs, scanHtmlRefs } from '../assets/scanHtmlCssRefs.js';
import { formatEndpoint } from '../model/edgeKey.js';
import type { ClassNode, Diagram, EdgeEndpoint, PageNode } from '../model/types.js';

export interface ValidationIssue {
    severity: 'error' | 'warning';
    code: string;
    message: string;
}

function validateUniqueIds(diagram: Diagram, issues: ValidationIssue[]): void {
    const seenTopLevel = new Map<string, string>();
    const register = (id: string, kind: string): void => {
        const existing = seenTopLevel.get(id);
        if (existing !== undefined) {
            issues.push({
                severity: 'error',
                code: 'duplicate-id',
                message: `Duplicate identifier '${id}' on ${kind} (already used by ${existing}).`,
            });
        } else {
            seenTopLevel.set(id, kind);
        }
    };

    for (const cls of diagram.classes) {
        register(cls.id, 'class');
        const seenMethods = new Set<string>();
        for (const method of cls.methods) {
            if (seenMethods.has(method.id)) {
                issues.push({
                    severity: 'error',
                    code: 'duplicate-member-id',
                    message: `Duplicate method id '${method.id}' in class '${cls.id}'.`,
                });
            } else {
                seenMethods.add(method.id);
            }
        }
    }

    for (const page of diagram.pages) {
        register(page.id, 'page');
    }
    for (const group of diagram.groups) {
        register(group.id, 'group');
    }
    for (const note of diagram.notes) {
        register(note.id, 'note');
    }
}

function validateDiagramKindNodes(diagram: Diagram, issues: ValidationIssue[]): void {
    if (diagram.kind === 'classes' && diagram.pages.length > 0) {
        for (const page of diagram.pages) {
            issues.push({
                severity: 'error',
                code: 'wrong-diagram-node',
                message: `Page '${page.id}' is not allowed in a 'classes' diagram.`,
            });
        }
    } else if (diagram.kind === 'pages' && diagram.classes.length > 0) {
        for (const cls of diagram.classes) {
            issues.push({
                severity: 'error',
                code: 'wrong-diagram-node',
                message: `Class '${cls.id}' is not allowed in a 'pages' diagram.`,
            });
        }
    }
}

function validateClassEdgeEndpoint(
    endpoint: EdgeEndpoint,
    classMap: Map<string, ClassNode>,
    issues: ValidationIssue[],
): void {
    const cls = classMap.get(endpoint.nodeId);
    if (!cls) {
        issues.push({
            severity: 'error',
            code: 'unknown-edge-endpoint',
            message: `Edge references unknown node '${formatEndpoint(endpoint.nodeId, endpoint.memberId)}'.`,
        });
        return;
    }

    if (endpoint.memberId !== undefined) {
        const hasMethod = cls.methods.some((m) => m.id === endpoint.memberId);
        if (!hasMethod) {
            issues.push({
                severity: 'error',
                code: 'unknown-edge-member',
                message: `Edge references unknown method '${endpoint.nodeId}.${endpoint.memberId}'.`,
            });
        }
    }
}

function validatePageEdgeEndpoint(
    endpoint: EdgeEndpoint,
    pageMap: Map<string, PageNode>,
    issues: ValidationIssue[],
): void {
    if (endpoint.memberId !== undefined) {
        issues.push({
            severity: 'error',
            code: 'page-member-endpoint',
            message: `Pages diagram edge endpoint '${endpoint.nodeId}.${endpoint.memberId}' cannot reference a member; pages connect page to page only.`,
        });
        return;
    }

    if (!pageMap.has(endpoint.nodeId)) {
        issues.push({
            severity: 'error',
            code: 'unknown-edge-endpoint',
            message: `Edge references unknown page '${endpoint.nodeId}'.`,
        });
    }
}

function validateLayersAndGroups(
    diagram: Diagram,
    validGroupNodes: Map<string, ClassNode | PageNode>,
    issues: ValidationIssue[],
): void {
    const declaredLayers = new Set<string>();
    for (const layer of diagram.layers ?? []) {
        if (declaredLayers.has(layer.id)) {
            issues.push({
                severity: 'error',
                code: 'duplicate-layer-id',
                message: `Duplicate layer identifier '${layer.id}'.`,
            });
        } else {
            declaredLayers.add(layer.id);
        }
    }

    for (const node of [...diagram.classes, ...diagram.pages]) {
        if (node.layer !== undefined && !declaredLayers.has(node.layer)) {
            issues.push({
                severity: 'error',
                code: 'unknown-layer',
                message: `Node '${node.id}' references unknown layer '${node.layer}'.`,
            });
        }
    }

    for (const group of diagram.groups) {
        for (const memberId of group.members) {
            if (!validGroupNodes.has(memberId)) {
                issues.push({
                    severity: 'error',
                    code: 'unknown-group-member',
                    message: `Group '${group.id}' references unknown node '${memberId}'.`,
                });
            }
        }
    }
}

function warnIfExternalRef(rawRef: string, pageId: string, issues: ValidationIssue[]): void {
    const trimmed = rawRef.trim();
    if (classifyAssetRef(trimmed) === 'external') {
        issues.push({
            severity: 'warning',
            code: 'external-url',
            message: `Page '${pageId}' references external URL '${trimmed}' which requires network access.`,
        });
    }
}

function validateInlineHtmlAst(html: string, pageId: string, issues: ValidationIssue[]): void {
    const scanned = scanHtmlRefs(html);
    for (const link of scanned.links) {
        warnIfExternalRef(link.href, pageId, issues);
    }
    for (const imgSrc of scanned.images) {
        warnIfExternalRef(imgSrc, pageId, issues);
    }
    for (const cssBody of [...scanned.styleBlocks, ...scanned.inlineStyles]) {
        const cssRefs = scanCssRefs(cssBody);
        for (const ref of [...cssRefs.imports, ...cssRefs.urls]) {
            warnIfExternalRef(ref, pageId, issues);
        }
    }
}

function validatePageSourcesAst(pages: PageNode[], issues: ValidationIssue[]): void {
    for (const page of pages) {
        const src = page.source;
        if (!src || (src.type !== 'html' && src.type !== 'src' && src.type !== 'image')) {
            issues.push({
                severity: 'error',
                code: 'missing-page-source',
                message: `Page '${page.id}' is missing a preview source (html, src, or image).`,
            });
            continue;
        }

        if (src.type === 'html') {
            if (src.content.trim().length === 0) {
                issues.push({
                    severity: 'error',
                    code: 'missing-page-source',
                    message: `Page '${page.id}' is missing a preview source (html, src, or image).`,
                });
                continue;
            }
            validateInlineHtmlAst(src.content, page.id, issues);
            continue;
        }

        const trimmedPath = src.path.trim();
        if (trimmedPath.length === 0) {
            issues.push({
                severity: 'error',
                code: 'missing-page-source',
                message: `Page '${page.id}' has an empty '${src.type}' source path.`,
            });
            continue;
        }

        const refKind = classifyAssetRef(trimmedPath);
        if (src.type === 'image' && refKind === 'data') {
            continue;
        }

        if (refKind === 'external') {
            if (src.type === 'src') {
                issues.push({
                    severity: 'error',
                    code: 'external-url',
                    message: `Page '${page.id}' uses external URL '${trimmedPath}' in 'src', which must be a local HTML file for offline bundling.`,
                });
            } else {
                issues.push({
                    severity: 'warning',
                    code: 'external-url',
                    message: `Page '${page.id}' references external URL '${trimmedPath}' which requires network access.`,
                });
            }
        }
    }
}

/** Validate a parsed `Diagram` AST semantically without performing disk I/O. */
export function validateDiagramAst(diagram: Diagram): ValidationIssue[] {
    const issues: ValidationIssue[] = [];

    validateUniqueIds(diagram, issues);
    validateDiagramKindNodes(diagram, issues);

    const classMap = new Map<string, ClassNode>();
    for (const cls of diagram.classes) {
        if (!classMap.has(cls.id)) classMap.set(cls.id, cls);
    }

    const pageMap = new Map<string, PageNode>();
    for (const page of diagram.pages) {
        if (!pageMap.has(page.id)) pageMap.set(page.id, page);
    }

    for (const edge of diagram.edges) {
        if (diagram.kind === 'pages') {
            validatePageEdgeEndpoint(edge.from, pageMap, issues);
            validatePageEdgeEndpoint(edge.to, pageMap, issues);
        } else {
            validateClassEdgeEndpoint(edge.from, classMap, issues);
            validateClassEdgeEndpoint(edge.to, classMap, issues);
        }
    }

    validateLayersAndGroups(diagram, diagram.kind === 'pages' ? pageMap : classMap, issues);
    validatePageSourcesAst(diagram.pages, issues);

    return issues;
}
