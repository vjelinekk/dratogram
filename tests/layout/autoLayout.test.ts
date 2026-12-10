import { describe, expect, it } from 'vitest';
import { computeInitialLayout, placeNewNodes } from '../../src/core/layout/autoLayout.js';
import { estimateNodeSize } from '../../src/core/layout/sizing.js';
import type { ClassNode, Diagram, PageNode, Point } from '../../src/core/model/types.js';

interface Box {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

function boxesOverlap(a: Box, b: Box): boolean {
    return (
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
    );
}

function assertNoOverlaps(boxes: Box[]): void {
    for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
            expect(
                boxesOverlap(boxes[i], boxes[j]),
                `Expected ${boxes[i].id} and ${boxes[j].id} not to overlap`,
            ).toBe(false);
        }
    }
}

function makeClass(id: string, title: string, opts: Partial<ClassNode> = {}): ClassNode {
    return {
        id,
        title,
        status: 'unchanged',
        props: [],
        methods: [],
        ...opts,
    };
}

function makePage(
    id: string,
    title: string,
    viewport: PageNode['viewport'] = 'desktop',
    opts: Partial<PageNode> = {},
): PageNode {
    return {
        id,
        title,
        status: 'unchanged',
        viewport,
        source: { type: 'html', content: '<p>Mockup</p>' },
        ...opts,
    };
}

describe('estimateNodeSize', () => {
    it('scales ClassNode height by detailLevel and produces finite positive dimensions', () => {
        const cls = makeClass('OrderFacade', 'OrderFacade', {
            file: 'src/Order/OrderFacade.php',
            kind: 'service',
            props: [
                { visibility: '-', name: 'orderRepo', type: 'OrderRepository' },
                { visibility: '-', name: 'notifier', type: 'NotifierInterface' },
            ],
            methods: [
                {
                    id: 'createOrder',
                    visibility: '+',
                    name: 'createOrder',
                    params: 'dto: OrderDto',
                    returnType: 'Order',
                    status: 'new',
                    tag: 'NOVÁ',
                },
                {
                    id: 'cancelOrder',
                    visibility: '+',
                    name: 'cancelOrder',
                    params: 'id: int',
                    returnType: 'void',
                },
            ],
            note: 'Hlavní fasáda pro objednávky.',
        });

        const allSize = estimateNodeSize(cls, 'all');
        const methodsSize = estimateNodeSize(cls, 'methods');
        const classesSize = estimateNodeSize(cls, 'classes');

        for (const s of [allSize, methodsSize, classesSize]) {
            expect(Number.isFinite(s.width)).toBe(true);
            expect(Number.isFinite(s.height)).toBe(true);
            expect(s.width).toBeGreaterThan(0);
            expect(s.height).toBeGreaterThan(0);
        }
        expect(allSize.height).toBeGreaterThan(methodsSize.height);
        expect(methodsSize.height).toBeGreaterThan(classesSize.height);
    });

    it('estimates PageNode dimensions based on viewport preset and optional note', () => {
        const desktop = makePage('p1', 'Seznam', 'desktop');
        const tablet = makePage('p2', 'Tablet', 'tablet');
        const mobileWithNote = makePage('p3', 'Mobil', 'mobile', { note: 'Poznámka' });
        const mobileNoNote = makePage('p4', 'Mobil', 'mobile');

        const dSize = estimateNodeSize(desktop, 'all');
        const tSize = estimateNodeSize(tablet, 'all');
        const mNoteSize = estimateNodeSize(mobileWithNote, 'all');
        const mPlainSize = estimateNodeSize(mobileNoNote, 'all');

        expect(dSize.width).toBeGreaterThan(0);
        expect(tSize.height).toBeGreaterThan(dSize.height);
        expect(mNoteSize.height).toBeGreaterThan(mPlainSize.height);
    });
});

describe('computeInitialLayout', () => {
    it('lays out a classes diagram with groups, edges, and notes without overlaps', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Objednávky',
            classes: [
                makeClass('App.Order.OrderFacade', 'OrderFacade', {
                    file: 'src/Order/OrderFacade.php',
                    props: [{ visibility: '-', name: 'repo', type: 'OrderRepository' }],
                    methods: [
                        {
                            id: 'createOrder',
                            visibility: '+',
                            name: 'createOrder',
                            params: 'dto: OrderDto',
                            returnType: 'Order',
                        },
                    ],
                }),
                makeClass('App.Order.OrderRepository', 'OrderRepository', {
                    methods: [
                        {
                            id: 'save',
                            visibility: '+',
                            name: 'save',
                            params: 'order: Order',
                            returnType: 'void',
                        },
                    ],
                }),
                makeClass('App.Notification.Notifier', 'Notifier', {
                    methods: [
                        {
                            id: 'notify',
                            visibility: '+',
                            name: 'notify',
                            params: 'orderId: int',
                            returnType: 'void',
                        },
                    ],
                }),
            ],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'App.Order.OrderFacade', memberId: 'createOrder' },
                    to: { nodeId: 'App.Order.OrderRepository', memberId: 'save' },
                    style: 'solid',
                    direction: 'forward',
                },
                {
                    from: { nodeId: 'App.Order.OrderFacade' },
                    to: { nodeId: 'App.Notification.Notifier' },
                    style: 'dashed',
                    direction: 'forward',
                },
            ],
            groups: [
                {
                    id: 'order_mod',
                    title: 'Order Module',
                    members: ['App.Order.OrderFacade', 'App.Order.OrderRepository'],
                },
            ],
            notes: [
                { id: 'legenda', title: 'Legenda', content: '- zelená: nová' },
                { id: 'summary', content: 'Další poznámka pod legendou.' },
            ],
        };

        const result = await computeInitialLayout(diagram, 'all');

        expect(Object.keys(result.nodes).sort()).toEqual([
            'App.Notification.Notifier',
            'App.Order.OrderFacade',
            'App.Order.OrderRepository',
        ]);
        expect(Object.keys(result.notes).sort()).toEqual(['legenda', 'summary']);

        const boxes: Box[] = [];
        let maxNodeRight = -Infinity;
        for (const cls of diagram.classes) {
            const pos = result.nodes[cls.id];
            expect(pos).toBeDefined();
            expect(Number.isFinite(pos.x)).toBe(true);
            expect(Number.isFinite(pos.y)).toBe(true);
            const size = estimateNodeSize(cls, 'all');
            maxNodeRight = Math.max(maxNodeRight, pos.x + size.width);
            boxes.push({ id: cls.id, x: pos.x, y: pos.y, width: size.width, height: size.height });
        }

        for (const note of diagram.notes) {
            const pos = result.notes[note.id];
            expect(pos).toBeDefined();
            expect(Number.isFinite(pos.x)).toBe(true);
            expect(Number.isFinite(pos.y)).toBe(true);
            expect(pos.x).toBeGreaterThan(maxNodeRight);
            const width = pos.width ?? 250;
            boxes.push({ id: `note:${note.id}`, x: pos.x, y: pos.y, width, height: 100 });
        }

        assertNoOverlaps(boxes);

        // Group members' combined bounding box does not overlap ungrouped node
        const facadeBox = boxes.find((b) => b.id === 'App.Order.OrderFacade')!;
        const repoBox = boxes.find((b) => b.id === 'App.Order.OrderRepository')!;
        const notifierBox = boxes.find((b) => b.id === 'App.Notification.Notifier')!;
        const groupBox: Box = {
            id: 'group:order_mod',
            x: Math.min(facadeBox.x, repoBox.x) - 16,
            y: Math.min(facadeBox.y, repoBox.y) - 36,
            width:
                Math.max(facadeBox.x + facadeBox.width, repoBox.x + repoBox.width) -
                Math.min(facadeBox.x, repoBox.x) +
                32,
            height:
                Math.max(facadeBox.y + facadeBox.height, repoBox.y + repoBox.height) -
                Math.min(facadeBox.y, repoBox.y) +
                52,
        };
        expect(boxesOverlap(groupBox, notifierBox)).toBe(false);
    });

    it('ignores edges referencing nonexistent nodes without throwing', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Dangling edge',
            classes: [makeClass('A', 'A')],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'A' },
                    to: { nodeId: 'MissingNode' },
                    style: 'solid',
                    direction: 'forward',
                },
            ],
            groups: [],
            notes: [],
        };
        const result = await computeInitialLayout(diagram);
        expect(Number.isFinite(result.nodes.A.x)).toBe(true);
        expect(Number.isFinite(result.nodes.A.y)).toBe(true);
    });

    it('lays out a pages diagram across mixed viewports with zero overlapping bounding boxes', async () => {
        const diagram: Diagram = {
            kind: 'pages',
            title: 'Tok objednávek',
            classes: [],
            pages: [
                makePage('p_list', 'Seznam objednávek', 'desktop', { route: '/orders' }),
                makePage('p_detail', 'Detail objednávky', 'tablet', {
                    route: '/orders/:id',
                    note: 'Nová sekce',
                }),
                makePage('p_mobile', 'Mobilní potvrzení', 'mobile', { route: '/orders/:id/done' }),
            ],
            edges: [
                {
                    from: { nodeId: 'p_list' },
                    to: { nodeId: 'p_detail' },
                    style: 'solid',
                    direction: 'forward',
                    label: 'klik',
                },
                {
                    from: { nodeId: 'p_detail' },
                    to: { nodeId: 'p_mobile' },
                    style: 'solid',
                    direction: 'forward',
                },
            ],
            groups: [],
            notes: [{ id: 'n1', title: 'Poznámka', content: 'Hlavní tok' }],
        };

        const result = await computeInitialLayout(diagram);

        const boxes: Box[] = diagram.pages.map((page) => {
            const pos = result.nodes[page.id];
            expect(Number.isFinite(pos.x)).toBe(true);
            expect(Number.isFinite(pos.y)).toBe(true);
            const size = estimateNodeSize(page, 'all');
            return { id: page.id, x: pos.x, y: pos.y, width: size.width, height: size.height };
        });

        const notePos = result.notes.n1;
        expect(Number.isFinite(notePos.x)).toBe(true);
        expect(Number.isFinite(notePos.y)).toBe(true);
        boxes.push({
            id: 'note:n1',
            x: notePos.x,
            y: notePos.y,
            width: notePos.width ?? 250,
            height: 100,
        });

        assertNoOverlaps(boxes);
    });

    it('handles an empty diagram with only notes cleanly', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Prázdný',
            classes: [],
            pages: [],
            edges: [],
            groups: [],
            notes: [{ id: 'only_note', content: 'Poznámka bez uzlů' }],
        };

        const result = await computeInitialLayout(diagram);
        expect(result.nodes).toEqual({});
        expect(Number.isFinite(result.notes.only_note.x)).toBe(true);
        expect(Number.isFinite(result.notes.only_note.y)).toBe(true);
    });
});

describe('placeNewNodes', () => {
    it('places missing nodes to the right without colliding with existing positioned nodes or each other', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Incremental',
            classes: [
                makeClass('App.Front.OrderPresenter', 'OrderPresenter', {
                    file: 'src/Front/OrderPresenter.php',
                    methods: [
                        {
                            id: 'renderDetail',
                            visibility: '+',
                            name: 'renderDetail',
                            params: 'id: int',
                            returnType: 'void',
                        },
                    ],
                }),
                makeClass('App.Shared.OrderRepo', 'OrderRepo', {
                    methods: [
                        {
                            id: 'find',
                            visibility: '+',
                            name: 'find',
                            params: 'id: int',
                            returnType: 'Order',
                        },
                    ],
                }),
                makeClass('App.Admin.OrderPresenter', 'OrderPresenter', {
                    file: 'src/Admin/OrderPresenter.php',
                    status: 'new',
                    methods: [
                        {
                            id: 'actionEdit',
                            visibility: '+',
                            name: 'actionEdit',
                            params: 'id: int',
                            returnType: 'void',
                        },
                    ],
                }),
                makeClass('App.Admin.AuditLog', 'AuditLog', {
                    status: 'new',
                    methods: [
                        {
                            id: 'record',
                            visibility: '+',
                            name: 'record',
                            params: 'msg: string',
                            returnType: 'void',
                        },
                    ],
                }),
            ],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'App.Admin.OrderPresenter', memberId: 'actionEdit' },
                    to: { nodeId: 'App.Admin.AuditLog', memberId: 'record' },
                    style: 'solid',
                    direction: 'forward',
                },
            ],
            groups: [],
            notes: [],
        };

        const existingPositions: Record<string, Point> = {
            'App.Front.OrderPresenter': { x: 80, y: 120 },
            'App.Shared.OrderRepo': { x: 420, y: 160 },
        };

        const placed = await placeNewNodes(
            diagram,
            existingPositions,
            ['App.Admin.OrderPresenter', 'App.Admin.AuditLog'],
            'all',
        );

        expect(Object.keys(placed).sort()).toEqual([
            'App.Admin.AuditLog',
            'App.Admin.OrderPresenter',
        ]);

        const allPositions: Record<string, Point> = { ...existingPositions, ...placed };
        const boxes: Box[] = diagram.classes.map((cls) => {
            const pos = allPositions[cls.id];
            expect(Number.isFinite(pos.x)).toBe(true);
            expect(Number.isFinite(pos.y)).toBe(true);
            const size = estimateNodeSize(cls, 'all');
            return { id: cls.id, x: pos.x, y: pos.y, width: size.width, height: size.height };
        });

        assertNoOverlaps(boxes);

        const repoBox = boxes.find((b) => b.id === 'App.Shared.OrderRepo')!;
        expect(placed['App.Admin.OrderPresenter'].x).toBeGreaterThanOrEqual(
            repoBox.x + repoBox.width + 80,
        );
    });

    it('returns empty record when missingIds is empty', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Noop',
            classes: [makeClass('A', 'A')],
            pages: [],
            edges: [],
            groups: [],
            notes: [],
        };
        const placed = await placeNewNodes(diagram, { A: { x: 10, y: 20 } }, []);
        expect(placed).toEqual({});
    });

    it('keeps generous horizontal and vertical spacing for labeled class diagrams and honors measuredSizes', async () => {
        const facade = makeClass('OrderFacade', 'OrderFacade', {
            file: 'src/Order/OrderFacade.php',
            kind: 'service',
            props: [
                { visibility: '-', name: 'orderRepo', type: 'OrderRepository' },
                { visibility: '-', name: 'invoiceService', type: 'InvoiceService' },
            ],
            methods: [
                {
                    id: 'createOrder',
                    visibility: '+',
                    name: 'createOrder',
                    params: 'customerId: string, items: OrderItem[]',
                    returnType: 'OrderStatus',
                    tag: 'ZMĚNA',
                    note: 'Přidáno vystavení zálohové faktury.',
                },
                {
                    id: 'cancelOrder',
                    visibility: '+',
                    name: 'cancelOrder',
                    params: 'orderId: int',
                    returnType: 'void',
                    tag: 'NOVÁ',
                },
            ],
            note: 'Hlavní aplikační fasáda pro životní cyklus objednávky.',
        });
        const repo = makeClass('OrderRepository', 'OrderRepository', {
            file: 'src/Order/OrderRepository.php',
            methods: [
                {
                    id: 'save',
                    visibility: '+',
                    name: 'save',
                    params: 'order: object',
                    returnType: 'void',
                },
            ],
        });
        const status = makeClass('OrderStatus', 'OrderStatus', {
            file: 'src/Order/OrderStatus.php',
            props: [
                { visibility: '', name: 'Pending', type: "'pending'" },
                { visibility: '', name: 'Confirmed', type: "'confirmed'" },
            ],
            methods: [
                { id: 'label', visibility: '+', name: 'label', params: '', returnType: 'string' },
            ],
        });

        const diagram: Diagram = {
            kind: 'classes',
            title: 'Spacing check',
            classes: [facade, repo, status],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'OrderFacade', memberId: 'createOrder' },
                    to: { nodeId: 'OrderRepository', memberId: 'save' },
                    style: 'solid',
                    direction: 'forward',
                    label: 'uloží objednávku',
                },
                {
                    from: { nodeId: 'OrderFacade' },
                    to: { nodeId: 'OrderStatus' },
                    style: 'dashed',
                    direction: 'forward',
                    label: 'používá stav',
                },
            ],
            groups: [
                {
                    id: 'g',
                    title: 'Order modul',
                    members: ['OrderFacade', 'OrderRepository', 'OrderStatus'],
                },
            ],
            notes: [],
        };

        const measured = {
            OrderFacade: { width: 520, height: 295 },
            OrderRepository: { width: 320, height: 150 },
            OrderStatus: { width: 270, height: 215 },
        };

        const { nodes } = await computeInitialLayout(diagram, 'all', measured);
        const facadeBox = { id: 'OrderFacade', ...nodes.OrderFacade, ...measured.OrderFacade };
        const repoBox = {
            id: 'OrderRepository',
            ...nodes.OrderRepository,
            ...measured.OrderRepository,
        };
        const statusBox = { id: 'OrderStatus', ...nodes.OrderStatus, ...measured.OrderStatus };

        assertNoOverlaps([facadeBox, repoBox, statusBox]);
        // Generous horizontal gap for edge labels (>= 160px between layers)
        expect(
            Math.min(repoBox.x, statusBox.x) - (facadeBox.x + facadeBox.width),
        ).toBeGreaterThanOrEqual(160);
        // Generous vertical gap between stacked siblings in the same layer (>= 70px)
        const [topBox, bottomBox] =
            repoBox.y < statusBox.y ? [repoBox, statusBox] : [statusBox, repoBox];
        expect(bottomBox.y - (topBox.y + topBox.height)).toBeGreaterThanOrEqual(70);
    });

    it('arranges layered diagrams into ordered left-to-right columns and 2D group rows', async () => {
        const presenter = makeClass('OrderPresenter', 'OrderPresenter', { layer: 'presenter' });
        const facade = makeClass('OrderFacade', 'OrderFacade', { layer: 'facade' });
        const repo = makeClass('OrderRepository', 'OrderRepository', { layer: 'repository' });
        const billingFacade = makeClass('InvoiceFacade', 'InvoiceFacade', { layer: 'facade' });
        const billingRepo = makeClass('InvoiceRepository', 'InvoiceRepository', {
            layer: 'repository',
        });
        const helper = makeClass('LegacyHelper', 'LegacyHelper');

        const diagram: Diagram = {
            kind: 'classes',
            title: 'Layered 2D',
            layers: [
                { id: 'presenter', title: 'Presentery' },
                { id: 'facade', title: 'Fasády' },
                { id: 'repository', title: 'Repozitáře' },
            ],
            classes: [presenter, facade, repo, billingFacade, billingRepo, helper],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'OrderPresenter' },
                    to: { nodeId: 'OrderFacade' },
                    style: 'solid',
                    direction: 'forward',
                    label: 'volá fasádu',
                },
                {
                    from: { nodeId: 'OrderFacade' },
                    to: { nodeId: 'OrderRepository' },
                    style: 'solid',
                    direction: 'forward',
                    label: 'uloží',
                },
            ],
            groups: [
                {
                    id: 'orders',
                    title: 'Objednávky',
                    members: ['OrderPresenter', 'OrderFacade', 'OrderRepository'],
                },
                {
                    id: 'billing',
                    title: 'Fakturace',
                    members: ['InvoiceFacade', 'InvoiceRepository'],
                },
            ],
            notes: [],
        };

        const { nodes } = await computeInitialLayout(diagram, 'all');

        // Columns strictly ordered left-to-right: presenter < facade < repository < unlayered
        expect(nodes.OrderPresenter.x).toBeLessThan(nodes.OrderFacade.x);
        expect(nodes.OrderFacade.x).toBeLessThan(nodes.OrderRepository.x);
        expect(nodes.OrderRepository.x).toBeLessThan(nodes.LegacyHelper.x);

        // Same layer aligns on the same X column across different group rows
        expect(nodes.OrderFacade.x).toBe(nodes.InvoiceFacade.x);
        expect(nodes.OrderRepository.x).toBe(nodes.InvoiceRepository.x);

        // Group rows stay strictly separated vertically: orders row above billing row above ungrouped row
        expect(nodes.OrderFacade.y).toBeLessThan(nodes.InvoiceFacade.y);
        expect(nodes.InvoiceRepository.y).toBeLessThan(nodes.LegacyHelper.y);

        // Zero overlaps
        const boxes: Box[] = diagram.classes.map((cls) => ({
            id: cls.id,
            ...nodes[cls.id],
            ...estimateNodeSize(cls, 'all'),
        }));
        assertNoOverlaps(boxes);
    });
});
