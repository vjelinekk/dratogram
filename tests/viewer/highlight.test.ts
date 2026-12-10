import { describe, expect, it } from 'vitest';
import type { Diagram, Edge } from '../../src/core/model/index.js';
import { computeCanvasHighlight, edgeMatchesTarget } from '../../viewer/src/state/highlight.js';
import { buildSearchEntries, filterSearchEntries } from '../../viewer/src/state/search.js';

function makeDiagram(): Diagram {
    return {
        kind: 'classes',
        title: 'Highlight & Search Test',
        classes: [
            {
                id: 'OrderFacade',
                title: 'OrderFacade',
                kind: 'service',
                status: 'changed',
                file: 'src/Order/OrderFacade.php',
                props: [],
                methods: [
                    { id: 'create', visibility: '+', name: 'createOrder', params: 'dto: Dto' },
                    { id: 'cancel', visibility: '+', name: 'cancelOrder', params: 'id: int' },
                ],
            },
            {
                id: 'OrderRepo',
                title: 'OrderRepo',
                kind: 'repository',
                status: 'unchanged',
                file: 'src/Order/OrderRepo.php',
                props: [],
                methods: [{ id: 'save', visibility: '+', name: 'save', params: '' }],
            },
            {
                id: 'AuditLog',
                title: 'AuditLog',
                status: 'new',
                props: [],
                methods: [],
            },
        ],
        pages: [
            {
                id: 'checkout_page',
                title: 'Checkout Page',
                route: '/checkout',
                status: 'proposed',
                viewport: 'desktop',
                source: { type: 'html', content: '<main>Checkout</main>' },
            },
        ],
        edges: [
            {
                from: { nodeId: 'OrderFacade', memberId: 'create' },
                to: { nodeId: 'OrderRepo', memberId: 'save' },
                style: 'solid',
                direction: 'forward',
            },
            {
                from: { nodeId: 'OrderFacade', memberId: 'cancel' },
                to: { nodeId: 'AuditLog' },
                style: 'dashed',
                direction: 'forward',
            },
        ],
        groups: [{ id: 'core', title: 'Core', members: ['OrderFacade', 'OrderRepo'] }],
        notes: [{ id: 'legenda', title: 'Legenda', content: 'Přehled barev a stavů tříd' }],
    };
}

describe('computeCanvasHighlight & edgeMatchesTarget', () => {
    const diagram = makeDiagram();
    const groupMembersById = new Map<string, Set<string>>([
        ['core', new Set(['OrderFacade', 'OrderRepo'])],
    ]);

    it('returns empty highlight sets when nothing is hovered or selected', () => {
        const res = computeCanvasHighlight({
            edges: diagram.edges,
            hiddenNodes: new Set(),
            collapsedGroupByNode: new Map(),
            groupMembersById,
            hoveredEdgeKey: null,
            hoveredNode: null,
            hoveredGroupId: null,
            selectedEdgeKey: null,
            selectedNodeId: null,
            selectedMember: null,
            selectedGroupId: null,
        });

        expect(res.activeTarget).toBeNull();
        expect(res.hasAnyHighlight).toBe(false);
        expect(res.highlightedNodeIds.size).toBe(0);
        expect(res.highlightedEdgeKeys.size).toBe(0);
        expect(res.highlightedGroupIds.size).toBe(0);
    });

    it('highlights member-specific edges and gives hover priority over selection', () => {
        const res = computeCanvasHighlight({
            edges: diagram.edges,
            hiddenNodes: new Set(),
            collapsedGroupByNode: new Map(),
            groupMembersById,
            hoveredEdgeKey: null,
            hoveredNode: { nodeId: 'OrderFacade', memberId: 'create' },
            hoveredGroupId: null,
            selectedEdgeKey: null,
            selectedNodeId: 'AuditLog',
            selectedMember: null,
            selectedGroupId: null,
        });

        expect(res.hasAnyHighlight).toBe(true);
        expect(res.activeTarget).toEqual({ nodeId: 'OrderFacade', memberId: 'create' });
        expect([...res.highlightedNodeIds].sort()).toEqual(['OrderFacade', 'OrderRepo']);
        expect([...res.highlightedEdgeKeys]).toEqual(['OrderFacade.create->OrderRepo.save']);
        expect(res.highlightedNodeIds.has('AuditLog')).toBe(false);
    });

    it('skips hidden endpoints and resolves collapsed group highlights cleanly', () => {
        const collapsed = new Map<string, string>([
            ['OrderFacade', 'core'],
            ['OrderRepo', 'core'],
        ]);

        const res = computeCanvasHighlight({
            edges: diagram.edges,
            hiddenNodes: new Set(),
            collapsedGroupByNode: collapsed,
            groupMembersById,
            hoveredEdgeKey: null,
            hoveredNode: null,
            hoveredGroupId: 'core',
            selectedEdgeKey: null,
            selectedNodeId: null,
            selectedMember: null,
            selectedGroupId: null,
        });

        expect([...res.highlightedGroupIds]).toEqual(['core']);
        expect([...res.highlightedEdgeKeys]).toEqual(['OrderFacade.cancel->AuditLog']);
        expect(res.highlightedNodeIds.has('AuditLog')).toBe(true);

        const internalEdge: Edge = diagram.edges[0];
        expect(
            edgeMatchesTarget(
                internalEdge,
                'OrderFacade.create->OrderRepo.save',
                { groupId: 'core' },
                collapsed,
                groupMembersById,
            ),
        ).toBe(false);
    });
});

describe('buildSearchEntries & filterSearchEntries', () => {
    it('builds entries for classes, pages, and notes and filters diacritic-insensitively', () => {
        const diagram = makeDiagram();
        const entries = buildSearchEntries(diagram, ['AuditLog'], true);

        expect(entries).toHaveLength(5);
        expect(entries.find((e) => e.id === 'AuditLog')?.hidden).toBe(true);
        expect(entries.find((e) => e.id === 'checkout_page')?.kind).toBe('page');
        expect(entries.find((e) => e.id === 'legenda')?.kind).toBe('note');

        expect(filterSearchEntries(entries, '')).toHaveLength(5);
        expect(filterSearchEntries(entries, 'createorder').map((e) => e.id)).toEqual([
            'OrderFacade',
        ]);
        expect(filterSearchEntries(entries, 'prehled stavu').map((e) => e.id)).toEqual(['legenda']);
        expect(filterSearchEntries(entries, '/checkout').map((e) => e.id)).toEqual([
            'checkout_page',
        ]);
    });
});
