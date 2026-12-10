import { describe, expect, it } from 'vitest';
import { mergeLayout } from '../../src/core/layout/merge.js';
import {
    createEmptyLayout,
    parseLayoutJson,
    serializeLayoutJson,
} from '../../src/core/layout/schema.js';
import { estimateNodeSize } from '../../src/core/layout/sizing.js';
import type { ClassNode, Diagram, LayoutFile } from '../../src/core/model/types.js';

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

describe('layout schema', () => {
    it('creates an empty v1.0 layout with default Dark Slate view', () => {
        const empty = createEmptyLayout();
        expect(empty).toEqual({
            version: '1.0',
            darkMode: true,
            showGrid: true,
            currentView: 'default',
            views: {
                default: {
                    label: 'Výchozí',
                    detailLevel: 'all',
                    edgeMode: 'all',
                    viewport: { x: 0, y: 0, zoom: 1 },
                    nodes: {},
                    notes: {},
                    groups: {},
                    edges: {},
                    hiddenNodes: [],
                },
            },
        });
    });

    it('serializes deterministic sorted-key JSON with 2-space indent and trailing newline', () => {
        const layoutA: LayoutFile = {
            version: '1.0',
            darkMode: true,
            showGrid: false,
            currentView: 'default',
            views: {
                default: {
                    label: 'Výchozí',
                    detailLevel: 'all',
                    edgeMode: 'all',
                    viewport: { zoom: 1, y: 0, x: 0 },
                    nodes: {
                        ZNode: { y: 20, x: 10 },
                        ANode: { y: 40, x: 30 },
                    },
                    notes: {
                        legenda: { width: 250, y: 80, x: 500 },
                    },
                    groups: {
                        core: { collapsed: true },
                    },
                    edges: {
                        'ANode->ZNode': {
                            bendPoints: [
                                { y: 15, x: 100 },
                                { y: 25, x: 200 },
                            ],
                        },
                    },
                    hiddenNodes: ['ZNode', 'ANode'],
                },
            },
        };

        const layoutB: LayoutFile = {
            views: {
                default: {
                    hiddenNodes: ['ZNode', 'ANode'],
                    edges: {
                        'ANode->ZNode': {
                            bendPoints: [
                                { x: 100, y: 15 },
                                { x: 200, y: 25 },
                            ],
                        },
                    },
                    groups: {
                        core: { collapsed: true },
                    },
                    notes: {
                        legenda: { x: 500, y: 80, width: 250 },
                    },
                    nodes: {
                        ANode: { x: 30, y: 40 },
                        ZNode: { x: 10, y: 20 },
                    },
                    viewport: { x: 0, y: 0, zoom: 1 },
                    edgeMode: 'all',
                    detailLevel: 'all',
                    label: 'Výchozí',
                },
            },
            currentView: 'default',
            showGrid: false,
            darkMode: true,
            version: '1.0',
        };
        const jsonA = serializeLayoutJson(layoutA);
        const jsonB = serializeLayoutJson(layoutB);

        expect(jsonA).toBe(jsonB);
        expect(jsonA.endsWith('\n')).toBe(true);
        expect(jsonA).toContain('  "currentView": "default",');

        // Keys sorted alphabetically at every nesting level
        const currentViewIdx = jsonA.indexOf('"currentView"');
        const darkModeIdx = jsonA.indexOf('"darkMode"');
        const versionIdx = jsonA.indexOf('"version"');
        const viewsIdx = jsonA.indexOf('"views"');
        expect(currentViewIdx).toBeLessThan(darkModeIdx);
        expect(darkModeIdx).toBeLessThan(versionIdx);
        expect(versionIdx).toBeLessThan(viewsIdx);

        const nodesSection = jsonA.slice(jsonA.indexOf('"nodes":'));
        expect(nodesSection.indexOf('"ANode"')).toBeLessThan(nodesSection.indexOf('"ZNode"'));

        // Array ordering (bendPoints and hiddenNodes) is preserved, while point keys x/y are sorted
        const parsed = parseLayoutJson(jsonA);
        expect(parsed.views.default.edges['ANode->ZNode'].bendPoints).toEqual([
            { x: 100, y: 15 },
            { x: 200, y: 25 },
        ]);
        expect(parsed.views.default.hiddenNodes).toEqual(['ZNode', 'ANode']);
    });

    it('rejects malformed JSON, unsupported versions, and invalid coordinate shapes', () => {
        expect(() => parseLayoutJson('{not json')).toThrow();
        expect(() => parseLayoutJson('{"version":"2.0","views":{}}')).toThrow();
        expect(() => parseLayoutJson('{"version":"1.0","views":{}}')).toThrow();
        expect(() =>
            parseLayoutJson(
                JSON.stringify({
                    version: '1.0',
                    darkMode: true,
                    showGrid: true,
                    currentView: 'missing',
                    views: { default: {} },
                }),
            ),
        ).toThrow();
        expect(() =>
            parseLayoutJson(
                JSON.stringify({
                    version: '1.0',
                    darkMode: true,
                    showGrid: true,
                    currentView: 'default',
                    views: {
                        default: {
                            viewport: { x: 0, y: 0, zoom: 0 },
                        },
                    },
                }),
            ),
        ).toThrow();
        expect(() =>
            parseLayoutJson(
                JSON.stringify({
                    version: '1.0',
                    darkMode: true,
                    showGrid: true,
                    currentView: 'default',
                    views: {
                        default: {
                            nodes: { Bad: { x: 'nope', y: 10 } },
                        },
                    },
                }),
            ),
        ).toThrow();
    });
});

describe('mergeLayout', () => {
    it('computes initial layout when existing layout is null', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Init',
            classes: [makeClass('A', 'A'), makeClass('B', 'B')],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'A' },
                    to: { nodeId: 'B' },
                    style: 'solid',
                    direction: 'forward',
                },
            ],
            groups: [{ id: 'g1', title: 'Group 1', members: ['A', 'B'] }],
            notes: [{ id: 'n1', title: 'Legend', content: 'Text' }],
        };

        const result = await mergeLayout(diagram, null);
        expect(result.layout.version).toBe('1.0');
        expect(result.layout.currentView).toBe('default');
        expect(Object.keys(result.layout.views.default.nodes).sort()).toEqual(['A', 'B']);
        expect(result.layout.views.default.notes.n1).toBeDefined();
        expect(result.layout.views.default.groups.g1).toEqual({ collapsed: false });
        expect(result.layout.views.default.hiddenNodes).toEqual([]);
        expect(result.newNodesByView).toEqual({});
    });

    it('preserves existing nodes, notes, group collapse flags, and edge bendPoints untouched', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Preserve',
            classes: [makeClass('A', 'A'), makeClass('B', 'B')],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'A' },
                    to: { nodeId: 'B' },
                    style: 'solid',
                    direction: 'forward',
                },
            ],
            groups: [{ id: 'g1', title: 'Core', members: ['A', 'B'] }],
            notes: [{ id: 'legenda', title: 'Legenda', content: 'Popis' }],
        };

        const existing: LayoutFile = {
            version: '1.0',
            darkMode: false,
            showGrid: false,
            currentView: 'default',
            views: {
                default: {
                    label: 'Výchozí',
                    detailLevel: 'methods',
                    edgeMode: 'focus',
                    viewport: { x: 120, y: -40, zoom: 1.25 },
                    nodes: {
                        A: { x: 111, y: 222 },
                        B: { x: 555, y: 333 },
                    },
                    notes: {
                        legenda: { x: 900, y: 50, width: 310 },
                    },
                    groups: {
                        g1: { collapsed: true },
                    },
                    edges: {
                        'A->B': { bendPoints: [{ x: 380, y: 280 }] },
                    },
                    hiddenNodes: [],
                },
            },
        };

        const existingSnapshot = structuredClone(existing);
        const result = await mergeLayout(diagram, existing);

        expect(existing).toEqual(existingSnapshot);
        expect(result.layout.darkMode).toBe(false);
        expect(result.layout.showGrid).toBe(false);
        expect(result.layout.views.default.detailLevel).toBe('methods');
        expect(result.layout.views.default.edgeMode).toBe('focus');
        expect(result.layout.views.default.viewport).toEqual({ x: 120, y: -40, zoom: 1.25 });
        expect(result.layout.views.default.nodes.A).toEqual({ x: 111, y: 222 });
        expect(result.layout.views.default.nodes.B).toEqual({ x: 555, y: 333 });
        expect(result.layout.views.default.notes.legenda).toEqual({ x: 900, y: 50, width: 310 });
        expect(result.layout.views.default.groups.g1).toEqual({ collapsed: true });
        expect(result.layout.views.default.edges['A->B']).toEqual({
            bendPoints: [{ x: 380, y: 280 }],
        });
        expect(result.newNodesByView).toEqual({});
    });

    it('soft-ignores nodes, notes, groups, and edges removed from .dg without deleting their saved layout entries', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Temporary Removal',
            classes: [makeClass('A', 'A')],
            pages: [],
            edges: [],
            groups: [],
            notes: [],
        };

        const existing: LayoutFile = {
            version: '1.0',
            darkMode: true,
            showGrid: true,
            currentView: 'default',
            views: {
                default: {
                    label: 'Výchozí',
                    detailLevel: 'all',
                    edgeMode: 'all',
                    viewport: { x: 0, y: 0, zoom: 1 },
                    nodes: {
                        A: { x: 80, y: 120 },
                        TemporarilyRemoved: { x: 460, y: 140 },
                    },
                    notes: {
                        OldNote: { x: 820, y: 80, width: 250 },
                    },
                    groups: {
                        OldGroup: { collapsed: true },
                    },
                    edges: {
                        'A->TemporarilyRemoved': { bendPoints: [{ x: 340, y: 150 }] },
                    },
                    hiddenNodes: ['TemporarilyRemoved'],
                },
            },
        };

        const result = await mergeLayout(diagram, existing);
        const view = result.layout.views.default;

        expect(view.nodes.TemporarilyRemoved).toEqual({ x: 460, y: 140 });
        expect(view.notes.OldNote).toEqual({ x: 820, y: 80, width: 250 });
        expect(view.groups.OldGroup).toEqual({ collapsed: true });
        expect(view.edges['A->TemporarilyRemoved']).toEqual({
            bendPoints: [{ x: 340, y: 150 }],
        });
        expect(view.hiddenNodes).toEqual(['TemporarilyRemoved']);
    });

    it('Review Focus #5: keeps qualified existing node untouched, adds new node visibly to default, and hides it in custom view review', async () => {
        const frontClass = makeClass('App.Front.OrderPresenter', 'OrderPresenter', {
            file: 'src/Front/OrderPresenter.php',
            methods: [
                {
                    id: 'renderDefault',
                    visibility: '+',
                    name: 'renderDefault',
                    params: '',
                    returnType: 'void',
                },
            ],
        });
        const repoClass = makeClass('App.Model.OrderRepository', 'OrderRepository', {
            methods: [
                {
                    id: 'findById',
                    visibility: '+',
                    name: 'findById',
                    params: 'id: int',
                    returnType: 'Order',
                },
            ],
        });
        const adminClass = makeClass('App.Admin.OrderPresenter', 'OrderPresenter', {
            file: 'src/Admin/OrderPresenter.php',
            status: 'new',
            methods: [
                {
                    id: 'actionApprove',
                    visibility: '+',
                    name: 'actionApprove',
                    params: 'id: int',
                    returnType: 'void',
                    status: 'new',
                },
            ],
        });

        const diagram: Diagram = {
            kind: 'classes',
            title: 'Multi-View Collision Safety',
            classes: [frontClass, repoClass, adminClass],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'App.Front.OrderPresenter', memberId: 'renderDefault' },
                    to: { nodeId: 'App.Model.OrderRepository', memberId: 'findById' },
                    style: 'solid',
                    direction: 'forward',
                },
                {
                    from: { nodeId: 'App.Admin.OrderPresenter', memberId: 'actionApprove' },
                    to: { nodeId: 'App.Model.OrderRepository', memberId: 'findById' },
                    style: 'solid',
                    direction: 'forward',
                    status: 'new',
                },
            ],
            groups: [],
            notes: [],
        };

        const existing: LayoutFile = {
            version: '1.0',
            darkMode: true,
            showGrid: true,
            currentView: 'review',
            views: {
                default: {
                    label: 'Výchozí',
                    detailLevel: 'all',
                    edgeMode: 'all',
                    viewport: { x: 0, y: 0, zoom: 1 },
                    nodes: {
                        'App.Front.OrderPresenter': { x: 80, y: 120 },
                        'App.Model.OrderRepository': { x: 460, y: 120 },
                    },
                    notes: {},
                    groups: {},
                    edges: {
                        'App.Front.OrderPresenter.renderDefault->App.Model.OrderRepository.findById':
                            {
                                bendPoints: [{ x: 370, y: 165 }],
                            },
                    },
                    hiddenNodes: [],
                },
                review: {
                    label: 'Code Review',
                    detailLevel: 'methods',
                    edgeMode: 'focus',
                    viewport: { x: 10, y: 20, zoom: 0.9 },
                    nodes: {
                        'App.Front.OrderPresenter': { x: 100, y: 140 },
                        'App.Model.OrderRepository': { x: 480, y: 140 },
                    },
                    notes: {},
                    groups: {},
                    edges: {
                        'App.Front.OrderPresenter.renderDefault->App.Model.OrderRepository.findById':
                            {
                                bendPoints: [{ x: 390, y: 180 }],
                            },
                    },
                    hiddenNodes: ['App.Model.OrderRepository'],
                },
            },
        };

        const result = await mergeLayout(diagram, existing);
        const defaultView = result.layout.views.default;
        const reviewView = result.layout.views.review;

        // Existing coordinates and bendPoints untouched in both views
        expect(defaultView.nodes['App.Front.OrderPresenter']).toEqual({ x: 80, y: 120 });
        expect(
            defaultView.edges[
                'App.Front.OrderPresenter.renderDefault->App.Model.OrderRepository.findById'
            ],
        ).toEqual({ bendPoints: [{ x: 370, y: 165 }] });

        expect(reviewView.nodes['App.Front.OrderPresenter']).toEqual({ x: 100, y: 140 });
        expect(
            reviewView.edges[
                'App.Front.OrderPresenter.renderDefault->App.Model.OrderRepository.findById'
            ],
        ).toEqual({ bendPoints: [{ x: 390, y: 180 }] });

        // New class placed non-overlapping in default and NOT hidden
        const adminDefaultPos = defaultView.nodes['App.Admin.OrderPresenter'];
        expect(adminDefaultPos).toBeDefined();
        expect(Number.isFinite(adminDefaultPos.x)).toBe(true);
        expect(Number.isFinite(adminDefaultPos.y)).toBe(true);
        expect(defaultView.hiddenNodes).not.toContain('App.Admin.OrderPresenter');

        const repoDefaultSize = estimateNodeSize(repoClass, 'all');
        expect(adminDefaultPos.x).toBeGreaterThanOrEqual(
            defaultView.nodes['App.Model.OrderRepository'].x + repoDefaultSize.width + 80,
        );

        // New class placed in review.nodes, appended to review.hiddenNodes (keeping existing hiddenNodes), and reported in newNodesByView.review
        expect(reviewView.nodes['App.Admin.OrderPresenter']).toBeDefined();
        expect(reviewView.hiddenNodes).toEqual([
            'App.Model.OrderRepository',
            'App.Admin.OrderPresenter',
        ]);
        expect(result.newNodesByView).toEqual({
            review: ['App.Admin.OrderPresenter'],
        });
    });

    it('restores soft-ignored node coordinates without relocating and places newly added notes and groups cleanly', async () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Restore & New Note/Group',
            classes: [makeClass('A', 'A'), makeClass('RestoredNode', 'RestoredNode')],
            pages: [],
            edges: [],
            groups: [{ id: 'newGroup', title: 'New Group', members: ['A', 'RestoredNode'] }],
            notes: [{ id: 'newNote', title: 'Legenda', content: 'Nová poznámka' }],
        };

        const existing: LayoutFile = {
            version: '1.0',
            darkMode: true,
            showGrid: true,
            currentView: 'default',
            views: {
                default: {
                    label: 'Výchozí',
                    detailLevel: 'all',
                    edgeMode: 'all',
                    viewport: { x: 0, y: 0, zoom: 1 },
                    nodes: {
                        A: { x: 80, y: 120 },
                        RestoredNode: { x: 420, y: 240 },
                    },
                    notes: {},
                    groups: {},
                    edges: {},
                    hiddenNodes: [],
                },
            },
        };

        const result = await mergeLayout(diagram, existing);
        const view = result.layout.views.default;
        const restoredSize = estimateNodeSize(diagram.classes[1], 'all');

        expect(view.nodes.RestoredNode).toEqual({ x: 420, y: 240 });
        expect(view.groups.newGroup).toEqual({ collapsed: false });
        expect(view.notes.newNote.x).toBeGreaterThanOrEqual(420 + restoredSize.width + 80);
        expect(result.newNodesByView).toEqual({});
    });
});
