import { describe, expect, it } from 'vitest';
import { computeDiffGraph, edgeComparisonKey } from '../../src/node/analyzers/index.js';
import type {
    AnalyzedClass,
    AnalyzedEdge,
    AnalyzedGraph,
    AnalyzedMethod,
} from '../../src/node/analyzers/index.js';

function makeMethod(overrides: Partial<AnalyzedMethod> & { id: string }): AnalyzedMethod {
    return {
        visibility: '+',
        name: overrides.id,
        params: '',
        returnType: 'void',
        bodySignature: `{ /* ${overrides.id} */ }`,
        ...overrides,
    };
}

function makeClass(
    overrides: Partial<AnalyzedClass> & { id: string; file: string },
): AnalyzedClass {
    const shortName = overrides.id.split('.').pop() ?? overrides.id;
    return {
        title: shortName,
        kind: 'class',
        namespace: 'App',
        props: [],
        methods: [],
        ...overrides,
    };
}

describe('computeDiffGraph (pure graph diffing & BFS context)', () => {
    it('returns an empty graph when changedRelPaths is empty or no semantic changes exist', () => {
        const cls = makeClass({
            id: 'App.OrderService',
            file: 'src/OrderService.ts',
            methods: [makeMethod({ id: 'place' })],
        });
        const graph: AnalyzedGraph = { classes: [cls], edges: [] };

        expect(
            computeDiffGraph({
                baseGraph: graph,
                headGraph: graph,
                changedRelPaths: new Set(),
                contextDepth: 1,
            }),
        ).toEqual({ classes: [], edges: [] });

        expect(
            computeDiffGraph({
                baseGraph: graph,
                headGraph: graph,
                changedRelPaths: new Set(['src/OrderService.ts']),
                contextDepth: 1,
            }),
        ).toEqual({ classes: [], edges: [] });
    });

    it('detects new, changed, and removed classes and methods without touching inputs', () => {
        const baseGraph: AnalyzedGraph = {
            classes: [
                makeClass({
                    id: 'App.OrderService',
                    file: 'src/OrderService.ts',
                    methods: [
                        makeMethod({
                            id: 'create',
                            params: 'id: string',
                            bodySignature: '{ save(id); }',
                        }),
                        makeMethod({
                            id: 'archive',
                            params: 'id: string',
                            bodySignature: '{ mark(id); }',
                        }),
                        makeMethod({ id: 'legacy', bodySignature: '{ old(); }' }),
                    ],
                }),
                makeClass({
                    id: 'App.OldHelper',
                    file: 'src/OldHelper.ts',
                    methods: [makeMethod({ id: 'cleanup' })],
                }),
            ],
            edges: [],
        };

        const headGraph: AnalyzedGraph = {
            classes: [
                makeClass({
                    id: 'App.OrderService',
                    file: 'src/OrderService.ts',
                    methods: [
                        makeMethod({
                            id: 'create',
                            params: 'id: string',
                            bodySignature: '{ validate(id); save(id); }',
                        }),
                        makeMethod({
                            id: 'archive',
                            params: 'id: string',
                            bodySignature: '{ mark(id); }',
                        }),
                        makeMethod({ id: 'cancel', params: 'id: string' }),
                    ],
                }),
                makeClass({
                    id: 'App.InvoiceService',
                    file: 'src/InvoiceService.ts',
                    methods: [makeMethod({ id: 'issue' })],
                }),
            ],
            edges: [],
        };

        const result = computeDiffGraph({
            baseGraph,
            headGraph,
            changedRelPaths: new Set([
                'src/OrderService.ts',
                'src/OldHelper.ts',
                'src/InvoiceService.ts',
            ]),
            contextDepth: 0,
        });

        const byId = new Map(result.classes.map((c) => [c.id, c]));
        expect([...byId.keys()].sort()).toEqual([
            'App.InvoiceService',
            'App.OldHelper',
            'App.OrderService',
        ]);

        const orderSvc = byId.get('App.OrderService')!;
        expect(orderSvc.status).toBe('changed');
        expect(orderSvc.methods.find((m) => m.id === 'create')).toMatchObject({
            status: 'changed',
            tag: 'ZMĚNA',
        });
        expect(orderSvc.methods.find((m) => m.id === 'cancel')).toMatchObject({
            status: 'new',
            tag: 'NOVÁ',
        });
        expect(orderSvc.methods.find((m) => m.id === 'legacy')).toMatchObject({
            status: 'removed',
            tag: 'ODEBRÁNA',
        });
        expect(orderSvc.methods.find((m) => m.id === 'archive')?.status).toBeUndefined();

        const invoiceSvc = byId.get('App.InvoiceService')!;
        expect(invoiceSvc.status).toBe('new');
        expect(invoiceSvc.methods[0]).toMatchObject({ status: 'new', tag: 'NOVÁ' });

        const oldHelper = byId.get('App.OldHelper')!;
        expect(oldHelper.status).toBe('removed');
        expect(oldHelper.methods[0]).toMatchObject({ status: 'removed', tag: 'ODEBRÁNA' });

        // Input objects remain unmutated
        expect(baseGraph.classes[0].status).toBeUndefined();
        expect(headGraph.classes[1].status).toBeUndefined();
    });

    it('marks classes as changed on relationship-only changes (implements/extends/uses/di)', () => {
        const modelBase = makeClass({
            id: 'App.OrderModel',
            file: 'src/OrderModel.ts',
            methods: [
                makeMethod({ id: 'getId', returnType: 'number', bodySignature: '{ return 1; }' }),
            ],
        });
        const baseEntity = makeClass({ id: 'App.BaseEntity', file: 'src/BaseEntity.ts' });
        const auditable = makeClass({
            id: 'App.Auditable',
            file: 'src/Auditable.ts',
            kind: 'interface',
        });

        const baseGraph: AnalyzedGraph = {
            classes: [modelBase, baseEntity, auditable],
            edges: [],
        };

        const newEdges: AnalyzedEdge[] = [
            {
                from: { nodeId: 'App.OrderModel' },
                to: { nodeId: 'App.BaseEntity' },
                style: 'dashed',
                direction: 'forward',
                kind: 'extends',
                label: 'extends',
            },
            {
                from: { nodeId: 'App.OrderModel' },
                to: { nodeId: 'App.Auditable' },
                style: 'dashed',
                direction: 'forward',
                kind: 'implements',
                label: 'implements',
            },
        ];

        const headGraph: AnalyzedGraph = {
            classes: [
                makeClass({
                    ...modelBase,
                    methods: [
                        makeMethod({
                            id: 'getId',
                            returnType: 'number',
                            bodySignature: '{ return 1; }',
                        }),
                    ],
                }),
                baseEntity,
                auditable,
            ],
            edges: newEdges,
        };

        const result = computeDiffGraph({
            baseGraph,
            headGraph,
            changedRelPaths: new Set(['src/OrderModel.ts']),
            contextDepth: 1,
        });

        const model = result.classes.find((c) => c.id === 'App.OrderModel');
        expect(model?.status).toBe('changed');
        expect(model?.methods[0]?.status).toBeUndefined();
        expect(result.classes.map((c) => c.id).sort()).toEqual([
            'App.Auditable',
            'App.BaseEntity',
            'App.OrderModel',
        ]);
        expect(result.edges).toHaveLength(2);
        expect(result.edges.every((e) => e.status === 'new')).toBe(true);
        expect(edgeComparisonKey(newEdges[0])).toBe(
            'App.OrderModel.|App.BaseEntity.|dashed|forward|extends|extends',
        );
    });

    it('expands undirected BFS context according to contextDepth (0 vs 1 vs 2) and tags new edges', () => {
        const caller = makeClass({
            id: 'App.Caller',
            file: 'src/Caller.ts',
            methods: [makeMethod({ id: 'trigger' })],
        });
        const serviceBase = makeClass({
            id: 'App.Service',
            file: 'src/Service.ts',
            methods: [makeMethod({ id: 'run', bodySignature: '{ v1(); }' })],
        });
        const serviceHead = makeClass({
            id: 'App.Service',
            file: 'src/Service.ts',
            methods: [
                makeMethod({ id: 'run', bodySignature: '{ v2(); }' }),
                makeMethod({ id: 'audit' }),
            ],
        });
        const repo = makeClass({
            id: 'App.Repo',
            file: 'src/Repo.ts',
            methods: [makeMethod({ id: 'save' })],
        });
        const twoHop = makeClass({
            id: 'App.TwoHopLogger',
            file: 'src/TwoHopLogger.ts',
            methods: [makeMethod({ id: 'write' })],
        });
        const isolated = makeClass({
            id: 'App.Isolated',
            file: 'src/Isolated.ts',
        });

        const existingCallEdge: AnalyzedEdge = {
            from: { nodeId: 'App.Caller', memberId: 'trigger' },
            to: { nodeId: 'App.Service', memberId: 'run' },
            style: 'solid',
            direction: 'forward',
            kind: 'call',
        };
        const newRepoCallEdge: AnalyzedEdge = {
            from: { nodeId: 'App.Service', memberId: 'audit' },
            to: { nodeId: 'App.Repo', memberId: 'save' },
            style: 'solid',
            direction: 'forward',
            kind: 'call',
        };
        const twoHopEdge: AnalyzedEdge = {
            from: { nodeId: 'App.Repo', memberId: 'save' },
            to: { nodeId: 'App.TwoHopLogger', memberId: 'write' },
            style: 'solid',
            direction: 'forward',
            kind: 'call',
        };

        const baseGraph: AnalyzedGraph = {
            classes: [caller, serviceBase, repo, twoHop, isolated],
            edges: [existingCallEdge, twoHopEdge],
        };
        const headGraph: AnalyzedGraph = {
            classes: [caller, serviceHead, repo, twoHop, isolated],
            edges: [existingCallEdge, newRepoCallEdge, twoHopEdge],
        };

        const depth0 = computeDiffGraph({
            baseGraph,
            headGraph,
            changedRelPaths: new Set(['src/Service.ts']),
            contextDepth: 0,
        });
        expect(depth0.classes.map((c) => c.id)).toEqual(['App.Service']);
        expect(depth0.edges).toEqual([]);

        const depth1 = computeDiffGraph({
            baseGraph,
            headGraph,
            changedRelPaths: new Set(['src/Service.ts']),
            contextDepth: 1,
        });
        expect(depth1.classes.map((c) => c.id).sort()).toEqual([
            'App.Caller',
            'App.Repo',
            'App.Service',
        ]);
        expect(depth1.classes.find((c) => c.id === 'App.Caller')?.status).toBe('unchanged');
        expect(depth1.classes.find((c) => c.id === 'App.Repo')?.status).toBe('unchanged');
        expect(depth1.classes.some((c) => c.id === 'App.TwoHopLogger')).toBe(false);
        expect(depth1.classes.some((c) => c.id === 'App.Isolated')).toBe(false);

        const callerEdge = depth1.edges.find((e) => e.from.nodeId === 'App.Caller');
        const repoEdge = depth1.edges.find((e) => e.to.nodeId === 'App.Repo');
        expect(callerEdge?.status).toBeUndefined();
        expect(repoEdge?.status).toBe('new');

        const depth2 = computeDiffGraph({
            baseGraph,
            headGraph,
            changedRelPaths: new Set(['src/Service.ts']),
            contextDepth: 2,
        });
        expect(depth2.classes.map((c) => c.id).sort()).toEqual([
            'App.Caller',
            'App.Repo',
            'App.Service',
            'App.TwoHopLogger',
        ]);
    });

    it('marks a method as changed when its static modifier changes', () => {
        const baseGraph: AnalyzedGraph = {
            classes: [
                makeClass({
                    id: 'App.Factory',
                    file: 'src/Factory.ts',
                    methods: [makeMethod({ id: 'create', params: 'raw: string' })],
                }),
            ],
            edges: [],
        };
        const headGraph: AnalyzedGraph = {
            classes: [
                makeClass({
                    id: 'App.Factory',
                    file: 'src/Factory.ts',
                    methods: [makeMethod({ id: 'create', isStatic: true, params: 'raw: string' })],
                }),
            ],
            edges: [],
        };

        const diff = computeDiffGraph({
            baseGraph,
            headGraph,
            changedRelPaths: new Set(['src/Factory.ts']),
            contextDepth: 0,
        });
        expect(diff.classes).toHaveLength(1);
        expect(diff.classes[0].status).toBe('changed');
        expect(diff.classes[0].methods[0]).toMatchObject({
            id: 'create',
            isStatic: true,
            status: 'changed',
            tag: 'ZMĚNA',
        });
    });
});
