import { formatEndpoint } from '../model/edgeKey.js';
import type {
    ClassMethod,
    ClassNode,
    ClassProperty,
    Diagram,
    Edge,
    Group,
    Layer,
    Note,
    PageNode,
} from '../model/types.js';

const IDENT_EXACT_RE = /^(?:[\p{L}_$](?:[\p{L}\p{N}_$]|-(?=[\p{L}\p{N}_$])|\.(?=[\p{L}_$]))*)$/u;
const HEX_COLOR_EXACT_RE = /^#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})$/;

const CLASS_KEYWORD_BY_KIND = new Map<string, string>([
    ['interface', 'Interface'],
    ['trait', 'Trait'],
    ['enum', 'Enum'],
]);

function formatQuotedString(value: string): string {
    const escaped = value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t');
    return `"${escaped}"`;
}

function canUseTripleMultiline(value: string): boolean {
    if (!value.includes('\n') || value.includes('\r')) return false;
    if (value.startsWith('\n') || value.endsWith('\n')) return false;
    if (value.endsWith('\\') || value.includes("\\'''")) return false;

    const lines = value.split('\n');
    let hasZeroIndentNonEmpty = false;
    for (const line of lines) {
        if (line.length === 0) continue;
        if (/^[ \t]+$/.test(line)) return false;
        if (/^\S/.test(line)) {
            hasZeroIndentNonEmpty = true;
        }
    }
    return hasZeroIndentNonEmpty;
}

function formatString(
    value: string,
    contentIndent: string,
    closingIndent: string,
    preferTriple = false,
): string {
    if (canUseTripleMultiline(value)) {
        const escaped = value.replace(/'''/g, "\\'''");
        const body = escaped
            .split('\n')
            .map((line) => (line.length === 0 ? '' : `${contentIndent}${line}`))
            .join('\n');
        return `'''\n${body}\n${closingIndent}'''`;
    }

    if (
        preferTriple &&
        !value.includes('\n') &&
        !value.includes('\r') &&
        !value.includes("'''") &&
        !value.endsWith('\\')
    ) {
        return `'''${value}'''`;
    }

    return formatQuotedString(value);
}

function formatAttrValue(value: string): string {
    return IDENT_EXACT_RE.test(value) ? value : formatQuotedString(value);
}

function formatColorValue(value: string): string {
    return HEX_COLOR_EXACT_RE.test(value) ? value : formatQuotedString(value);
}

function formatAttrList(pairs: Array<[string, string]>): string {
    if (pairs.length === 0) return '';
    return ` [${pairs.map(([k, v]) => `${k}: ${v}`).join(', ')}]`;
}

function serializeProperty(prop: ClassProperty): string {
    const vis = prop.visibility ? `${prop.visibility} ` : '';
    const typePart = prop.type !== undefined ? `: ${prop.type}` : '';
    return `    ${vis}${prop.name}${typePart}`;
}

function serializeMethod(method: ClassMethod): string {
    const vis = method.visibility ? `${method.visibility} ` : '';
    const retPart = method.returnType !== undefined ? `: ${method.returnType}` : '';
    const attrs: Array<[string, string]> = [];
    if (method.id !== method.name) attrs.push(['id', formatAttrValue(method.id)]);
    if (method.status !== undefined) attrs.push(['status', method.status]);
    if (method.tag !== undefined) attrs.push(['tag', formatAttrValue(method.tag)]);
    if (method.note !== undefined) attrs.push(['note', formatQuotedString(method.note)]);
    return `  ${vis}${method.name}(${method.params})${retPart}${formatAttrList(attrs)}`;
}

function serializeClass(node: ClassNode): string {
    const mappedKeyword = node.kind ? CLASS_KEYWORD_BY_KIND.get(node.kind) : undefined;
    const keyword = mappedKeyword ?? 'Class';
    const titlePart = node.title !== node.id ? ` ${formatQuotedString(node.title)}` : '';

    const attrs: Array<[string, string]> = [];
    if (node.kind !== undefined && mappedKeyword === undefined) {
        attrs.push(['kind', formatAttrValue(node.kind)]);
    }
    if (node.layer !== undefined) {
        attrs.push(['layer', formatAttrValue(node.layer)]);
    }
    if (node.status !== 'unchanged') {
        attrs.push(['status', node.status]);
    }
    if (node.color !== undefined) {
        attrs.push(['color', formatColorValue(node.color)]);
    }
    if (node.file !== undefined) {
        attrs.push(['file', formatQuotedString(node.file)]);
    }
    if (node.namespace !== undefined) {
        attrs.push(['namespace', formatQuotedString(node.namespace)]);
    }

    const header = `${keyword} ${node.id}${titlePart}${formatAttrList(attrs)}`;
    const bodyLines: string[] = [];

    if (node.props.length > 0) {
        bodyLines.push('  props {');
        for (const prop of node.props) {
            bodyLines.push(serializeProperty(prop));
        }
        bodyLines.push('  }');
    }

    for (const method of node.methods) {
        bodyLines.push(serializeMethod(method));
    }

    if (node.note !== undefined) {
        bodyLines.push(`  note: ${formatString(node.note, '    ', '  ')}`);
    }

    if (bodyLines.length === 0) {
        return header;
    }

    return `${header} {\n${bodyLines.join('\n')}\n}`;
}

function serializePage(page: PageNode): string {
    const titlePart = page.title !== page.id ? ` ${formatQuotedString(page.title)}` : '';
    const attrs: Array<[string, string]> = [];
    if (page.route !== undefined) attrs.push(['route', formatQuotedString(page.route)]);
    if (page.layer !== undefined) attrs.push(['layer', formatAttrValue(page.layer)]);
    if (page.status !== 'unchanged') attrs.push(['status', page.status]);
    if (page.color !== undefined) attrs.push(['color', formatColorValue(page.color)]);
    if (page.viewport !== 'desktop') attrs.push(['viewport', page.viewport]);

    const header = `Page ${page.id}${titlePart}${formatAttrList(attrs)}`;
    const bodyLines: string[] = [];

    if (page.source.type === 'src') {
        bodyLines.push(`  src: ${formatQuotedString(page.source.path)}`);
    } else if (page.source.type === 'image') {
        bodyLines.push(`  image: ${formatQuotedString(page.source.path)}`);
    } else if (page.source.content.length > 0) {
        bodyLines.push(`  html: ${formatString(page.source.content, '    ', '  ', true)}`);
    }

    if (page.note !== undefined) {
        bodyLines.push(`  note: ${formatString(page.note, '    ', '  ')}`);
    }

    if (bodyLines.length === 0) {
        return header;
    }

    return `${header} {\n${bodyLines.join('\n')}\n}`;
}

function serializeEdge(edge: Edge): string {
    const from = formatEndpoint(edge.from.nodeId, edge.from.memberId);
    const to = formatEndpoint(edge.to.nodeId, edge.to.memberId);

    let operator = '->';
    if (edge.direction === 'bidirectional') {
        operator = '-->';
    } else if (edge.style === 'dashed') {
        operator = '..>';
    }

    const labelPart = edge.label !== undefined ? ` : ${formatQuotedString(edge.label)}` : '';
    const attrs: Array<[string, string]> = [];
    if (edge.id !== undefined) attrs.push(['id', formatAttrValue(edge.id)]);
    if (edge.direction === 'bidirectional' && edge.style === 'dashed') {
        attrs.push(['style', 'dashed']);
    }
    if (edge.kind !== undefined) attrs.push(['kind', formatAttrValue(edge.kind)]);
    if (edge.status !== undefined) attrs.push(['status', edge.status]);
    if (edge.color !== undefined) attrs.push(['color', formatColorValue(edge.color)]);

    return `${from} ${operator} ${to}${labelPart}${formatAttrList(attrs)}`;
}

function serializeGroup(group: Group): string {
    const titlePart = group.title !== group.id ? ` ${formatQuotedString(group.title)}` : '';
    const attrs: Array<[string, string]> = [];
    if (group.color !== undefined) attrs.push(['color', formatColorValue(group.color)]);

    const header = `Group ${group.id}${titlePart}${formatAttrList(attrs)}`;
    if (group.members.length === 0) {
        return header;
    }
    const memberLines = group.members.map((member) => `  ${member}`);
    return `${header} {\n${memberLines.join('\n')}\n}`;
}

function serializeNote(note: Note): string {
    const titlePart = note.title !== undefined ? ` ${formatQuotedString(note.title)}` : '';
    if (note.content.length === 0) {
        return `Note ${note.id}${titlePart} {}`;
    }
    const contentStr = formatString(note.content, '    ', '  ', note.content.includes('\n'));
    return `Note ${note.id}${titlePart} {\n  ${contentStr}\n}`;
}

function serializeLayers(layers: Layer[]): string {
    const lines = layers.map((layer) => {
        const titlePart = layer.title !== layer.id ? ` ${formatQuotedString(layer.title)}` : '';
        const attrs: Array<[string, string]> = [];
        if (layer.color !== undefined) attrs.push(['color', formatColorValue(layer.color)]);
        return `  ${layer.id}${titlePart}${formatAttrList(attrs)}`;
    });
    return `Layers {\n${lines.join('\n')}\n}`;
}

/** Serialize a `Diagram` AST into deterministic, round-trip safe `.dg` DSL text. */
export function serializeDiagram(diagram: Diagram): string {
    const blocks: string[] = [];

    const headerPrefix = `Diagram ${diagram.kind} ${formatQuotedString(diagram.title)}`;
    if (diagram.note !== undefined) {
        blocks.push(`${headerPrefix} {\n  note: ${formatString(diagram.note, '    ', '  ')}\n}`);
    } else {
        blocks.push(headerPrefix);
    }

    if (diagram.layers && diagram.layers.length > 0) {
        blocks.push(serializeLayers(diagram.layers));
    }

    for (const cls of diagram.classes) {
        blocks.push(serializeClass(cls));
    }

    for (const page of diagram.pages) {
        blocks.push(serializePage(page));
    }

    if (diagram.edges.length > 0) {
        blocks.push(diagram.edges.map(serializeEdge).join('\n'));
    }

    for (const group of diagram.groups) {
        blocks.push(serializeGroup(group));
    }

    for (const note of diagram.notes) {
        blocks.push(serializeNote(note));
    }

    return `${blocks.join('\n\n')}\n`;
}
