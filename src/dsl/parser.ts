import type {
  ClassMethod,
  ClassNode,
  ClassProperty,
  Diagram,
  DiagramKind,
  Edge,
  EdgeDirection,
  EdgeEndpoint,
  EdgeStyle,
  Group,
  Layer,
  Note,
  PageNode,
  PageSource,
  StatusKind,
  ViewportPreset,
  Visibility,
} from '../model/types.js';
import { DslSyntaxError, type SpanToken, type TokenKind, tokenizeWithSpans } from './lexer.js';

interface ParsedAttr {
  value: string;
  token: SpanToken;
}

type AttrMap = Record<string, ParsedAttr>;

interface PendingEdge {
  rawFrom: string;
  rawTo: string;
  style: EdgeStyle;
  direction: EdgeDirection;
  kind?: string;
  label?: string;
  status?: StatusKind;
  color?: string;
  id?: string;
}

const VALID_STATUSES = new Set<StatusKind>([
  'unchanged',
  'changed',
  'new',
  'proposed',
  'removed',
  'reference',
]);

const VALID_VIEWPORTS = new Set<ViewportPreset>(['desktop', 'tablet', 'mobile']);

const CLASS_KEYWORDS = new Map<string, string | undefined>([
  ['Class', undefined],
  ['Interface', 'interface'],
  ['Trait', 'trait'],
  ['Enum', 'enum'],
]);

const CLASS_ATTRS = new Set(['kind', 'layer', 'status', 'color', 'file', 'namespace', 'note']);
const METHOD_ATTRS = new Set(['id', 'status', 'tag', 'note']);
const PAGE_ATTRS = new Set(['route', 'layer', 'status', 'color', 'viewport', 'note']);
const EDGE_ATTRS = new Set(['id', 'style', 'direction', 'kind', 'status', 'color', 'label']);
const GROUP_ATTRS = new Set(['color']);
const LAYER_ATTRS = new Set(['color']);

function isArrowToken(tok: SpanToken): boolean {
  return tok.kind === 'arrow' || tok.kind === 'dashedArrow' || tok.kind === 'biArrow';
}

function validateStatus(value: string, tok: SpanToken): StatusKind {
  if (!VALID_STATUSES.has(value as StatusKind)) {
    throw new DslSyntaxError(`Invalid status '${value}'`, tok.line, tok.col);
  }
  return value as StatusKind;
}

function validateViewport(value: string, tok: SpanToken): ViewportPreset {
  if (!VALID_VIEWPORTS.has(value as ViewportPreset)) {
    throw new DslSyntaxError(`Invalid viewport '${value}'`, tok.line, tok.col);
  }
  return value as ViewportPreset;
}

function validateColor(attr: ParsedAttr): string {
  const { value, token } = attr;
  if (token.kind === 'color') {
    return value;
  }
  if (token.kind === 'string' && value.trim().length > 0) {
    return value;
  }
  throw new DslSyntaxError(`Invalid color '${value}'`, token.line, token.col);
}

/** Reconstruct type/parameter text while preserving spacing and collapsing multiline gaps. */
function joinTokens(tokens: SpanToken[], source: string): string {
  if (tokens.length === 0) return '';
  let out = source.slice(tokens[0].start, tokens[0].end);
  for (let i = 1; i < tokens.length; i++) {
    const prev = tokens[i - 1];
    const curr = tokens[i];
    const gap = source.slice(prev.end, curr.start);
    if (gap.length > 0) {
      const multilineOrComment = gap.includes('\n') || gap.includes('\r') || gap.includes('//');
      if (multilineOrComment) {
        const omitSpace =
          prev.value === '(' ||
          prev.value === '<' ||
          prev.value === '[' ||
          curr.value === ')' ||
          curr.value === '>' ||
          curr.value === ']' ||
          curr.value === ',';
        if (!omitSpace) {
          out += ' ';
        }
      } else {
        out += ' ';
      }
    }
    out += source.slice(curr.start, curr.end);
  }
  return out;
}

function resolveEndpoint(rawRef: string, knownNodeIds: Set<string>): EdgeEndpoint {
  if (knownNodeIds.has(rawRef)) {
    return { nodeId: rawRef };
  }
  let bestPrefix: string | undefined;
  for (const nodeId of knownNodeIds) {
    if (rawRef.startsWith(`${nodeId}.`) && (!bestPrefix || nodeId.length > bestPrefix.length)) {
      bestPrefix = nodeId;
    }
  }
  if (bestPrefix !== undefined) {
    return {
      nodeId: bestPrefix,
      memberId: rawRef.slice(bestPrefix.length + 1),
    };
  }
  const lastDot = rawRef.lastIndexOf('.');
  if (lastDot > 0) {
    return {
      nodeId: rawRef.slice(0, lastDot),
      memberId: rawRef.slice(lastDot + 1),
    };
  }
  return { nodeId: rawRef };
}

class Parser {
  private readonly tokens: SpanToken[];
  private readonly source: string;
  private pos = 0;

  constructor(source: string) {
    this.source = source;
    this.tokens = tokenizeWithSpans(source);
  }

  private peek(offset = 0): SpanToken {
    return this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1];
  }

  private advance(): SpanToken {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) {
      this.pos += 1;
    }
    return tok;
  }

  private check(kind: TokenKind, value?: string): boolean {
    const tok = this.peek();
    if (tok.kind !== kind) return false;
    return value === undefined || tok.value === value;
  }

  private expect(kind: TokenKind, message: string): SpanToken {
    const tok = this.peek();
    if (tok.kind !== kind) {
      throw new DslSyntaxError(message, tok.line, tok.col);
    }
    return this.advance();
  }

  private expectIdent(message: string): SpanToken {
    return this.expect('ident', message);
  }

  private expectString(message: string): SpanToken {
    return this.expect('string', message);
  }

  private consumeVisibility(): Visibility {
    const tok = this.peek();
    if (tok.kind === 'plus') {
      this.advance();
      return '+';
    }
    if (tok.kind === 'minus') {
      this.advance();
      return '-';
    }
    if (tok.kind === 'hash') {
      this.advance();
      return '#';
    }
    if (tok.kind === 'tilde') {
      this.advance();
      return '~';
    }
    // Split hex-like protected names (e.g. `#facade`) into `#` visibility + `facade` ident.
    if (tok.kind === 'color' && tok.value.length > 1 && /^[\p{L}_$]/u.test(tok.value[1])) {
      this.tokens[this.pos] = {
        kind: 'ident',
        value: tok.value.slice(1),
        line: tok.line,
        col: tok.col + 1,
        start: tok.start + 1,
        end: tok.end,
      };
      return '#';
    }
    return '';
  }

  private parseAttributes(allowedKeys: Set<string>, context: string): AttrMap {
    const lbracket = this.expect('lbracket', `Expected '[' to start ${context} attributes`);
    const attrs: AttrMap = Object.create(null);

    while (!this.check('rbracket')) {
      if (this.check('eof')) {
        throw new DslSyntaxError(`Unclosed '[' in ${context} attributes`, lbracket.line, lbracket.col);
      }
      const keyTok = this.expectIdent(`Expected attribute name in ${context}`);
      if (!allowedKeys.has(keyTok.value)) {
        throw new DslSyntaxError(`Unknown attribute '${keyTok.value}' in ${context}`, keyTok.line, keyTok.col);
      }
      this.expect('colon', `Expected ':' after attribute '${keyTok.value}'`);
      const valTok = this.peek();
      if (
        valTok.kind !== 'string' &&
        valTok.kind !== 'color' &&
        valTok.kind !== 'ident' &&
        valTok.kind !== 'number'
      ) {
        throw new DslSyntaxError(`Expected value for attribute '${keyTok.value}'`, valTok.line, valTok.col);
      }
      this.advance();
      attrs[keyTok.value] = { value: valTok.value, token: valTok };

      if (this.check('comma')) {
        this.advance();
      } else if (!this.check('rbracket')) {
        const next = this.peek();
        throw new DslSyntaxError("Expected ',' or ']' in attribute list", next.line, next.col);
      }
    }

    this.advance();
    return attrs;
  }

  /** Detect trailing `[key: value, ...]` method attributes without swallowing `Item[]` or `[T, U]`. */
  private startsMethodAttributeBlock(hasTypePrefix: boolean): boolean {
    if (!this.check('lbracket')) return false;
    const second = this.peek(1);
    const third = this.peek(2);
    if (second.kind !== 'ident' || third.kind !== 'colon') {
      return false;
    }
    if (!hasTypePrefix && !METHOD_ATTRS.has(second.value)) {
      return false;
    }

    let depth = 0;
    let braceDepth = 0;
    for (let offset = 0; ; offset++) {
      const tok = this.peek(offset);
      if (tok.kind === 'eof' || (tok.kind === 'rbrace' && braceDepth === 0 && depth <= 1)) {
        return true;
      }
      if (tok.kind === 'lbrace') {
        braceDepth += 1;
      } else if (tok.kind === 'rbrace') {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (tok.kind === 'lbracket') {
        depth += 1;
      } else if (tok.kind === 'rbracket') {
        depth -= 1;
        if (depth === 0) {
          if (offset === 1) return false;
          const after = this.peek(offset + 1);
          return after.kind === 'eof' || after.kind === 'rbrace' || after.line > tok.line;
        }
      }
    }
  }

  private parseTypeTokens(stopOnAttrs: boolean): SpanToken[] {
    const collected: SpanToken[] = [];
    let angleDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    let braceDepth = 0;

    while (true) {
      const tok = this.peek();
      const atTopDepth = angleDepth === 0 && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0;

      if (tok.kind === 'eof') break;
      if (atTopDepth && tok.kind === 'rbrace') break;
      if (atTopDepth && collected.length > 0 && tok.line > collected[collected.length - 1].line) break;
      if (atTopDepth && stopOnAttrs && tok.kind === 'lbracket' && this.startsMethodAttributeBlock(collected.length > 0)) break;

      this.advance();
      collected.push(tok);

      if (tok.kind === 'symbol' && tok.value === '<') angleDepth += 1;
      else if (tok.kind === 'symbol' && tok.value === '>') angleDepth = Math.max(0, angleDepth - 1);
      else if (tok.kind === 'lparen') parenDepth += 1;
      else if (tok.kind === 'rparen') parenDepth = Math.max(0, parenDepth - 1);
      else if (tok.kind === 'lbracket') bracketDepth += 1;
      else if (tok.kind === 'rbracket') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (tok.kind === 'lbrace') braceDepth += 1;
      else if (tok.kind === 'rbrace') braceDepth = Math.max(0, braceDepth - 1);
    }

    return collected;
  }

  private parsePropsBlock(): ClassProperty[] {
    this.advance(); // 'props'
    const lbrace = this.expect('lbrace', "Expected '{' after 'props'");
    const props: ClassProperty[] = [];

    while (!this.check('rbrace')) {
      if (this.check('eof')) {
        throw new DslSyntaxError("Unclosed '{' in props block", lbrace.line, lbrace.col);
      }
      const visibility = this.consumeVisibility();
      const nameTok = this.expectIdent('Expected property name');
      const prop: ClassProperty = { visibility, name: nameTok.value };

      if (this.check('colon')) {
        const colonTok = this.advance();
        const typeTokens = this.parseTypeTokens(false);
        if (typeTokens.length === 0) {
          throw new DslSyntaxError(`Expected property type after ':'`, colonTok.line, colonTok.col);
        }
        prop.type = joinTokens(typeTokens, this.source);
      } else {
        const next = this.peek();
        if (next.kind !== 'rbrace' && next.kind !== 'eof' && next.line === nameTok.line) {
          throw new DslSyntaxError(`Expected ':' or newline after property '${nameTok.value}'`, next.line, next.col);
        }
      }

      props.push(prop);
    }

    this.advance(); // '}'
    return props;
  }

  private parseMethod(): ClassMethod {
    const visibility = this.consumeVisibility();
    const nameTok = this.expectIdent('Expected method name');
    const lparen = this.expect('lparen', `Expected '(' after method name '${nameTok.value}'`);

    const paramTokens: SpanToken[] = [];
    let parenDepth = 1;
    let braceDepth = 0;
    let rparen = lparen;

    while (parenDepth > 0) {
      const tok = this.peek();
      if (tok.kind === 'eof' || (tok.kind === 'rbrace' && braceDepth === 0)) {
        throw new DslSyntaxError(`Unclosed '(' in method '${nameTok.value}'`, lparen.line, lparen.col);
      }
      this.advance();
      if (tok.kind === 'lparen') {
        parenDepth += 1;
      } else if (tok.kind === 'rparen') {
        parenDepth -= 1;
        if (parenDepth === 0) {
          rparen = tok;
          break;
        }
      } else if (tok.kind === 'lbrace') {
        braceDepth += 1;
      } else if (tok.kind === 'rbrace') {
        braceDepth -= 1;
      }
      paramTokens.push(tok);
    }

    let lastTok = rparen;
    let returnType: string | undefined;

    if (this.check('colon')) {
      const colonTok = this.advance();
      const retTokens = this.parseTypeTokens(true);
      if (retTokens.length === 0) {
        throw new DslSyntaxError(`Expected return type after ':' in method '${nameTok.value}'`, colonTok.line, colonTok.col);
      }
      returnType = joinTokens(retTokens, this.source);
      lastTok = retTokens[retTokens.length - 1];
    }

    let attrs: AttrMap = {};
    if (this.check('lbracket')) {
      attrs = this.parseAttributes(METHOD_ATTRS, `method '${nameTok.value}'`);
      lastTok = this.tokens[this.pos - 1];
    }

    const next = this.peek();
    if (next.kind !== 'rbrace' && next.kind !== 'eof' && next.line === lastTok.line) {
      throw new DslSyntaxError(`Unexpected token '${next.value}' after method signature`, next.line, next.col);
    }

    const method: ClassMethod = {
      id: attrs.id ? attrs.id.value : nameTok.value,
      visibility,
      name: nameTok.value,
      params: joinTokens(paramTokens, this.source),
    };
    if (returnType !== undefined) method.returnType = returnType;
    if (attrs.status) method.status = validateStatus(attrs.status.value, attrs.status.token);
    if (attrs.tag) method.tag = attrs.tag.value;
    if (attrs.note) method.note = attrs.note.value;

    return method;
  }

  private parseClass(defaultKind: string | undefined): ClassNode {
    this.advance(); // Class / Interface / Trait / Enum
    const idTok = this.expectIdent('Expected class identifier');
    const title = this.check('string') ? this.advance().value : idTok.value;
    const attrs = this.check('lbracket') ? this.parseAttributes(CLASS_ATTRS, `Class '${idTok.value}'`) : {};

    const node: ClassNode = {
      id: idTok.value,
      title,
      status: attrs.status ? validateStatus(attrs.status.value, attrs.status.token) : 'unchanged',
      props: [],
      methods: [],
    };

    const resolvedKind = attrs.kind?.value ?? defaultKind;
    if (resolvedKind !== undefined) node.kind = resolvedKind;
    if (attrs.layer) node.layer = attrs.layer.value;
    if (attrs.color) node.color = validateColor(attrs.color);
    if (attrs.file) node.file = attrs.file.value;
    if (attrs.namespace) node.namespace = attrs.namespace.value;
    if (attrs.note) node.note = attrs.note.value;

    if (this.check('lbrace')) {
      const lbrace = this.advance();
      while (!this.check('rbrace')) {
        if (this.check('eof')) {
          throw new DslSyntaxError(`Unclosed '{' in Class '${idTok.value}'`, lbrace.line, lbrace.col);
        }
        if (this.check('ident', 'props') && this.peek(1).kind === 'lbrace') {
          node.props.push(...this.parsePropsBlock());
        } else if (this.check('ident', 'note') && this.peek(1).kind === 'colon') {
          this.advance();
          this.advance();
          node.note = this.expectString("Expected note string after 'note:'").value;
        } else {
          node.methods.push(this.parseMethod());
        }
      }
      this.advance();
    }

    return node;
  }

  private parsePage(): PageNode {
    this.advance(); // Page
    const idTok = this.expectIdent('Expected page identifier');
    const title = this.check('string') ? this.advance().value : idTok.value;
    const attrs = this.check('lbracket') ? this.parseAttributes(PAGE_ATTRS, `Page '${idTok.value}'`) : {};

    let source: PageSource | undefined;
    let note = attrs.note?.value;

    if (this.check('lbrace')) {
      const lbrace = this.advance();
      while (!this.check('rbrace')) {
        if (this.check('eof')) {
          throw new DslSyntaxError(`Unclosed '{' in Page '${idTok.value}'`, lbrace.line, lbrace.col);
        }
        const keyTok = this.expectIdent(`Expected property inside Page '${idTok.value}'`);
        this.expect('colon', `Expected ':' after '${keyTok.value}'`);
        const valTok = this.expectString(`Expected string value after '${keyTok.value}:'`);

        if (keyTok.value === 'src' || keyTok.value === 'html' || keyTok.value === 'image') {
          if (source !== undefined) {
            throw new DslSyntaxError(
              `Duplicate page source '${keyTok.value}' in Page '${idTok.value}'`,
              keyTok.line,
              keyTok.col,
            );
          }
          source =
            keyTok.value === 'html'
              ? { type: 'html', content: valTok.value }
              : { type: keyTok.value, path: valTok.value };
        } else if (keyTok.value === 'note') {
          note = valTok.value;
        } else {
          throw new DslSyntaxError(`Unknown property '${keyTok.value}' in Page '${idTok.value}'`, keyTok.line, keyTok.col);
        }
      }
      this.advance();
    }

    const page: PageNode = {
      id: idTok.value,
      title,
      status: attrs.status ? validateStatus(attrs.status.value, attrs.status.token) : 'unchanged',
      viewport: attrs.viewport ? validateViewport(attrs.viewport.value, attrs.viewport.token) : 'desktop',
      source: source ?? { type: 'html', content: '' },
    };
    if (attrs.route) page.route = attrs.route.value;
    if (attrs.layer) page.layer = attrs.layer.value;
    if (attrs.color) page.color = validateColor(attrs.color);
    if (note !== undefined) page.note = note;

    return page;
  }

  private parseLayers(): Layer[] {
    const kwTok = this.advance(); // Layers
    const lbrace = this.expect('lbrace', `Expected '{' after '${kwTok.value}'`);
    const layers: Layer[] = [];
    while (!this.check('rbrace')) {
      if (this.check('eof')) {
        throw new DslSyntaxError("Unclosed '{' in Layers block", lbrace.line, lbrace.col);
      }
      const idTok = this.expectIdent('Expected layer identifier in Layers block');
      const title = this.check('string') ? this.advance().value : idTok.value;
      const attrs = this.check('lbracket')
        ? this.parseAttributes(LAYER_ATTRS, `Layer '${idTok.value}'`)
        : {};
      const layer: Layer = { id: idTok.value, title };
      if (attrs.color) layer.color = validateColor(attrs.color);
      layers.push(layer);
      if (this.check('comma')) {
        this.advance();
      }
    }
    this.advance(); // '}'
    return layers;
  }

  private parseGroup(): Group {
    this.advance(); // Group
    const idTok = this.expectIdent('Expected group identifier');
    const title = this.check('string') ? this.advance().value : idTok.value;
    const attrs = this.check('lbracket') ? this.parseAttributes(GROUP_ATTRS, `Group '${idTok.value}'`) : {};
    const members: string[] = [];

    if (this.check('lbrace')) {
      const lbrace = this.advance();
      while (!this.check('rbrace')) {
        if (this.check('eof')) {
          throw new DslSyntaxError(`Unclosed '{' in Group '${idTok.value}'`, lbrace.line, lbrace.col);
        }
        const memberTok = this.expectIdent(`Expected member node identifier in Group '${idTok.value}'`);
        members.push(memberTok.value);
        if (this.check('comma')) {
          this.advance();
        }
      }
      this.advance();
    }

    const group: Group = { id: idTok.value, title, members };
    if (attrs.color) group.color = validateColor(attrs.color);
    return group;
  }

  private parseNote(): Note {
    this.advance(); // Note
    const idTok = this.expectIdent('Expected note identifier');
    const title = this.check('string') ? this.advance().value : undefined;
    const lbrace = this.expect('lbrace', `Expected '{' in Note '${idTok.value}'`);

    let content = '';
    if (!this.check('rbrace')) {
      if (this.check('eof')) {
        throw new DslSyntaxError(`Unclosed '{' in Note '${idTok.value}'`, lbrace.line, lbrace.col);
      }
      content = this.expectString(`Expected note content string in Note '${idTok.value}'`).value;
    }

    if (this.check('eof')) {
      throw new DslSyntaxError(`Unclosed '{' in Note '${idTok.value}'`, lbrace.line, lbrace.col);
    }
    this.expect('rbrace', `Expected '}' to close Note '${idTok.value}'`);

    const note: Note = { id: idTok.value, content };
    if (title !== undefined) note.title = title;
    return note;
  }

  private parseEdge(): PendingEdge {
    const fromTok = this.expectIdent('Expected edge source endpoint');
    const arrowTok = this.advance();
    const toTok = this.expectIdent('Expected edge target endpoint');

    let style: EdgeStyle = arrowTok.kind === 'dashedArrow' ? 'dashed' : 'solid';
    let direction: EdgeDirection = arrowTok.kind === 'biArrow' ? 'bidirectional' : 'forward';
    let label: string | undefined;

    if (this.check('colon')) {
      this.advance();
      label = this.expectString("Expected edge label string after ':'").value;
    }

    const attrs = this.check('lbracket') ? this.parseAttributes(EDGE_ATTRS, 'edge') : {};

    if (attrs.style) {
      const val = attrs.style.value;
      if (val !== 'solid' && val !== 'dashed') {
        throw new DslSyntaxError(`Invalid edge style '${val}'`, attrs.style.token.line, attrs.style.token.col);
      }
      style = val;
    }
    if (attrs.direction) {
      const val = attrs.direction.value;
      if (val !== 'forward' && val !== 'bidirectional') {
        throw new DslSyntaxError(
          `Invalid edge direction '${val}'`,
          attrs.direction.token.line,
          attrs.direction.token.col,
        );
      }
      direction = val;
    }
    if (attrs.label) {
      label = attrs.label.value;
    }

    const edge: PendingEdge = {
      rawFrom: fromTok.value,
      rawTo: toTok.value,
      style,
      direction,
    };
    if (attrs.id) edge.id = attrs.id.value;
    if (attrs.kind) edge.kind = attrs.kind.value;
    if (label !== undefined) edge.label = label;
    if (attrs.status) edge.status = validateStatus(attrs.status.value, attrs.status.token);
    if (attrs.color) edge.color = validateColor(attrs.color);

    return edge;
  }

  parse(): Diagram {
    const headerTok = this.peek();
    if (headerTok.kind !== 'ident' || headerTok.value !== 'Diagram') {
      throw new DslSyntaxError("Expected 'Diagram' header at start of file", headerTok.line, headerTok.col);
    }
    this.advance();

    const kindTok = this.expectIdent("Expected diagram kind 'classes' or 'pages'");
    if (kindTok.value !== 'classes' && kindTok.value !== 'pages') {
      throw new DslSyntaxError(
        `Invalid diagram kind '${kindTok.value}'; expected 'classes' or 'pages'`,
        kindTok.line,
        kindTok.col,
      );
    }
    const kind: DiagramKind = kindTok.value;
    const title = this.expectString('Expected diagram title string').value;

    let diagramNote: string | undefined;
    if (this.check('lbrace')) {
      const lbrace = this.advance();
      while (!this.check('rbrace')) {
        if (this.check('eof')) {
          throw new DslSyntaxError("Unclosed '{' in Diagram block", lbrace.line, lbrace.col);
        }
        const keyTok = this.expectIdent("Expected 'note' in Diagram block");
        if (keyTok.value !== 'note') {
          throw new DslSyntaxError(`Unexpected property '${keyTok.value}' in Diagram block`, keyTok.line, keyTok.col);
        }
        this.expect('colon', "Expected ':' after 'note'");
        diagramNote = this.expectString("Expected string after 'note:'").value;
      }
      this.advance();
    }

    const layers: Layer[] = [];
    const classes: ClassNode[] = [];
    const pages: PageNode[] = [];
    const groups: Group[] = [];
    const notes: Note[] = [];
    const pendingEdges: PendingEdge[] = [];

    while (!this.check('eof')) {
      const tok = this.peek();
      if (tok.kind === 'ident' && isArrowToken(this.peek(1))) {
        pendingEdges.push(this.parseEdge());
        continue;
      }
      if (tok.kind === 'ident' && tok.value === 'Layers') {
        layers.push(...this.parseLayers());
        continue;
      }
      if (tok.kind === 'ident' && CLASS_KEYWORDS.has(tok.value)) {
        classes.push(this.parseClass(CLASS_KEYWORDS.get(tok.value)));
        continue;
      }
      if (tok.kind === 'ident' && tok.value === 'Page') {
        pages.push(this.parsePage());
        continue;
      }
      if (tok.kind === 'ident' && tok.value === 'Group') {
        groups.push(this.parseGroup());
        continue;
      }
      if (tok.kind === 'ident' && tok.value === 'Note') {
        notes.push(this.parseNote());
        continue;
      }
      throw new DslSyntaxError(`Unexpected statement starting with '${tok.value}'`, tok.line, tok.col);
    }

    const knownNodeIds = new Set<string>([
      ...classes.map((c) => c.id),
      ...pages.map((p) => p.id),
    ]);

    const edges: Edge[] = pendingEdges.map((pending) => {
      const edge: Edge = {
        from: resolveEndpoint(pending.rawFrom, knownNodeIds),
        to: resolveEndpoint(pending.rawTo, knownNodeIds),
        style: pending.style,
        direction: pending.direction,
      };
      if (pending.id !== undefined) edge.id = pending.id;
      if (pending.kind !== undefined) edge.kind = pending.kind;
      if (pending.label !== undefined) edge.label = pending.label;
      if (pending.status !== undefined) edge.status = pending.status;
      if (pending.color !== undefined) edge.color = pending.color;
      return edge;
    });

    const diagram: Diagram = { kind, title, classes, pages, edges, groups, notes };
    if (layers.length > 0) diagram.layers = layers;
    if (diagramNote !== undefined) diagram.note = diagramNote;
    return diagram;
  }
}

/** Parse a `.dg` DSL source string into a `Diagram` AST. */
export function parseDiagram(source: string): Diagram {
  return new Parser(source).parse();
}
