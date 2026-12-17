import type {
    ClassMethod,
    ClassNode,
    ClassProperty,
    Diagram,
    DiagramKind,
    EdgeDirection,
    EdgeStyle,
    Group,
    Layer,
    Note,
    PageNode,
    PageSource,
} from '../model/index.js';
import {
    CLASS_ATTRS,
    CLASS_KEYWORDS,
    EDGE_ATTRS,
    GROUP_ATTRS,
    LAYER_ATTRS,
    METHOD_ATTRS,
    PAGE_ATTRS,
} from './constants.js';
import {
    TokenCursor,
    buildEdges,
    isArrowToken,
    joinTokens,
    validateColor,
    validateStatus,
    validateViewport,
} from './parserUtils.js';
import { type AttrMap, DslSyntaxError, type PendingEdge } from './types.js';

class Parser {
    private readonly cursor: TokenCursor;

    constructor(source: string) {
        this.cursor = new TokenCursor(source);
    }

    private parsePropsBlock(): ClassProperty[] {
        const c = this.cursor;
        c.advance(); // 'props'
        const lbrace = c.expect('lbrace', "Expected '{' after 'props'");
        const props: ClassProperty[] = [];

        while (!c.check('rbrace')) {
            if (c.check('eof')) {
                throw new DslSyntaxError("Unclosed '{' in props block", lbrace.line, lbrace.col);
            }
            const visibility = c.consumeVisibility();
            const nameTok = c.expectIdent('Expected property name');
            const prop: ClassProperty = { visibility, name: nameTok.value };

            if (c.check('colon')) {
                const colonTok = c.advance();
                const typeTokens = c.parseTypeTokens(false);
                if (typeTokens.length === 0) {
                    throw new DslSyntaxError(
                        `Expected property type after ':'`,
                        colonTok.line,
                        colonTok.col,
                    );
                }
                prop.type = joinTokens(typeTokens, c.source);
            } else {
                const next = c.peek();
                if (next.kind !== 'rbrace' && next.kind !== 'eof' && next.line === nameTok.line) {
                    throw new DslSyntaxError(
                        `Expected ':' or newline after property '${nameTok.value}'`,
                        next.line,
                        next.col,
                    );
                }
            }

            props.push(prop);
        }

        c.advance(); // '}'
        return props;
    }

    private parseMethod(): ClassMethod {
        const c = this.cursor;
        const visibility = c.consumeVisibility();
        const isStatic = c.check('ident', 'static') && c.peek(1).kind === 'ident';
        if (isStatic) {
            c.advance();
        }
        const nameTok = c.expectIdent('Expected method name');
        const lparen = c.expect('lparen', `Expected '(' after method name '${nameTok.value}'`);
        const { paramTokens, rparen } = c.parseMethodParamTokens(nameTok.value, lparen);

        let lastTok = rparen;
        let returnType: string | undefined;

        if (c.check('colon')) {
            const colonTok = c.advance();
            const retTokens = c.parseTypeTokens(true);
            if (retTokens.length === 0) {
                throw new DslSyntaxError(
                    `Expected return type after ':' in method '${nameTok.value}'`,
                    colonTok.line,
                    colonTok.col,
                );
            }
            returnType = joinTokens(retTokens, c.source);
            lastTok = retTokens[retTokens.length - 1];
        }

        let attrs: AttrMap = {};
        if (c.check('lbracket')) {
            attrs = c.parseAttributes(METHOD_ATTRS, `method '${nameTok.value}'`);
            lastTok = c.prev();
        }

        const next = c.peek();
        if (next.kind !== 'rbrace' && next.kind !== 'eof' && next.line === lastTok.line) {
            throw new DslSyntaxError(
                `Unexpected token '${next.value}' after method signature`,
                next.line,
                next.col,
            );
        }

        const method: ClassMethod = {
            id: attrs.id ? attrs.id.value : nameTok.value,
            visibility,
            name: nameTok.value,
            params: joinTokens(paramTokens, c.source),
        };
        if (isStatic) method.isStatic = true;
        if (returnType !== undefined) method.returnType = returnType;
        if (attrs.status) method.status = validateStatus(attrs.status.value, attrs.status.token);
        if (attrs.tag) method.tag = attrs.tag.value;
        if (attrs.note) method.note = attrs.note.value;

        return method;
    }

    private parseClass(defaultKind: string | undefined): ClassNode {
        const c = this.cursor;
        c.advance(); // Class / Interface / Trait / Enum
        const idTok = c.expectIdent('Expected class identifier');
        const title = c.check('string') ? c.advance().value : idTok.value;
        const attrs = c.check('lbracket')
            ? c.parseAttributes(CLASS_ATTRS, `Class '${idTok.value}'`)
            : {};

        const node: ClassNode = {
            id: idTok.value,
            title,
            status: attrs.status
                ? validateStatus(attrs.status.value, attrs.status.token)
                : 'unchanged',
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

        if (c.check('lbrace')) {
            const lbrace = c.advance();
            while (!c.check('rbrace')) {
                if (c.check('eof')) {
                    throw new DslSyntaxError(
                        `Unclosed '{' in Class '${idTok.value}'`,
                        lbrace.line,
                        lbrace.col,
                    );
                }
                if (c.check('ident', 'props') && c.peek(1).kind === 'lbrace') {
                    node.props.push(...this.parsePropsBlock());
                } else if (c.check('ident', 'note') && c.peek(1).kind === 'colon') {
                    c.advance();
                    c.advance();
                    node.note = c.expectString("Expected note string after 'note:'").value;
                } else {
                    node.methods.push(this.parseMethod());
                }
            }
            c.advance();
        }

        return node;
    }

    private parsePage(): PageNode {
        const c = this.cursor;
        c.advance(); // Page
        const idTok = c.expectIdent('Expected page identifier');
        const title = c.check('string') ? c.advance().value : idTok.value;
        const attrs = c.check('lbracket')
            ? c.parseAttributes(PAGE_ATTRS, `Page '${idTok.value}'`)
            : {};

        let source: PageSource | undefined;
        let note = attrs.note?.value;

        if (c.check('lbrace')) {
            const lbrace = c.advance();
            while (!c.check('rbrace')) {
                if (c.check('eof')) {
                    throw new DslSyntaxError(
                        `Unclosed '{' in Page '${idTok.value}'`,
                        lbrace.line,
                        lbrace.col,
                    );
                }
                const keyTok = c.expectIdent(`Expected property inside Page '${idTok.value}'`);
                c.expect('colon', `Expected ':' after '${keyTok.value}'`);
                const valTok = c.expectString(`Expected string value after '${keyTok.value}:'`);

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
                    throw new DslSyntaxError(
                        `Unknown property '${keyTok.value}' in Page '${idTok.value}'`,
                        keyTok.line,
                        keyTok.col,
                    );
                }
            }
            c.advance();
        }

        const page: PageNode = {
            id: idTok.value,
            title,
            status: attrs.status
                ? validateStatus(attrs.status.value, attrs.status.token)
                : 'unchanged',
            viewport: attrs.viewport
                ? validateViewport(attrs.viewport.value, attrs.viewport.token)
                : 'desktop',
            source: source ?? { type: 'html', content: '' },
        };
        if (attrs.route) page.route = attrs.route.value;
        if (attrs.layer) page.layer = attrs.layer.value;
        if (attrs.color) page.color = validateColor(attrs.color);
        if (note !== undefined) page.note = note;

        return page;
    }

    private parseLayers(): Layer[] {
        const c = this.cursor;
        const kwTok = c.advance(); // Layers
        const lbrace = c.expect('lbrace', `Expected '{' after '${kwTok.value}'`);
        const layers: Layer[] = [];
        while (!c.check('rbrace')) {
            if (c.check('eof')) {
                throw new DslSyntaxError("Unclosed '{' in Layers block", lbrace.line, lbrace.col);
            }
            const idTok = c.expectIdent('Expected layer identifier in Layers block');
            const title = c.check('string') ? c.advance().value : idTok.value;
            const attrs = c.check('lbracket')
                ? c.parseAttributes(LAYER_ATTRS, `Layer '${idTok.value}'`)
                : {};
            const layer: Layer = { id: idTok.value, title };
            if (attrs.color) layer.color = validateColor(attrs.color);
            layers.push(layer);
            if (c.check('comma')) {
                c.advance();
            }
        }
        c.advance(); // '}'
        return layers;
    }

    private parseGroup(): Group {
        const c = this.cursor;
        c.advance(); // Group
        const idTok = c.expectIdent('Expected group identifier');
        const title = c.check('string') ? c.advance().value : idTok.value;
        const attrs = c.check('lbracket')
            ? c.parseAttributes(GROUP_ATTRS, `Group '${idTok.value}'`)
            : {};
        const members: string[] = [];

        if (c.check('lbrace')) {
            const lbrace = c.advance();
            while (!c.check('rbrace')) {
                if (c.check('eof')) {
                    throw new DslSyntaxError(
                        `Unclosed '{' in Group '${idTok.value}'`,
                        lbrace.line,
                        lbrace.col,
                    );
                }
                const memberTok = c.expectIdent(
                    `Expected member node identifier in Group '${idTok.value}'`,
                );
                members.push(memberTok.value);
                if (c.check('comma')) {
                    c.advance();
                }
            }
            c.advance();
        }

        const group: Group = { id: idTok.value, title, members };
        if (attrs.color) group.color = validateColor(attrs.color);
        return group;
    }

    private parseNote(): Note {
        const c = this.cursor;
        c.advance(); // Note
        const idTok = c.expectIdent('Expected note identifier');
        const title = c.check('string') ? c.advance().value : undefined;
        const lbrace = c.expect('lbrace', `Expected '{' in Note '${idTok.value}'`);

        let content = '';
        if (!c.check('rbrace')) {
            if (c.check('eof')) {
                throw new DslSyntaxError(
                    `Unclosed '{' in Note '${idTok.value}'`,
                    lbrace.line,
                    lbrace.col,
                );
            }
            content = c.expectString(`Expected note content string in Note '${idTok.value}'`).value;
        }

        if (c.check('eof')) {
            throw new DslSyntaxError(
                `Unclosed '{' in Note '${idTok.value}'`,
                lbrace.line,
                lbrace.col,
            );
        }
        c.expect('rbrace', `Expected '}' to close Note '${idTok.value}'`);

        const note: Note = { id: idTok.value, content };
        if (title !== undefined) note.title = title;
        return note;
    }

    private parseEdge(): PendingEdge {
        const c = this.cursor;
        const fromTok = c.expectIdent('Expected edge source endpoint');
        const arrowTok = c.advance();
        const toTok = c.expectIdent('Expected edge target endpoint');

        let style: EdgeStyle = arrowTok.kind === 'dashedArrow' ? 'dashed' : 'solid';
        let direction: EdgeDirection = arrowTok.kind === 'biArrow' ? 'bidirectional' : 'forward';
        let label: string | undefined;

        if (c.check('colon')) {
            c.advance();
            label = c.expectString("Expected edge label string after ':'").value;
        }

        const attrs = c.check('lbracket') ? c.parseAttributes(EDGE_ATTRS, 'edge') : {};

        if (attrs.style) {
            const val = attrs.style.value;
            if (val !== 'solid' && val !== 'dashed') {
                throw new DslSyntaxError(
                    `Invalid edge style '${val}'`,
                    attrs.style.token.line,
                    attrs.style.token.col,
                );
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
        if (attrs.label) label = attrs.label.value;

        const edge: PendingEdge = { rawFrom: fromTok.value, rawTo: toTok.value, style, direction };
        if (attrs.id) edge.id = attrs.id.value;
        if (attrs.kind) edge.kind = attrs.kind.value;
        if (label !== undefined) edge.label = label;
        if (attrs.status) edge.status = validateStatus(attrs.status.value, attrs.status.token);
        if (attrs.color) edge.color = validateColor(attrs.color);

        return edge;
    }

    private parseHeader(): { kind: DiagramKind; title: string; diagramNote?: string } {
        const c = this.cursor;
        const headerTok = c.peek();
        if (headerTok.kind !== 'ident' || headerTok.value !== 'Diagram') {
            throw new DslSyntaxError(
                "Expected 'Diagram' header at start of file",
                headerTok.line,
                headerTok.col,
            );
        }
        c.advance();

        const kindTok = c.expectIdent("Expected diagram kind 'classes' or 'pages'");
        if (kindTok.value !== 'classes' && kindTok.value !== 'pages') {
            throw new DslSyntaxError(
                `Invalid diagram kind '${kindTok.value}'; expected 'classes' or 'pages'`,
                kindTok.line,
                kindTok.col,
            );
        }
        const kind: DiagramKind = kindTok.value;
        const title = c.expectString('Expected diagram title string').value;

        let diagramNote: string | undefined;
        if (c.check('lbrace')) {
            const lbrace = c.advance();
            while (!c.check('rbrace')) {
                if (c.check('eof')) {
                    throw new DslSyntaxError(
                        "Unclosed '{' in Diagram block",
                        lbrace.line,
                        lbrace.col,
                    );
                }
                const keyTok = c.expectIdent("Expected 'note' in Diagram block");
                if (keyTok.value !== 'note') {
                    throw new DslSyntaxError(
                        `Unexpected property '${keyTok.value}' in Diagram block`,
                        keyTok.line,
                        keyTok.col,
                    );
                }
                c.expect('colon', "Expected ':' after 'note'");
                diagramNote = c.expectString("Expected string after 'note:'").value;
            }
            c.advance();
        }

        return { kind, title, diagramNote };
    }

    parse(): Diagram {
        const { kind, title, diagramNote } = this.parseHeader();
        const layers: Layer[] = [];
        const classes: ClassNode[] = [];
        const pages: PageNode[] = [];
        const groups: Group[] = [];
        const notes: Note[] = [];
        const pendingEdges: PendingEdge[] = [];

        while (!this.cursor.check('eof')) {
            const tok = this.cursor.peek();
            if (tok.kind === 'ident' && isArrowToken(this.cursor.peek(1))) {
                pendingEdges.push(this.parseEdge());
            } else if (tok.kind === 'ident' && tok.value === 'Layers') {
                layers.push(...this.parseLayers());
            } else if (tok.kind === 'ident' && CLASS_KEYWORDS.has(tok.value)) {
                classes.push(this.parseClass(CLASS_KEYWORDS.get(tok.value)));
            } else if (tok.kind === 'ident' && tok.value === 'Page') {
                pages.push(this.parsePage());
            } else if (tok.kind === 'ident' && tok.value === 'Group') {
                groups.push(this.parseGroup());
            } else if (tok.kind === 'ident' && tok.value === 'Note') {
                notes.push(this.parseNote());
            } else {
                throw new DslSyntaxError(
                    `Unexpected statement starting with '${tok.value}'`,
                    tok.line,
                    tok.col,
                );
            }
        }

        const knownNodeIds = new Set<string>([
            ...classes.map((c) => c.id),
            ...pages.map((p) => p.id),
        ]);
        const diagram: Diagram = {
            kind,
            title,
            classes,
            pages,
            edges: buildEdges(pendingEdges, knownNodeIds),
            groups,
            notes,
        };
        if (layers.length > 0) diagram.layers = layers;
        if (diagramNote !== undefined) diagram.note = diagramNote;
        return diagram;
    }
}

/** Parse a `.dg` DSL source string into a `Diagram` AST. */
export function parseDiagram(source: string): Diagram {
    return new Parser(source).parse();
}
