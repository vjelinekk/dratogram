import path from 'node:path';
import type {
    ClassMethod,
    ClassNode,
    ClassProperty,
    Diagram,
    Edge,
    Group,
    Layer,
    Note,
} from '../../core/model/index.js';
import {
    DEFAULT_LEGEND_CONTENT,
    DEFAULT_PARAM_MAX_LENGTH,
    GENERIC_ROOT_SEGMENTS,
    STANDARD_LAYERS,
} from './constants.js';
import { detectClassLayer } from './layers.js';
import {
    allocateUniqueId,
    buildQualifiedId,
    needsReturnTypeParens,
    sanitizeDslText,
    sanitizeIdentSegment,
    sanitizeQualifiedId,
    truncateParams,
} from './sanitize.js';
import type { AnalyzedClass, AnalyzedEdge, AnalyzedGraph, GraphToDiagramOptions } from './types.js';

function splitNamespaceSegments(cls: AnalyzedClass): string[] {
    const raw =
        cls.namespace.trim().length > 0
            ? cls.namespace
            : cls.file
              ? path.posix.dirname(cls.file.replace(/\\/g, '/'))
              : '';
    if (!raw || raw === '.') return [];
    return raw
        .split(/[/\\.]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== '.' && s !== '..');
}

function stripGenericSegments(segs: string[]): string[] {
    const nonGeneric = segs.filter((s) => !GENERIC_ROOT_SEGMENTS.has(s.toLowerCase()));
    return nonGeneric.length > 0 ? nonGeneric : segs;
}

function computeGroupKeyByClassId(classes: ClassNode[]): Map<string, string> {
    const segsByClassId = new Map<string, string[]>();
    const nonEmptySegLists: string[][] = [];

    for (const cls of classes) {
        const raw = cls.namespace?.trim() ?? '';
        const rawSegs = raw
            .split(/[/\\.]+/)
            .map((s) => s.trim())
            .filter((s) => s.length > 0 && s !== '.' && s !== '..');
        const segs = stripGenericSegments(rawSegs);
        segsByClassId.set(cls.id, segs);
        if (segs.length > 0) {
            nonEmptySegLists.push(segs);
        }
    }

    const result = new Map<string, string>();
    if (nonEmptySegLists.length === 0) return result;

    const distinctKeys = new Set(nonEmptySegLists.map((s) => s.join('/')));
    const minLen = nonEmptySegLists.reduce((min, s) => Math.min(min, s.length), Infinity);

    let commonPrefixLen = 0;
    if (distinctKeys.size >= 2) {
        while (commonPrefixLen + 1 < minLen) {
            const candidate = nonEmptySegLists[0][commonPrefixLen];
            if (nonEmptySegLists.every((s) => s[commonPrefixLen] === candidate)) {
                commonPrefixLen += 1;
            } else {
                break;
            }
        }
    }

    // Track distinct second-level children per top segment so nested sub-packages
    // like `core/dsl`, `core/layout`, `viewer/components`, `viewer/state` stay distinct.
    const childrenByTop = new Map<string, Set<string>>();
    for (const segs of nonEmptySegLists) {
        const top = segs[commonPrefixLen];
        const child = segs[commonPrefixLen + 1];
        if (!top || !child) continue;
        let set = childrenByTop.get(top);
        if (!set) {
            set = new Set<string>();
            childrenByTop.set(top, set);
        }
        set.add(child);
    }

    for (const cls of classes) {
        const segs = segsByClassId.get(cls.id) ?? [];
        if (segs.length === 0) continue;

        const top = segs[commonPrefixLen] ?? segs[segs.length - 1];
        const child = segs[commonPrefixLen + 1];
        const hasMultipleSubPackages = Boolean(top && (childrenByTop.get(top)?.size ?? 0) >= 2);
        const groupTitle =
            top && child && (hasMultipleSubPackages || segs.length >= commonPrefixLen + 2)
                ? `${top}/${child}`
                : top;
        if (groupTitle) {
            result.set(cls.id, groupTitle);
        }
    }

    return result;
}

function buildClassProps(cls: AnalyzedClass): ClassProperty[] {
    return cls.props.map((prop) => {
        const cleanProp: ClassProperty = {
            visibility: prop.visibility,
            name: sanitizeIdentSegment(prop.name),
        };
        if (prop.type !== undefined) {
            const cleanType = sanitizeDslText(prop.type);
            if (cleanType.length > 0) cleanProp.type = cleanType;
        }
        return cleanProp;
    });
}

function buildClassMethods(cls: AnalyzedClass, methodMap: Map<string, string>): ClassMethod[] {
    const seenMethodIds = new Set<string>();
    return cls.methods.map((method) => {
        const cleanName = sanitizeIdentSegment(method.name);
        const rawMethodId =
            method.id.trim().length > 0 ? sanitizeIdentSegment(method.id) : cleanName;
        const finalMethodId = allocateUniqueId(rawMethodId, seenMethodIds);
        methodMap.set(method.id, finalMethodId);

        const out: ClassMethod = {
            id: finalMethodId,
            visibility: method.visibility,
            name: cleanName,
            params: truncateParams(sanitizeDslText(method.params), DEFAULT_PARAM_MAX_LENGTH),
        };

        if (method.returnType !== undefined) {
            let cleanRet = sanitizeDslText(method.returnType);
            if (cleanRet.length > 0) {
                if (needsReturnTypeParens(cleanRet)) {
                    cleanRet = `(${cleanRet})`;
                }
                out.returnType = cleanRet;
            }
        }
        if (method.status !== undefined) out.status = method.status;
        if (method.tag !== undefined) {
            const cleanTag = method.tag.replace(/\s+/g, ' ').trim();
            if (cleanTag.length > 0) out.tag = cleanTag;
        }
        if (method.note !== undefined) out.note = method.note;

        return out;
    });
}

function buildClassNode(
    cls: AnalyzedClass,
    usedTopLevelIds: Set<string>,
    classIdRemap: Map<string, string>,
    methodIdRemap: Map<string, Map<string, string>>,
): ClassNode {
    const baseId =
        cls.id.trim().length > 0
            ? sanitizeQualifiedId(cls.id)
            : buildQualifiedId(cls.namespace, cls.title);
    const finalId = allocateUniqueId(baseId, usedTopLevelIds);
    classIdRemap.set(cls.id, finalId);

    const methodMap = new Map<string, string>();
    methodIdRemap.set(cls.id, methodMap);

    const props = buildClassProps(cls);
    const methods = buildClassMethods(cls, methodMap);
    const segs = splitNamespaceSegments(cls);
    const namespace = cls.namespace.trim().length > 0 ? cls.namespace.trim() : segs.join('/');

    const node: ClassNode = {
        id: finalId,
        title: cls.title.trim().length > 0 ? cls.title.trim() : finalId,
        status: cls.status ?? 'unchanged',
        props,
        methods,
    };

    if (cls.kind && cls.kind !== 'class') node.kind = cls.kind;
    if (cls.color !== undefined) node.color = cls.color;
    if (cls.file.trim().length > 0) node.file = cls.file.replace(/\\/g, '/').trim();
    if (namespace.length > 0) node.namespace = namespace;
    if (cls.note !== undefined) node.note = cls.note;

    return node;
}

function buildDiagramEdges(
    rawEdges: AnalyzedEdge[],
    classes: ClassNode[],
    classIdRemap: Map<string, string>,
    methodIdRemap: Map<string, Map<string, string>>,
): Edge[] {
    const methodIdSets = new Map<string, Set<string>>();
    for (const node of classes) {
        methodIdSets.set(node.id, new Set(node.methods.map((m) => m.id)));
    }

    const edges: Edge[] = [];
    const edgeIndexByKey = new Map<string, number>();

    for (const rawEdge of rawEdges) {
        const fromNodeId = classIdRemap.get(rawEdge.from.nodeId);
        const toNodeId = classIdRemap.get(rawEdge.to.nodeId);
        if (!fromNodeId || !toNodeId) continue;

        let fromMemberId: string | undefined;
        if (rawEdge.from.memberId !== undefined) {
            fromMemberId =
                methodIdRemap.get(rawEdge.from.nodeId)?.get(rawEdge.from.memberId) ??
                rawEdge.from.memberId;
            if (!methodIdSets.get(fromNodeId)?.has(fromMemberId)) continue;
        }

        let toMemberId: string | undefined;
        if (rawEdge.to.memberId !== undefined) {
            toMemberId =
                methodIdRemap.get(rawEdge.to.nodeId)?.get(rawEdge.to.memberId) ??
                rawEdge.to.memberId;
            if (!methodIdSets.get(toNodeId)?.has(toMemberId)) continue;
        }

        const direction = rawEdge.direction ?? 'forward';
        const dedupKey = [
            `${fromNodeId}.${fromMemberId ?? ''}`,
            `${toNodeId}.${toMemberId ?? ''}`,
            rawEdge.style,
            direction,
            rawEdge.kind,
            rawEdge.label ?? '',
        ].join('|');

        const existingIdx = edgeIndexByKey.get(dedupKey);
        if (existingIdx !== undefined) {
            const existing = edges[existingIdx];
            if (
                rawEdge.status &&
                rawEdge.status !== 'unchanged' &&
                (!existing.status || existing.status === 'unchanged')
            ) {
                existing.status = rawEdge.status;
            }
            continue;
        }

        const edge: Edge = {
            from: fromMemberId
                ? { nodeId: fromNodeId, memberId: fromMemberId }
                : { nodeId: fromNodeId },
            to: toMemberId ? { nodeId: toNodeId, memberId: toMemberId } : { nodeId: toNodeId },
            style: rawEdge.style,
            direction,
        };
        if (rawEdge.id !== undefined) edge.id = rawEdge.id;
        if (rawEdge.kind.trim().length > 0) edge.kind = rawEdge.kind;
        if (rawEdge.label !== undefined && rawEdge.label.trim().length > 0) {
            edge.label = rawEdge.label;
        }
        if (rawEdge.status !== undefined) edge.status = rawEdge.status;
        if (rawEdge.color !== undefined) edge.color = rawEdge.color;

        edgeIndexByKey.set(dedupKey, edges.length);
        edges.push(edge);
    }

    return edges;
}

function buildGroups(classes: ClassNode[], usedTopLevelIds: Set<string>): Group[] {
    const groupKeyByClass = computeGroupKeyByClassId(classes);
    const membersByGroupTitle = new Map<string, string[]>();
    for (const cls of classes) {
        const groupTitle = groupKeyByClass.get(cls.id);
        if (!groupTitle) continue;
        const list = membersByGroupTitle.get(groupTitle);
        if (list) list.push(cls.id);
        else membersByGroupTitle.set(groupTitle, [cls.id]);
    }

    const groups: Group[] = [];
    for (const [groupTitle, members] of membersByGroupTitle) {
        if (members.length === 0) continue;
        const baseGroupId = sanitizeIdentSegment(groupTitle);
        const groupId = !usedTopLevelIds.has(baseGroupId)
            ? allocateUniqueId(baseGroupId, usedTopLevelIds)
            : allocateUniqueId(`group_${baseGroupId}`, usedTopLevelIds);
        groups.push({ id: groupId, title: groupTitle, members });
    }
    return groups;
}

function assignDetectedLayers(classes: ClassNode[], detectLayers: boolean): Layer[] | undefined {
    if (!detectLayers || classes.length === 0) return undefined;
    const matchedByClass = new Map<ClassNode, string>();
    const usedLayerIds = new Set<string>();

    for (const cls of classes) {
        const detected = cls.layer ?? detectClassLayer(cls);
        if (detected) {
            matchedByClass.set(cls, detected);
            usedLayerIds.add(detected);
        }
    }
    if (usedLayerIds.size < 2) return undefined;

    for (const [cls, layerId] of matchedByClass) {
        cls.layer = layerId;
    }
    return STANDARD_LAYERS.filter((layer) => usedLayerIds.has(layer.id)).map((l) => ({ ...l }));
}

/**
 * Convert an `AnalyzedGraph` into a validated, round-trip safe `Diagram` AST
 * with qualified IDs, truncated parameter lists, directory groups, deduplicated
 * edges, and an optional default `Note legenda`.
 */
export function graphToDiagram(graph: AnalyzedGraph, options: GraphToDiagramOptions): Diagram {
    const includeLegend = options.includeLegend ?? true;
    const usedTopLevelIds = new Set<string>();
    const classIdRemap = new Map<string, string>();
    const methodIdRemap = new Map<string, Map<string, string>>();

    const classes = graph.classes.map((cls) =>
        buildClassNode(cls, usedTopLevelIds, classIdRemap, methodIdRemap),
    );
    const edges = buildDiagramEdges(graph.edges, classes, classIdRemap, methodIdRemap);

    const notes: Note[] = [];
    if (includeLegend) {
        const legendId = allocateUniqueId('legenda', usedTopLevelIds);
        notes.push({ id: legendId, title: 'Legenda', content: DEFAULT_LEGEND_CONTENT });
    }

    const groups = buildGroups(classes, usedTopLevelIds);
    const layers = assignDetectedLayers(classes, options.detectLayers !== false);

    const diagram: Diagram = {
        kind: 'classes',
        title: options.title,
        classes,
        pages: [],
        edges,
        groups,
        notes,
    };
    if (layers && layers.length > 0) {
        diagram.layers = layers;
    }
    if (options.note !== undefined) {
        diagram.note = options.note;
    }
    return diagram;
}
