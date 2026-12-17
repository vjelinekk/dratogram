import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDiagram, serializeDiagram } from '../../src/core/dsl/index.js';
import type { Diagram } from '../../src/core/model/index.js';

describe('serializeDiagram', () => {
    it('round-trips a full classes diagram identically', () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Order "Core" Flow',
            note: 'Top-level note\nwith two lines.',
            classes: [
                {
                    id: 'App.Order.OrderFacade',
                    title: 'OrderFacade',
                    kind: 'service',
                    status: 'changed',
                    color: '#B45309',
                    file: 'src/Order/OrderFacade.php',
                    namespace: 'App\\Order',
                    props: [
                        { visibility: '-', name: 'repo', type: 'OrderRepository' },
                        { visibility: '#', name: 'facade', type: 'string' },
                        { visibility: '~', name: 'cache', type: 'Map<string, Order[]>' },
                        { visibility: '', name: 'flag' },
                    ],
                    methods: [
                        {
                            id: 'createOrder',
                            visibility: '+',
                            name: 'createOrder',
                            params: 'dto: OrderDto, opts: [dryRun: bool]',
                            returnType: 'Order',
                            status: 'new',
                            tag: 'NOVÁ',
                            note: 'Creates a new order',
                        },
                        {
                            id: 'findWithLimit',
                            visibility: '+',
                            name: 'find',
                            params: 'query: string, limit: int',
                            returnType: 'Order[]',
                            status: 'unchanged',
                        },
                        {
                            id: 'internalCheck',
                            visibility: '-',
                            name: 'internalCheck',
                            params: '',
                            status: 'removed',
                        },
                    ],
                    note: 'Main entry point\nfor order lifecycle.',
                },
                {
                    id: 'OrderRepository',
                    title: 'OrderRepository',
                    kind: 'interface',
                    status: 'unchanged',
                    props: [],
                    methods: [
                        {
                            id: 'save',
                            visibility: '+',
                            name: 'save',
                            params: 'order: Order',
                            returnType: 'void',
                        },
                    ],
                },
                {
                    id: 'AuditTrait',
                    title: 'AuditTrait',
                    kind: 'trait',
                    status: 'reference',
                    props: [],
                    methods: [],
                },
                {
                    id: 'OrderState',
                    title: 'OrderState',
                    kind: 'enum',
                    status: 'proposed',
                    props: [],
                    methods: [
                        {
                            id: 'label',
                            visibility: '+',
                            name: 'label',
                            params: '',
                            returnType: 'string',
                        },
                    ],
                },
            ],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'App.Order.OrderFacade', memberId: 'createOrder' },
                    to: { nodeId: 'OrderRepository', memberId: 'save' },
                    style: 'solid',
                    direction: 'forward',
                    label: 'persists',
                    status: 'new',
                },
                {
                    id: 'di-link',
                    from: { nodeId: 'App.Order.OrderFacade' },
                    to: { nodeId: 'OrderRepository' },
                    style: 'dashed',
                    direction: 'forward',
                    kind: 'uses',
                    label: 'DI',
                    color: '#475569',
                },
                {
                    from: { nodeId: 'App.Order.OrderFacade' },
                    to: { nodeId: 'OrderState' },
                    style: 'solid',
                    direction: 'bidirectional',
                    label: 'sync',
                },
                {
                    from: { nodeId: 'App.Order.OrderFacade' },
                    to: { nodeId: 'AuditTrait' },
                    style: 'dashed',
                    direction: 'bidirectional',
                    kind: 'uses',
                },
            ],
            groups: [
                {
                    id: 'orders_group',
                    title: 'Order Module',
                    color: '#3B4761',
                    members: ['App.Order.OrderFacade', 'OrderRepository'],
                },
                {
                    id: 'empty_group',
                    title: 'Empty Group',
                    members: [],
                },
            ],
            notes: [
                {
                    id: 'legend',
                    title: 'Legend',
                    content: '**Statuses**\n- orange: changed\n- green: new',
                },
                {
                    id: 'sticky_plain',
                    content: 'Single-line sticky note',
                },
            ],
        };

        const text = serializeDiagram(diagram);
        expect(text).toContain("'''");
        expect(parseDiagram(text)).toEqual(diagram);
        expect(serializeDiagram(parseDiagram(text))).toBe(text);
    });

    it('round-trips a full pages diagram with src, multiline html, image, and edges', () => {
        const diagram: Diagram = {
            kind: 'pages',
            title: 'Checkout Flow',
            classes: [],
            pages: [
                {
                    id: 'p_list',
                    title: 'Order List',
                    route: '/orders',
                    status: 'unchanged',
                    viewport: 'desktop',
                    source: { type: 'src', path: './mockups/order-list.html' },
                    note: 'Existing overview.',
                },
                {
                    id: 'p_detail',
                    title: 'Order Detail',
                    route: '/orders/:id',
                    status: 'changed',
                    color: '#B45309',
                    viewport: 'tablet',
                    source: {
                        type: 'html',
                        content:
                            '<style>\n  .bar { display: flex; }\n</style>\n<div class="bar"><h1>Order #104</h1></div>',
                    },
                    note: 'Line 1\nLine 2',
                },
                {
                    id: 'p_mobile_img',
                    title: 'p_mobile_img',
                    status: 'proposed',
                    viewport: 'mobile',
                    source: { type: 'image', path: './screenshots/receipt.png' },
                },
            ],
            edges: [
                {
                    from: { nodeId: 'p_list' },
                    to: { nodeId: 'p_detail' },
                    style: 'solid',
                    direction: 'forward',
                    label: 'row click',
                    status: 'new',
                },
                {
                    id: 'receipt-nav',
                    from: { nodeId: 'p_detail' },
                    to: { nodeId: 'p_mobile_img' },
                    style: 'dashed',
                    direction: 'forward',
                    label: 'open receipt',
                },
            ],
            groups: [
                {
                    id: 'checkout',
                    title: 'Checkout',
                    members: ['p_list', 'p_detail'],
                },
            ],
            notes: [
                {
                    id: 'flow_note',
                    title: 'Flow',
                    content: 'Page transitions only.',
                },
            ],
        };

        const text = serializeDiagram(diagram);
        expect(text).toContain("html: '''");
        expect(parseDiagram(text)).toEqual(diagram);
        expect(serializeDiagram(parseDiagram(text))).toBe(text);
    });

    it('preserves tricky string edge cases and remains browser-safe', () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'EdgeCases',
            note: '',
            classes: [
                {
                    id: 'Weird',
                    title: 'Weird',
                    status: 'unchanged',
                    props: [],
                    methods: [],
                    note: "  indented line 1\n  indented line 2\n'''triple'''",
                },
            ],
            pages: [],
            edges: [],
            groups: [],
            notes: [
                { id: 'n_empty', content: '' },
                { id: 'n_trailing_nl', content: 'hello\n' },
                { id: 'n_ws_line', content: 'a\n   \nb' },
            ],
        };

        const text = serializeDiagram(diagram);
        expect(parseDiagram(text)).toEqual(diagram);

        const coreRoot = path.resolve(process.cwd(), 'src/core');
        const coreFiles: string[] = [];
        const collectTsFiles = (dir: string): void => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) collectTsFiles(full);
                else if (entry.isFile() && entry.name.endsWith('.ts')) coreFiles.push(full);
            }
        };
        collectTsFiles(coreRoot);
        expect(coreFiles.length).toBeGreaterThan(0);
        for (const fullPath of coreFiles) {
            const src = fs.readFileSync(fullPath, 'utf8');
            expect(src, path.relative(process.cwd(), fullPath)).not.toMatch(/['"]node:/);
        }
    });

    it('round-trips Layers block and class layer attributes', () => {
        const d = parseDiagram(`
      Diagram classes "Layered App"
      Layers {
        presenter "Presentery" [color: #3B82F6]
        facade "Fasády"
        repository "Repozitáře"
      }
      Class OrderPresenter [kind: presenter, layer: presenter] {
        + renderDefault(): void
      }
      Class OrderFacade [layer: facade, status: changed] {
        + createOrder(): void
      }
    `);
        const text = serializeDiagram(d);
        expect(text).toContain('Layers {');
        expect(text).toContain('layer: presenter');
        expect(parseDiagram(text)).toEqual(d);
    });

    it('round-trips static methods including omitted visibility and method named static()', () => {
        const dg = [
            'Diagram classes "Static Roundtrip"',
            '',
            'Class Factory {',
            '  + static create(raw: string): Factory',
            '  static defaultInstance(): Factory',
            '  + static(): void',
            '}',
            '',
        ].join('\n');
        const parsed = parseDiagram(dg);
        const serialized = serializeDiagram(parsed);
        expect(serialized).toBe(dg);
        expect(parseDiagram(serialized)).toEqual(parsed);
    });
});
