import { describe, expect, it } from 'vitest';
import type { LayoutFile } from '../../src/core/model/index.js';
import {
    createView,
    deleteView,
    duplicateView,
    renameView,
    setNodesVisibility,
    toggleNodeVisibility,
    unhideNewNodes,
} from '../../viewer/src/state/viewsState.js';

function makeSampleLayout(): LayoutFile {
    return {
        version: '1.0',
        darkMode: true,
        showGrid: true,
        currentView: 'default',
        views: {
            default: {
                label: 'Výchozí',
                detailLevel: 'all',
                edgeMode: 'all',
                viewport: { x: 10, y: 20, zoom: 1.1 },
                nodes: {
                    OrderFacade: { x: 100, y: 120 },
                    OrderRepository: { x: 460, y: 140 },
                    AuditLog: { x: 780, y: 160 },
                },
                notes: {
                    legenda: { x: 860, y: 80, width: 250 },
                },
                groups: {
                    obchod: { collapsed: false },
                },
                edges: {
                    'OrderFacade->OrderRepository': {
                        bendPoints: [{ x: 340, y: 130 }],
                    },
                },
                hiddenNodes: ['AuditLog'],
            },
            review: {
                label: 'Code Review',
                detailLevel: 'methods',
                edgeMode: 'focus',
                viewport: { x: 0, y: 0, zoom: 0.9 },
                nodes: {
                    OrderFacade: { x: 80, y: 100 },
                    OrderRepository: { x: 420, y: 100 },
                    NewNotifier: { x: 740, y: 100 },
                },
                notes: {},
                groups: {},
                edges: {},
                hiddenNodes: ['OrderRepository', 'NewNotifier'],
            },
        },
    };
}

describe('viewsState reducers', () => {
    it('deleteView rejects deleting the default view and keeps default intact', () => {
        const layout = makeSampleLayout();

        expect(() => deleteView(layout, 'default')).toThrow(/default/i);
        expect(layout.views.default).toBeDefined();
    });

    it('deleteView deletes a custom view and switches currentView to default when active', () => {
        const layout = makeSampleLayout();
        layout.currentView = 'review';

        const next = deleteView(layout, 'review');

        expect(next.views.review).toBeUndefined();
        expect(next.views.default).toBeDefined();
        expect(next.currentView).toBe('default');
    });

    it('createView adds a new view with unique ID, switches currentView, and preserves existing positions', () => {
        const layout = makeSampleLayout();

        const next = createView(layout, 'Přehled plateb');
        const createdId = next.currentView;

        expect(createdId).toBe('prehled-plateb');
        expect(next.views[createdId].label).toBe('Přehled plateb');
        expect(next.views[createdId].nodes).toEqual(layout.views.default.nodes);
        expect(next.views[createdId].hiddenNodes).toEqual([]);
        expect(next.views.default).toEqual(layout.views.default);

        const next2 = createView(next, 'Přehled plateb');
        expect(next2.currentView).toBe('prehled-plateb-2');
    });

    it('duplicateView deep-clones node positions, bendPoints, and hiddenNodes into a new view ID', () => {
        const layout = makeSampleLayout();
        const snapshot = structuredClone(layout);

        const next = duplicateView(layout, 'default', 'Architektura kopie');
        const dupId = next.currentView;

        expect(dupId).toBe('architektura-kopie');
        expect(dupId).not.toBe('default');
        expect(next.views[dupId]).toEqual({
            ...layout.views.default,
            label: 'Architektura kopie',
        });

        // Mutate cloned structures to prove there is no shared object reference
        next.views[dupId].nodes.OrderFacade.x = 9999;
        next.views[dupId].edges['OrderFacade->OrderRepository'].bendPoints[0].y = 9999;
        next.views[dupId].hiddenNodes.push('OrderFacade');

        expect(layout).toEqual(snapshot);
        expect(next.views.default.nodes.OrderFacade.x).toBe(100);
        expect(next.views.default.edges['OrderFacade->OrderRepository'].bendPoints[0].y).toBe(130);
        expect(next.views.default.hiddenNodes).toEqual(['AuditLog']);
    });

    it('renameView updates label without changing view key', () => {
        const layout = makeSampleLayout();
        const next = renameView(layout, 'review', 'Security Review');

        expect(next.views.review.label).toBe('Security Review');
        expect(layout.views.review.label).toBe('Code Review');
    });

    it('toggleNodeVisibility adds and removes a node ID in views[currentView].hiddenNodes', () => {
        const layout = makeSampleLayout();

        const hidden = toggleNodeVisibility(layout, 'OrderFacade');
        expect(hidden.views.default.hiddenNodes).toEqual(['AuditLog', 'OrderFacade']);
        expect(layout.views.default.hiddenNodes).toEqual(['AuditLog']);

        const shown = toggleNodeVisibility(hidden, 'OrderFacade');
        expect(shown.views.default.hiddenNodes).toEqual(['AuditLog']);
    });

    it('unhideNewNodes removes tracked +N new node IDs from the active view hiddenNodes while keeping manually hidden nodes', () => {
        const layout = makeSampleLayout();
        layout.currentView = 'review';

        const next = unhideNewNodes(layout, ['NewNotifier']);

        expect(next.views.review.hiddenNodes).toEqual(['OrderRepository']);
        expect(layout.views.review.hiddenNodes).toEqual(['OrderRepository', 'NewNotifier']);
    });

    it('validates view labels and supports batch group visibility toggles', () => {
        const layout = makeSampleLayout();

        expect(() => createView(layout, '   ')).toThrow();
        expect(() => renameView(layout, 'review', '  ')).toThrow();
        expect(() => duplicateView(layout, 'missing')).toThrow();

        const batchHidden = setNodesVisibility(layout, ['OrderFacade', 'OrderRepository'], false);
        expect(batchHidden.views.default.hiddenNodes).toEqual([
            'AuditLog',
            'OrderFacade',
            'OrderRepository',
        ]);

        const batchShown = setNodesVisibility(
            batchHidden,
            ['OrderFacade', 'OrderRepository'],
            true,
        );
        expect(batchShown.views.default.hiddenNodes).toEqual(['AuditLog']);
    });
});
