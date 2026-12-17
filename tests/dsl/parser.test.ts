import { describe, expect, it } from 'vitest';
import { DslSyntaxError, tokenize, parseDiagram } from '../../src/core/dsl/index.js';

describe('tokenize', () => {
    it('skips line comments and tracks line and column accurately', () => {
        const src = [
            '// leading comment',
            'Diagram classes "Název \\"1\\"\\nřádek"',
            'Class App.Foo {',
            '  // inner comment',
            '  + run(): void',
            '}',
        ].join('\n');

        const tokens = tokenize(src);
        expect(tokens.some((t) => t.value.includes('comment'))).toBe(false);
        expect(tokens[0]).toMatchObject({ value: 'Diagram', line: 2, col: 1 });
        expect(tokens[1]).toMatchObject({ value: 'classes', line: 2, col: 9 });
        expect(tokens[2]).toMatchObject({ value: 'Název "1"\nřádek', line: 2, col: 17 });
        expect(tokens[4]).toMatchObject({ value: 'App.Foo', line: 3, col: 7 });
        const plusTok = tokens.find((t) => t.value === '+');
        expect(plusTok).toMatchObject({ value: '+', line: 5, col: 3 });
    });

    it('tokenizes operators ..>, -->, -> without spaces and handles hex colors', () => {
        const tokens = tokenize('A..>B A-->B A->B [color: #3B4761]');
        const values = tokens.map((t) => t.value);
        expect(values).toEqual([
            'A',
            '..>',
            'B',
            'A',
            '-->',
            'B',
            'A',
            '->',
            'B',
            '[',
            'color',
            ':',
            '#3B4761',
            ']',
        ]);
    });

    it('unescapes single and double quoted strings', () => {
        const tokens = tokenize('"a\\\\b\\"c\\nd" \'x\\\'y\\\\z\'');
        expect(tokens[0].value).toBe('a\\b"c\nd');
        expect(tokens[1].value).toBe("x'y\\z");
    });
});

describe('parseDiagram', () => {
    it('parses class diagram with qualified IDs, props, methods, edges, groups, and notes', () => {
        const dg = `
      // Comment
      Diagram classes "Objednávky" {
        note: '''Víceřádkový popis.'''
      }
      Class App.Order.OrderFacade "OrderFacade" [kind: service, status: changed, file: "src/OrderFacade.php"] {
        props {
          - repo: OrderRepository
        }
        + createOrder(dto: OrderDto): Order [status: new, tag: NOVÁ, note: "Vytvoří"]
        - validate(items: Item[]): bool
        note: "Hlavní fasáda."
      }
      Interface OrderRepository [status: unchanged] {
        + save(order: Order): void
      }
      App.Order.OrderFacade.createOrder -> OrderRepository.save : "uloží" [status: new]
      App.Order.OrderFacade ..> OrderRepository : "DI" [id: di-link]
      Group obchod "Obchodní logika" [color: #3B4761] {
        App.Order.OrderFacade
        OrderRepository
      }
      Note legenda "Legenda" {
        '''
        **Stavy**
        - oranžová: mění se
        '''
      }
    `;
        const d = parseDiagram(dg);
        expect(d.kind).toBe('classes');
        expect(d.title).toBe('Objednávky');
        expect(d.note).toBe('Víceřádkový popis.');
        expect(d.classes).toHaveLength(2);
        expect(d.classes[0]).toMatchObject({
            id: 'App.Order.OrderFacade',
            title: 'OrderFacade',
            kind: 'service',
            status: 'changed',
            file: 'src/OrderFacade.php',
            note: 'Hlavní fasáda.',
        });
        expect(d.classes[0].props).toEqual([
            { visibility: '-', name: 'repo', type: 'OrderRepository' },
        ]);
        expect(d.classes[0].methods[0]).toMatchObject({
            id: 'createOrder',
            visibility: '+',
            name: 'createOrder',
            params: 'dto: OrderDto',
            returnType: 'Order',
            status: 'new',
            tag: 'NOVÁ',
            note: 'Vytvoří',
        });
        expect(d.classes[0].methods[1]).toMatchObject({
            id: 'validate',
            visibility: '-',
            name: 'validate',
            params: 'items: Item[]',
            returnType: 'bool',
        });
        expect(d.classes[1].kind).toBe('interface');
        expect(d.classes[1].title).toBe('OrderRepository');
        expect(d.edges[0]).toMatchObject({
            from: { nodeId: 'App.Order.OrderFacade', memberId: 'createOrder' },
            to: { nodeId: 'OrderRepository', memberId: 'save' },
            style: 'solid',
            direction: 'forward',
            label: 'uloží',
            status: 'new',
        });
        expect(d.edges[1]).toMatchObject({
            from: { nodeId: 'App.Order.OrderFacade' },
            to: { nodeId: 'OrderRepository' },
            style: 'dashed',
            direction: 'forward',
            id: 'di-link',
        });
        expect(d.groups[0]).toMatchObject({
            id: 'obchod',
            title: 'Obchodní logika',
            color: '#3B4761',
            members: ['App.Order.OrderFacade', 'OrderRepository'],
        });
        expect(d.notes[0]).toEqual({
            id: 'legenda',
            title: 'Legenda',
            content: '**Stavy**\n- oranžová: mění se',
        });
    });

    it('parses page diagram with src, inline html, image, and page->page edges', () => {
        const dg = `
      Diagram pages "Tok"
      Page p_list "Seznam" [route: "/orders", viewport: desktop] {
        src: "./mockups/list.html"
        note: "Přehled"
      }
      Page p_detail "Detail" [route: "/orders/:id", status: changed] {
        html: '''
          <style>h1 { color: red; }</style>
          <h1>Detail</h1>
        '''
      }
      Page p_img "Náhled" { image: "./img/a.png" }
      p_list -> p_detail : "klik"
    `;
        const d = parseDiagram(dg);
        expect(d.kind).toBe('pages');
        expect(d.pages[0]).toMatchObject({
            id: 'p_list',
            title: 'Seznam',
            route: '/orders',
            viewport: 'desktop',
            status: 'unchanged',
            note: 'Přehled',
        });
        expect(d.pages[0].source).toEqual({ type: 'src', path: './mockups/list.html' });
        expect(d.pages[1]).toMatchObject({
            id: 'p_detail',
            title: 'Detail',
            route: '/orders/:id',
            status: 'changed',
            viewport: 'desktop',
        });
        expect(d.pages[1].source).toEqual({
            type: 'html',
            content: '<style>h1 { color: red; }</style>\n<h1>Detail</h1>',
        });
        expect(d.pages[2].source).toEqual({ type: 'image', path: './img/a.png' });
        expect(d.edges[0]).toMatchObject({
            from: { nodeId: 'p_list' },
            to: { nodeId: 'p_detail' },
            label: 'klik',
            style: 'solid',
            direction: 'forward',
        });
    });

    it('sets default kind from Class, Interface, Trait, Enum and allows bodyless declarations', () => {
        const dg = `
      Diagram classes "Druhy"
      Class PlainClass
      Interface MyIface
      Trait MyTrait [status: reference] {}
      Enum StatusEnum [kind: backed-enum] {
        + label(): string
      }
    `;
        const d = parseDiagram(dg);
        expect(d.classes[0]).toMatchObject({
            id: 'PlainClass',
            title: 'PlainClass',
            status: 'unchanged',
        });
        expect(d.classes[0].kind).toBeUndefined();
        expect(d.classes[1]).toMatchObject({
            id: 'MyIface',
            kind: 'interface',
            status: 'unchanged',
        });
        expect(d.classes[2]).toMatchObject({ id: 'MyTrait', kind: 'trait', status: 'reference' });
        expect(d.classes[3]).toMatchObject({ id: 'StatusEnum', kind: 'backed-enum' });
        expect(d.classes[3].methods).toHaveLength(1);
    });

    it('dedents triple-quoted strings preserving internal blank lines, nested indentation, and CRLF', () => {
        const dg = [
            'Diagram classes "Notes"',
            'Note n1 {',
            "  '''",
            '    <div>',
            '      <span>ahoj</span>',
            '',
            "      <span>světe \\'''</span>",
            '    </div>',
            "  '''",
            '}',
        ].join('\r\n');

        const d = parseDiagram(dg);
        expect(d.notes[0]).toEqual({
            id: 'n1',
            content: "<div>\n  <span>ahoj</span>\n\n  <span>světe '''</span>\n</div>",
        });
        expect(d.notes[0].title).toBeUndefined();
    });

    it('parses props with all visibilities, untyped props, hex-like protected names, and complex types', () => {
        const dg = `
      Diagram classes "Props"
      Class Bag {
        props {
          + pub: Map<string, Item[]>
          - priv: ?Order
          # prot: Order|null
          ~ pkg: Order | null
          plainProp: string
          untyped
          #facade: string
        }
        #facade(x: int): void
      }
    `;
        const d = parseDiagram(dg);
        expect(d.classes[0].props).toEqual([
            { visibility: '+', name: 'pub', type: 'Map<string, Item[]>' },
            { visibility: '-', name: 'priv', type: '?Order' },
            { visibility: '#', name: 'prot', type: 'Order|null' },
            { visibility: '~', name: 'pkg', type: 'Order | null' },
            { visibility: '', name: 'plainProp', type: 'string' },
            { visibility: '', name: 'untyped', type: undefined },
            { visibility: '#', name: 'facade', type: 'string' },
        ]);
        expect(d.classes[0].methods[0]).toMatchObject({
            visibility: '#',
            name: 'facade',
            params: 'x: int',
            returnType: 'void',
        });
    });

    it('parses nested generics, arrays, tuples, nullable/union types, arrow types, overload ids, and soft keyword names', () => {
        const dg = `
      Diagram classes "ComplexTypes"
      Class Service [namespace: "App.Core"] {
        + transform(input: Map<string, Array<Item[]>>, cb: (item: Item) => Promise<void>): Map<string, Item[]> [status: new]
        + getItems(): Item[] [status: changed]
        + getTuple(): [string, number] [status: proposed]
        + maybeOrder(id: int): ?Order
        + unionOrder(id: int): Order|null
        find(q: string): Order
        + find(q: string, limit: int): Order[] [id: findWithLimit]
        + props(a: int): void
        + note(msg: string) [status: removed]
      }
    `;
        const d = parseDiagram(dg);
        const m = d.classes[0].methods;
        expect(d.classes[0].namespace).toBe('App.Core');
        expect(m).toHaveLength(9);
        expect(m[0]).toMatchObject({
            name: 'transform',
            params: 'input: Map<string, Array<Item[]>>, cb: (item: Item) => Promise<void>',
            returnType: 'Map<string, Item[]>',
            status: 'new',
        });
        expect(m[1]).toMatchObject({
            name: 'getItems',
            returnType: 'Item[]',
            status: 'changed',
        });
        expect(m[2]).toMatchObject({
            name: 'getTuple',
            returnType: '[string, number]',
            status: 'proposed',
        });
        expect(m[3]).toMatchObject({
            name: 'maybeOrder',
            returnType: '?Order',
        });
        expect(m[4]).toMatchObject({
            name: 'unionOrder',
            returnType: 'Order|null',
        });
        expect(m[5]).toMatchObject({
            id: 'find',
            visibility: '',
            name: 'find',
            params: 'q: string',
            returnType: 'Order',
        });
        expect(m[6]).toMatchObject({
            id: 'findWithLimit',
            name: 'find',
            params: 'q: string, limit: int',
            returnType: 'Order[]',
        });
        expect(m[7]).toMatchObject({
            name: 'props',
            params: 'a: int',
            returnType: 'void',
        });
        expect(m[8]).toMatchObject({
            name: 'note',
            params: 'msg: string',
            status: 'removed',
        });
        expect(m[8].returnType).toBeUndefined();
    });

    it('parses bidirectional edges and resolves endpoints by longest matching node ID prefix', () => {
        const dg = `
      Diagram classes "Edges"
      Class App.Order {
        + create(): void
      }
      Class App.Order.OrderFacade {
        + createOrder(): void
      }
      App.Order.OrderFacade.createOrder --> App.Order.create : "sync" [kind: call, color: #123456]
      App.Order --> App.Order.OrderFacade [style: dashed]
      App.Order.OrderFacade.createOrder -> Unknown.External.emit
      App.Order.OrderFacade -> DeclaredLater
      Class DeclaredLater
    `;
        const d = parseDiagram(dg);
        expect(d.edges[0]).toMatchObject({
            from: { nodeId: 'App.Order.OrderFacade', memberId: 'createOrder' },
            to: { nodeId: 'App.Order', memberId: 'create' },
            style: 'solid',
            direction: 'bidirectional',
            label: 'sync',
            kind: 'call',
            color: '#123456',
        });
        expect(d.edges[1]).toMatchObject({
            from: { nodeId: 'App.Order' },
            to: { nodeId: 'App.Order.OrderFacade' },
            style: 'dashed',
            direction: 'bidirectional',
        });
        expect(d.edges[2]).toMatchObject({
            from: { nodeId: 'App.Order.OrderFacade', memberId: 'createOrder' },
            to: { nodeId: 'Unknown.External', memberId: 'emit' },
        });
        expect(d.edges[3]).toMatchObject({
            from: { nodeId: 'App.Order.OrderFacade' },
            to: { nodeId: 'DeclaredLater' },
        });
    });

    it('throws DslSyntaxError with exact line and column on invalid syntax', () => {
        const bad = 'Diagram classes "Test"\nClass Foo {\n  + broken(\n}';
        expect(() => parseDiagram(bad)).toThrowError(DslSyntaxError);
        try {
            parseDiagram(bad);
        } catch (err) {
            expect((err as DslSyntaxError).line).toBe(3);
            expect((err as DslSyntaxError).col).toBeGreaterThan(0);
        }
    });

    it('throws DslSyntaxError with exact coordinates for diverse syntax and attribute errors', () => {
        const cases: Array<{ src: string; line: number; col: number }> = [
            { src: '', line: 1, col: 1 },
            { src: 'Diagram sequence "Bad"', line: 1, col: 9 },
            { src: 'Diagram classes\nClass A', line: 2, col: 1 },
            { src: 'Diagram classes "Ok"\nClass A {\n  + bad(\n}', line: 3, col: 8 },
            {
                src: 'Diagram classes "Ok"\nClass A {\n  + m(): void [status: bogus]\n}',
                line: 3,
                col: 24,
            },
            {
                src: 'Diagram classes "Ok"\nClass A {\n  + m(): void [unknown: 1]\n}',
                line: 3,
                col: 16,
            },
            {
                src: 'Diagram pages "Ok"\nPage p "P" [viewport: tv] { src: "./a.html" }',
                line: 2,
                col: 23,
            },
            {
                src: 'Diagram pages "Ok"\nPage p "P" {\n  src: "./a.html"\n  html: "<b>x</b>"\n}',
                line: 4,
                col: 3,
            },
            { src: 'Diagram classes "Ok"\nClass A {\n  note: "unterminated\n}', line: 3, col: 9 },
            { src: "Diagram classes \"Ok\"\nNote n {\n  '''\n  unclosed\n}", line: 3, col: 3 },
            { src: 'Diagram classes "Ok"\nA ->', line: 2, col: 5 },
            { src: 'Diagram classes "Ok"\nBogus Foo', line: 2, col: 1 },
            { src: 'Diagram classes "Ok"\ntoString Foo', line: 2, col: 1 },
            { src: 'Diagram classes "Ok"\nconstructor() {}', line: 2, col: 1 },
            { src: 'Diagram classes "Ok"\nClass A {\n  + noParens\n}', line: 4, col: 1 },
            {
                src: 'Diagram classes "Ok"\nClass A {\n  props {\n    - repo OrderRepository\n  }\n}',
                line: 4,
                col: 12,
            },
            { src: 'Diagram classes "Ok"\n@invalid', line: 2, col: 1 },
        ];

        for (const c of cases) {
            expect(() => parseDiagram(c.src)).toThrowError(DslSyntaxError);
            try {
                parseDiagram(c.src);
            } catch (err) {
                const syntaxErr = err as DslSyntaxError;
                expect(syntaxErr.line, `source:\n${c.src}`).toBe(c.line);
                expect(syntaxErr.col, `source:\n${c.src}`).toBe(c.col);
            }
        }
    });

    it('parses multiline params/generics, named object-tuple return types, and single-line triple quotes', () => {
        const dg = `
      Diagram classes 'Single Quotes'
      Class Multiline {
        props {
          - data: Map<
            string,
            Item[]
          >
        }
        + build(
          dto: OrderDto, // dto arg
          cb: (a: string) => void
        ): Map<
          string,
          Item[]
        > [status: new]
        + tuple(): [x: { a: string }] [status: changed]
        + tupleOnly(): [x: { a: string }]
        note: '''   '''
      }
    `;
        const d = parseDiagram(dg);
        expect(d.title).toBe('Single Quotes');
        expect(d.classes[0].props[0].type).toBe('Map<string, Item[]>');
        expect(d.classes[0].methods[0]).toMatchObject({
            name: 'build',
            params: 'dto: OrderDto, cb: (a: string) => void',
            returnType: 'Map<string, Item[]>',
            status: 'new',
        });
        expect(d.classes[0].methods[1]).toMatchObject({
            name: 'tuple',
            returnType: '[x: { a: string }]',
            status: 'changed',
        });
        expect(d.classes[0].methods[2]).toMatchObject({
            name: 'tupleOnly',
            returnType: '[x: { a: string }]',
        });
        expect(d.classes[0].note).toBe('   ');
    });

    it('parses Layers block and node layer attributes on classes and pages', () => {
        const dg = `
      Diagram classes "Layered"
      Layers {
        presenter "Presentery" [color: #3B82F6]
        facade "Fasády"
        repository "Repozitáře"
      }
      Class OrderPresenter [layer: presenter] {
        + actionDefault(): void
      }
      Class OrderFacade [layer: facade, status: changed] {
        + create(): void
      }
    `;
        const d = parseDiagram(dg);
        expect(d.layers).toEqual([
            { id: 'presenter', title: 'Presentery', color: '#3B82F6' },
            { id: 'facade', title: 'Fasády' },
            { id: 'repository', title: 'Repozitáře' },
        ]);
        expect(d.classes[0].layer).toBe('presenter');
        expect(d.classes[1].layer).toBe('facade');
    });

    it('parses static method modifier and preserves methods named static()', () => {
        const dg = `
      Diagram classes "Static"
      Class Factory {
        + static create(raw: string): Factory
        static fromDefault(): Factory
        + static(): void
        + static static(): void
      }
    `;
        const diagram = parseDiagram(dg);
        expect(diagram.classes[0].methods).toEqual([
            {
                id: 'create',
                visibility: '+',
                isStatic: true,
                name: 'create',
                params: 'raw: string',
                returnType: 'Factory',
            },
            {
                id: 'fromDefault',
                visibility: '',
                isStatic: true,
                name: 'fromDefault',
                params: '',
                returnType: 'Factory',
            },
            {
                id: 'static',
                visibility: '+',
                name: 'static',
                params: '',
                returnType: 'void',
            },
            {
                id: 'static',
                visibility: '+',
                isStatic: true,
                name: 'static',
                params: '',
                returnType: 'void',
            },
        ]);
    });
});
