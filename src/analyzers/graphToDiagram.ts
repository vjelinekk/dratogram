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
} from '../core/model/types.js';
import type { AnalyzedClass, AnalyzedGraph } from './types.js';

export interface GraphToDiagramOptions {
  title: string;
  includeLegend?: boolean;
  detectLayers?: boolean;
  note?: string;
}

const STANDARD_LAYERS: readonly Layer[] = [
  { id: 'presenter', title: 'Presentery', color: '#3B82F6' },
  { id: 'facade', title: 'Fasády', color: '#D97706' },
  { id: 'service', title: 'Služby', color: '#10B981' },
  { id: 'repository', title: 'Repozitáře', color: '#8B5CF6' },
  { id: 'model', title: 'Modely a DTO', color: '#64748B' },
];

export function detectClassLayer(cls: Pick<ClassNode, 'title' | 'kind'>): string | undefined {
  const name = cls.title;
  if (/(?:Presenter|Controller|Action|Handler|Component|Control|Form|Grid)$/.test(name)) {
    return 'presenter';
  }
  if (/Facade$/.test(name)) {
    return 'facade';
  }
  if (
    /(?:Service|Manager|Checker|Builder|Calculator|Resolver|Generator|Processor|Validator|Mailer|Notifier)$/.test(
      name,
    )
  ) {
    return 'service';
  }
  if (/(?:Repository|Repo|Mapper|Dao|Store|Storage|Query)$/.test(name)) {
    return 'repository';
  }
  if (
    cls.kind === 'enum' ||
    /(?:Entity|Dto|DTO|Event|Enum|Vo|VO|Model|Status|State|Exception)$/.test(name)
  ) {
    return 'model';
  }
  return undefined;
}

const DEFAULT_PARAM_MAX_LENGTH = 80;

const GENERIC_ROOT_SEGMENTS = new Set(['src', 'app', 'lib', 'source', 'packages']);

const DEFAULT_LEGEND_CONTENT = [
  '**Stavy (barvy hlaviček)**',
  '- břidlicová (`unchanged`): beze změny',
  '- oranžová (`changed`): upraveno',
  '- zelená (`new`): nově přidáno',
  '- fialová (`proposed`): návrh',
  '- červená (`removed`): odstraněno',
  '- šedá (`reference`): reference',
].join('\n');

const IDENT_START_RE = /^[\p{L}_$]/u;
const NON_IDENT_CHARS_RE = /[^\p{L}\p{N}_$]/gu;
const LEADING_ATTR_TUPLE_RE = /^\[(?:id|status|tag|note)\s*:/;
const TUPLE_LABEL_PREFIX_RE =
  /^(?:[\p{L}_$](?:[\p{L}\p{N}_$]|-(?=[\p{L}\p{N}_$])|\.(?=[\p{L}_$]))*)\s*:/u;

function hasTopLevelTrailingLabeledTuple(typeText: string): boolean {
  let parenDepth = 0;
  let braceDepth = 0;
  let angleDepth = 0;
  let bracketDepth = 0;
  let topBracketStart = -1;
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < typeText.length; i += 1) {
    const ch = typeText[i];
    if (quote !== null) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (topBracketStart !== -1) {
      if (ch === '[') {
        bracketDepth += 1;
      } else if (ch === ']') {
        bracketDepth -= 1;
        if (bracketDepth === 0) {
          if (i === typeText.length - 1 && topBracketStart > 0) {
            const inner = typeText.slice(topBracketStart + 1, i).trimStart();
            if (TUPLE_LABEL_PREFIX_RE.test(inner)) {
              return true;
            }
          }
          topBracketStart = -1;
        }
      }
      continue;
    }

    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '<') angleDepth += 1;
    else if (ch === '>' && typeText[i - 1] !== '=') angleDepth = Math.max(0, angleDepth - 1);
    else if (ch === '[') {
      if (parenDepth === 0 && braceDepth === 0 && angleDepth === 0 && bracketDepth === 0) {
        topBracketStart = i;
      }
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
    }
  }

  return false;
}

function needsReturnTypeParens(returnType: string): boolean {
  return LEADING_ATTR_TUPLE_RE.test(returnType) || hasTopLevelTrailingLabeledTuple(returnType);
}

/** Normalize a single segment into a valid `.dg` identifier (starts with letter, `_`, or `$`). */
export function sanitizeIdentSegment(raw: string): string {
  const replaced = raw.trim().replace(NON_IDENT_CHARS_RE, '_');
  if (replaced.length === 0) return '_';
  return IDENT_START_RE.test(replaced) ? replaced : `_${replaced}`;
}

/** Normalize a dot-separated `.dg` identifier so every segment is valid. */
export function sanitizeQualifiedId(raw: string): string {
  const segments = raw
    .split('.')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0);
  if (segments.length === 0) return '_';
  return segments.map(sanitizeIdentSegment).join('.');
}

/** Build a deterministic qualified `.dg` ID from a namespace/directory path and short name. */
export function buildQualifiedId(namespaceOrDir: string, shortName: string): string {
  const normalized = namespaceOrDir.replace(/\\/g, '/').trim();
  const dirSegments = normalized
    .split(/[/\\.]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');
  const allSegments = [...dirSegments, shortName];
  return allSegments.map(sanitizeIdentSegment).join('.');
}

/** Collapse whitespace and neutralize characters that `.dg` lexer rejects inside type strings. */
export function sanitizeDslText(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) return '';

  let out = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < collapsed.length; i++) {
    const ch = collapsed[i];
    if (quote !== null) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }

    if (ch === '`') {
      out += "'";
      continue;
    }

    if (ch === '/' && collapsed[i + 1] === '/') {
      out += '/ /';
      i += 1;
      continue;
    }

    if (ch === '@' || ch === '!' || ch === '^' || ch === '%') {
      continue;
    }

    out += ch;
  }

  return out.replace(/\s+/g, ' ').trim();
}

function splitTopLevelParams(params: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let angleDepth = 0;
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < params.length; i++) {
    const ch = params[i];
    if (quote !== null) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '<') angleDepth += 1;
    else if (ch === '>' && params[i - 1] !== '=') angleDepth = Math.max(0, angleDepth - 1);
    else if (
      ch === ',' &&
      parenDepth === 0 &&
      bracketDepth === 0 &&
      braceDepth === 0 &&
      angleDepth === 0
    ) {
      const slice = params.slice(start, i).trim();
      if (slice.length > 0) parts.push(slice);
      start = i + 1;
    }
  }

  const tail = params.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

/**
 * Truncate parameter list strings exceeding `maxLen` cleanly on parameter or
 * balanced-delimiter boundaries while keeping valid `.dg` method syntax.
 */
export function truncateParams(params: string, maxLen = DEFAULT_PARAM_MAX_LENGTH): string {
  const clean = params.trim();
  if (clean.length <= maxLen) return clean;

  const parts = splitTopLevelParams(clean);
  if (parts.length > 1) {
    const kept: string[] = [];
    for (const part of parts) {
      const candidate = kept.length === 0 ? `${part}, ...` : `${kept.join(', ')}, ${part}, ...`;
      if (candidate.length <= maxLen) {
        kept.push(part);
      } else {
        break;
      }
    }
    if (kept.length > 0) {
      return `${kept.join(', ')}, ...`;
    }
  }

  const first = parts[0] ?? clean;
  const limit = Math.max(3, maxLen - 3);
  const stack: string[] = [];
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let lastSafeEnd = 0;

  for (let i = 0; i < Math.min(first.length, limit); i++) {
    const ch = first[i];
    if (quote !== null) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      if (quote === null && stack.length === 0) {
        lastSafeEnd = i + 1;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === '(' || ch === '[' || ch === '{' || ch === '<') {
      stack.push(ch);
      continue;
    }

    if (ch === ')' || ch === ']' || ch === '}' || (ch === '>' && first[i - 1] !== '=')) {
      if (stack.length > 0) stack.pop();
      if (stack.length === 0) lastSafeEnd = i + 1;
      continue;
    }

    if (stack.length === 0 && ch !== '\\') {
      lastSafeEnd = i + 1;
    }
  }

  if (lastSafeEnd === 0) {
    return '...';
  }

  const rawPrefix = first.slice(0, lastSafeEnd);
  const colonMatch = /^([^:]+:\s*)$/.exec(rawPrefix);
  const prefix = colonMatch ? colonMatch[1] : rawPrefix.trimEnd();
  if (prefix.length === 0 || prefix.length + 3 > maxLen) {
    return `${rawPrefix.slice(0, limit).trimEnd()}...`;
  }
  return `${prefix}...`;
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

function computeGroupKeyByClassId(classes: ClassNode[]): Map<string, string> {
  const segsByClassId = new Map<string, string[]>();
  const nonEmptySegLists: string[][] = [];

  for (const cls of classes) {
    const raw = cls.namespace?.trim() ?? '';
    const segs = raw
      .split(/[/\\.]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '.' && s !== '..');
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

  const firstSeg = nonEmptySegLists[0][0]?.toLowerCase() ?? '';
  const allShareGenericFirst =
    GENERIC_ROOT_SEGMENTS.has(firstSeg) &&
    nonEmptySegLists.every((s) => (s[0]?.toLowerCase() ?? '') === firstSeg);

  for (const cls of classes) {
    const segs = segsByClassId.get(cls.id) ?? [];
    if (segs.length === 0) continue;

    let idx = commonPrefixLen;
    if (idx === 0 && allShareGenericFirst && segs.length > 1) {
      idx = 1;
      if (distinctKeys.size === 1) {
        while (
          idx + 1 < segs.length &&
          GENERIC_ROOT_SEGMENTS.has(segs[idx].toLowerCase())
        ) {
          idx += 1;
        }
      }
    }

    const groupTitle = segs[idx] ?? segs[segs.length - 1];
    if (groupTitle) {
      result.set(cls.id, groupTitle);
    }
  }

  return result;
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

  const props: ClassProperty[] = cls.props.map((prop) => {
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

  const seenMethodIds = new Set<string>();
  const methods: ClassMethod[] = cls.methods.map((method) => {
    const cleanName = sanitizeIdentSegment(method.name);
    const rawMethodId = method.id.trim().length > 0 ? sanitizeIdentSegment(method.id) : cleanName;
    const finalMethodId = allocateUniqueId(rawMethodId, seenMethodIds);
    methodMap.set(method.id, finalMethodId);

    const cleanParams = truncateParams(sanitizeDslText(method.params), DEFAULT_PARAM_MAX_LENGTH);
    const out: ClassMethod = {
      id: finalMethodId,
      visibility: method.visibility,
      name: cleanName,
      params: cleanParams,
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

/**
 * Convert an `AnalyzedGraph` into a validated, round-trip safe `Diagram` AST
 * with qualified IDs, truncated parameter lists, directory groups, deduplicated
 * edges, and an optional default `Note legenda`.
 */
export function graphToDiagram(
  graph: AnalyzedGraph,
  options: GraphToDiagramOptions,
): Diagram {
  const includeLegend = options.includeLegend ?? true;
  const usedTopLevelIds = new Set<string>();
  const classIdRemap = new Map<string, string>();
  const methodIdRemap = new Map<string, Map<string, string>>();

  const classes: ClassNode[] = graph.classes.map((cls) =>
    buildClassNode(cls, usedTopLevelIds, classIdRemap, methodIdRemap),
  );

  const classMap = new Map<string, ClassNode>();
  const methodIdSets = new Map<string, Set<string>>();
  for (const node of classes) {
    classMap.set(node.id, node);
    methodIdSets.set(node.id, new Set(node.methods.map((m) => m.id)));
  }

  const edges: Edge[] = [];
  const edgeIndexByKey = new Map<string, number>();

  for (const rawEdge of graph.edges) {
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
      from: fromMemberId ? { nodeId: fromNodeId, memberId: fromMemberId } : { nodeId: fromNodeId },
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

  let legendId: string | undefined;
  if (includeLegend) {
    legendId = allocateUniqueId('legenda', usedTopLevelIds);
  }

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
    groups.push({
      id: groupId,
      title: groupTitle,
      members,
    });
  }

  const notes: Note[] = [];
  if (includeLegend && legendId !== undefined) {
    notes.push({
      id: legendId,
      title: 'Legenda',
      content: DEFAULT_LEGEND_CONTENT,
    });
  }

  const detectLayers = options.detectLayers !== false;
  let layers: Layer[] | undefined;
  if (detectLayers && classes.length > 0) {
    const matchedByClass = new Map<ClassNode, string>();
    const usedLayerIds = new Set<string>();
    for (const cls of classes) {
      const detected = cls.layer ?? detectClassLayer(cls);
      if (detected) {
        matchedByClass.set(cls, detected);
        usedLayerIds.add(detected);
      }
    }
    if (usedLayerIds.size >= 2) {
      layers = STANDARD_LAYERS.filter((layer) => usedLayerIds.has(layer.id)).map((l) => ({ ...l }));
      for (const [cls, layerId] of matchedByClass) {
        cls.layer = layerId;
      }
    }
  }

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
