import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { graphToDiagram, truncateParams } from '../../src/node/analyzers/index.js';
import type { SourceFile } from '../../src/node/analyzers/index.js';
import { typeScriptAnalyzer } from '../../src/node/analyzers/index.js';
import { parseDiagram, serializeDiagram } from '../../src/core/dsl/index.js';
import { validateDiagram } from '../../src/node/index.js';

const SAMPLE_ROOT = path.resolve(process.cwd(), 'tests/fixtures/ts-sample');

function loadFixtureFiles(rootDir: string): SourceFile[] {
    const relPaths = [
        'src/admin/OrderService.ts',
        'src/front/OrderService.ts',
        'src/shared/OrderRepo.ts',
        'src/shared/OrderStatus.ts',
    ];
    return relPaths.map((relPath) => {
        const absPath = path.join(rootDir, relPath);
        return {
            path: absPath,
            relPath,
            content: fs.readFileSync(absPath, 'utf8'),
        };
    });
}

describe('typeScriptAnalyzer & graphToDiagram', () => {
    it('extracts duplicate class names with distinct qualified IDs, members, types, and edges', async () => {
        const files = loadFixtureFiles(SAMPLE_ROOT);
        const graph = await typeScriptAnalyzer.analyze(files, { rootDir: SAMPLE_ROOT });

        expect(typeScriptAnalyzer.id).toBe('typescript');
        expect(typeScriptAnalyzer.extensions).toContain('.ts');
        expect(typeScriptAnalyzer.extensions).toContain('.tsx');

        const adminService = graph.classes.find((c) => c.id === 'src.admin.OrderService');
        const frontService = graph.classes.find((c) => c.id === 'src.front.OrderService');
        const orderRepo = graph.classes.find((c) => c.id === 'src.shared.OrderRepo');
        const orderProcessor = graph.classes.find((c) => c.id === 'src.shared.OrderProcessor');
        const orderStatus = graph.classes.find((c) => c.id === 'src.shared.OrderStatus');

        expect(adminService).toBeDefined();
        expect(frontService).toBeDefined();
        expect(orderRepo).toBeDefined();
        expect(orderProcessor).toBeDefined();
        expect(orderStatus).toBeDefined();

        expect(adminService?.title).toBe('OrderService');
        expect(frontService?.title).toBe('OrderService');
        expect(adminService?.file).toBe('src/admin/OrderService.ts');
        expect(adminService?.namespace).toBe('src/admin');

        expect(orderRepo?.kind).toBe('interface');
        expect(orderStatus?.kind).toBe('enum');
        expect(orderStatus?.props.map((p) => p.name)).toEqual([
            'Pending',
            'Confirmed',
            'Cancelled',
        ]);

        expect(adminService?.props).toEqual([{ visibility: '-', name: 'repo', type: 'OrderRepo' }]);

        const createMethod = adminService?.methods.find((m) => m.name === 'create');
        const validateMethod = adminService?.methods.find((m) => m.name === 'validate');
        const normalizeMethod = adminService?.methods.find((m) => m.name === 'normalizeId');

        expect(createMethod).toMatchObject({
            id: 'create',
            visibility: '+',
            name: 'create',
            params: 'customerId: string, status?: OrderStatus',
            returnType: 'OrderRecord',
        });
        expect(createMethod?.bodySignature).toBeTruthy();
        expect(validateMethod?.visibility).toBe('#');
        expect(normalizeMethod?.visibility).toBe('-');

        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'src.admin.OrderService' &&
                    !e.from.memberId &&
                    e.to.nodeId === 'src.shared.OrderProcessor' &&
                    !e.to.memberId &&
                    e.style === 'dashed' &&
                    e.kind === 'implements',
            ),
        ).toBe(true);

        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'src.admin.OrderService' &&
                    !e.from.memberId &&
                    e.to.nodeId === 'src.shared.OrderRepo' &&
                    !e.to.memberId &&
                    e.kind === 'di',
            ),
        ).toBe(true);

        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'src.admin.OrderService' &&
                    e.from.memberId === 'create' &&
                    e.to.nodeId === 'src.shared.OrderRepo' &&
                    e.to.memberId === 'save' &&
                    e.style === 'solid' &&
                    e.kind === 'call',
            ),
        ).toBe(true);
    });

    it('converts AnalyzedGraph to a valid round-trip Diagram with groups, full params, and Note legenda', async () => {
        const files = loadFixtureFiles(SAMPLE_ROOT);
        const graph = await typeScriptAnalyzer.analyze(files, { rootDir: SAMPLE_ROOT });

        const diagram = graphToDiagram(graph, { title: 'Order TS Sample' });
        expect(diagram.kind).toBe('classes');
        expect(diagram.title).toBe('Order TS Sample');

        const groupTitles = diagram.groups.map((g) => g.title);
        expect(groupTitles).toEqual(expect.arrayContaining(['admin', 'front', 'shared']));
        const adminGroup = diagram.groups.find((g) => g.title === 'admin');
        expect(adminGroup?.members).toEqual(['src.admin.OrderService']);

        const frontNode = diagram.classes.find((c) => c.id === 'src.front.OrderService');
        const placeOrder = frontNode?.methods.find((m) => m.name === 'placeOrder');
        expect(placeOrder).toBeDefined();
        expect(placeOrder!.params).toBe(
            'customerId: string, couponCode: string, shippingAddressLineOne: string, shippingCity: string',
        );

        const legend = diagram.notes.find((n) => n.id === 'legenda');
        expect(legend).toBeDefined();
        expect(legend?.content).toContain('changed');
        expect(legend?.content).toContain('new');

        const issues = validateDiagram(diagram);
        expect(issues.filter((i) => i.severity === 'error')).toEqual([]);

        const serialized = serializeDiagram(diagram);
        const reparsed = parseDiagram(serialized);
        expect(reparsed).toEqual(diagram);

        const withoutLegend = graphToDiagram(graph, { title: 'No Legend', includeLegend: false });
        expect(withoutLegend.notes).toEqual([]);
    });

    it('analyzes purely in-memory SourceFile snapshots without disk files and reflects bodySignature changes', async () => {
        const virtualRoot = '/virtual/repo-snapshot';
        const baseFiles: SourceFile[] = [
            {
                path: `${virtualRoot}/src/01-core/legacy-repo.ts`,
                relPath: 'src/01-core/legacy-repo.ts',
                content: `
          export interface LegacyRepo {
            persist(id: string): void;
          }
        `,
            },
            {
                path: `${virtualRoot}/src/billing-api/InvoiceService.ts`,
                relPath: 'src/billing-api/InvoiceService.ts',
                content: `
          import type { LegacyRepo } from '../01-core/legacy-repo';
          export class InvoiceService {
            constructor(private readonly repo: LegacyRepo) {}
            issue(id: string): void {
              this.repo.persist(id);
            }
          }
        `,
            },
        ];

        const modifiedFiles: SourceFile[] = [
            baseFiles[0],
            {
                ...baseFiles[1],
                content: `
          import type { LegacyRepo } from '../01-core/legacy-repo';
          export class InvoiceService {
            constructor(private readonly repo: LegacyRepo) {}
            issue(id: string): void {
              const trimmed = id.trim();
              this.repo.persist(trimmed);
            }
          }
        `,
            },
        ];

        const baseGraph = await typeScriptAnalyzer.analyze(baseFiles, { rootDir: virtualRoot });
        const headGraph = await typeScriptAnalyzer.analyze(modifiedFiles, { rootDir: virtualRoot });

        const baseRepo = baseGraph.classes.find((c) => c.title === 'LegacyRepo');
        const baseSvc = baseGraph.classes.find((c) => c.title === 'InvoiceService');
        const headSvc = headGraph.classes.find((c) => c.title === 'InvoiceService');

        expect(baseRepo?.id).toBe('src._01_core.LegacyRepo');
        expect(baseSvc?.id).toBe('src.billing_api.InvoiceService');

        expect(baseSvc?.methods[0]?.bodySignature).not.toBe(headSvc?.methods[0]?.bodySignature);
        expect(
            baseGraph.edges.some(
                (e) =>
                    e.from.nodeId === 'src.billing_api.InvoiceService' &&
                    e.from.memberId === 'issue' &&
                    e.to.nodeId === 'src._01_core.LegacyRepo' &&
                    e.to.memberId === 'persist',
            ),
        ).toBe(true);

        const diagram = graphToDiagram(baseGraph, { title: 'Virtual Snapshot' });
        expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
        expect(parseDiagram(serializeDiagram(diagram))).toEqual(diagram);
    });

    it('handles overloads, private #members, TSX, duplicate edges, and ignores dynamic calls cleanly', async () => {
        const virtualRoot = '/virtual/edge-cases';
        const files: SourceFile[] = [
            {
                path: `${virtualRoot}/src/ui/OrderWidget.tsx`,
                relPath: 'src/ui/OrderWidget.tsx',
                content: `
          export class Helper {
            run(): void {}
            runTwice(): void {
              this.run();
              this.run();
            }
          }

          export class OrderWidget {
            #secret = 'x';
            constructor(private readonly helper: Helper) {}

            find(id: string): string;
            find(id: string, strict: boolean): string | null;
            find(id: string, _strict?: boolean): string | null {
              this.helper.run();
              this.#internal();
              const dyn = 'run';
              (this.helper as any)[dyn]();
              return id;
            }

            #internal(): string {
              return this.#secret;
            }

            render(
              firstVeryLongParameterName: string,
              secondParameterWithComplexGenericType: Map<string, Array<{ id: string; count: number }>>,
            ): unknown {
              return <div>{firstVeryLongParameterName}</div>;
            }
          }
        `,
            },
        ];

        const graph = await typeScriptAnalyzer.analyze(files, { rootDir: virtualRoot });
        const widget = graph.classes.find((c) => c.title === 'OrderWidget');
        expect(widget).toBeDefined();

        const findMethods = widget!.methods.filter((m) => m.name === 'find');
        expect(new Set(findMethods.map((m) => m.id)).size).toBe(findMethods.length);

        expect(widget!.props.some((p) => p.name === 'secret' && p.visibility === '-')).toBe(true);
        expect(widget!.methods.some((m) => m.name === 'internal' && m.visibility === '-')).toBe(
            true,
        );

        const diagram = graphToDiagram(graph, { title: 'Edge Cases' });
        const runTwiceEdges = diagram.edges.filter(
            (e) =>
                e.from.nodeId === 'src.ui.Helper' &&
                e.from.memberId === 'runTwice' &&
                e.to.nodeId === 'src.ui.Helper' &&
                e.to.memberId === 'run',
        );
        expect(runTwiceEdges).toHaveLength(1);

        expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
        expect(parseDiagram(serializeDiagram(diagram))).toEqual(diagram);
    });

    it('prefers in-memory SourceFile overrides over stale disk files in os.tmpdir() and resolves virtual deleted imports', async () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dratogram-ts-override-'));
        try {
            fs.mkdirSync(path.join(tmpRoot, 'src/service'), { recursive: true });
            fs.writeFileSync(
                path.join(tmpRoot, 'tsconfig.json'),
                JSON.stringify({
                    compilerOptions: {
                        target: 'ES2022',
                        module: 'NodeNext',
                        moduleResolution: 'NodeNext',
                        strict: true,
                    },
                }),
            );
            fs.writeFileSync(
                path.join(tmpRoot, 'src/service/BillingService.ts'),
                `export class BillingService { diskOnlyMethod(): void {} }`,
            );

            const snapshotFiles: SourceFile[] = [
                {
                    path: path.join(tmpRoot, 'src/deleted/LegacyRepo.ts'),
                    relPath: 'src/deleted/LegacyRepo.ts',
                    content: `
            export class LegacyRepo {
              archive(id: string): void {}
            }
          `,
                },
                {
                    path: path.join(tmpRoot, 'src/service/BillingService.ts'),
                    relPath: 'src/service/BillingService.ts',
                    content: `
            import { LegacyRepo } from '../deleted/LegacyRepo.js';
            export class BillingService {
              constructor(private readonly repo: LegacyRepo) {}
              closeInvoice(id: string): void {
                this.repo.archive(id);
              }
            }
          `,
                },
            ];

            const graph = await typeScriptAnalyzer.analyze(snapshotFiles, { rootDir: tmpRoot });
            const svc = graph.classes.find((c) => c.id === 'src.service.BillingService');
            expect(svc).toBeDefined();
            expect(svc?.methods.map((m) => m.name)).toEqual(['closeInvoice']);
            expect(
                graph.edges.some(
                    (e) =>
                        e.from.nodeId === 'src.service.BillingService' &&
                        e.from.memberId === 'closeInvoice' &&
                        e.to.nodeId === 'src.deleted.LegacyRepo' &&
                        e.to.memberId === 'archive',
                ),
            ).toBe(true);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('truncates single huge parameter strings safely for .dg round-trip', () => {
        const cases = [
            'opts: { firstVeryLongField: string; secondVeryLongField: number; thirdVeryLongField: boolean }',
            'cb: (firstArg: string, secondArg: VeryLongInterfaceNameThatMakesSignatureExceedLimit) => Promise<void>',
            'veryLongIdentifierName: VeryLongInterfaceNameThatIsActuallyOverEightyCharactersLongOnItsOwn',
        ];

        for (const raw of cases) {
            const truncated = truncateParams(raw, 80);
            expect(truncated.length).toBeLessThanOrEqual(80);
            expect(truncated.endsWith('...')).toBe(true);

            const diagram = graphToDiagram(
                {
                    classes: [
                        {
                            id: 'src.api.Client',
                            title: 'Client',
                            kind: 'class',
                            file: 'src/api/Client.ts',
                            namespace: 'src/api',
                            props: [],
                            methods: [
                                {
                                    id: 'send',
                                    visibility: '+',
                                    name: 'send',
                                    params: raw,
                                    returnType: 'void',
                                },
                            ],
                        },
                    ],
                    edges: [],
                },
                { title: 'Truncate Check' },
            );

            expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
            expect(parseDiagram(serializeDiagram(diagram))).toEqual(diagram);
        }
    });

    it('wraps return types containing a top-level trailing labeled tuple so serialize/parse round-trips cleanly', async () => {
        const virtualRoot = '/virtual/labeled-tuple-return';
        const files: SourceFile[] = [
            {
                path: `${virtualRoot}/src/ResultService.ts`,
                relPath: 'src/ResultService.ts',
                content: `
          export interface Ok { ok: true }
          export class ResultService {
            run(): Ok | [err: string] {
              return { ok: true };
            }
            check(): Promise<Ok> | [status: number, reason: string] {
              return [200, 'ok'];
            }
            makeHandler(): (id: string) => [err: string] {
              return (id) => [id];
            }
          }
        `,
            },
        ];

        const graph = await typeScriptAnalyzer.analyze(files, { rootDir: virtualRoot });
        const diagram = graphToDiagram(graph, { title: 'Labeled Tuple Return' });
        const svc = diagram.classes.find((c) => c.title === 'ResultService');
        expect(svc).toBeDefined();

        const runMethod = svc!.methods.find((m) => m.name === 'run');
        const checkMethod = svc!.methods.find((m) => m.name === 'check');
        const handlerMethod = svc!.methods.find((m) => m.name === 'makeHandler');

        expect(runMethod?.returnType).toBe('(Ok | [err: string])');
        expect(checkMethod?.returnType).toBe('(Promise<Ok> | [status: number, reason: string])');
        expect(handlerMethod?.returnType).toBe('((id: string) => [err: string])');

        // Attach status/tag attributes and verify full serialize -> parse -> validate round-trip
        if (runMethod) {
            runMethod.status = 'new';
        }

        const serialized = serializeDiagram(diagram);
        const reparsed = parseDiagram(serialized);
        expect(reparsed).toEqual(diagram);
        expect(validateDiagram(reparsed).filter((i) => i.severity === 'error')).toEqual([]);
    });

    it('extracts functional TS modules, React components, custom hooks, service objects, JSX renders, multi-root groups, and layers', async () => {
        const virtualRoot = '/virtual/react-func-app';
        const files: SourceFile[] = [
            {
                path: `${virtualRoot}/src/core/model/types.ts`,
                relPath: 'src/core/model/types.ts',
                content: `
                    export interface Item { id: string; title: string; }
                    export type ItemId = string;
                    export interface Runner { execute(id: ItemId): void; }
                    interface InternalOnly { secret: number; }
                `,
            },
            {
                path: `${virtualRoot}/src/core/dsl/parser.ts`,
                relPath: 'src/core/dsl/parser.ts',
                content: `
                    class InternalParser {
                        parse(): string { return 'ok'; }
                    }
                    export function parseSpec(raw: string): string {
                        return new InternalParser().parse() + raw;
                    }
                `,
            },
            {
                path: `${virtualRoot}/src/core/dsl/index.ts`,
                relPath: 'src/core/dsl/index.ts',
                content: `export { parseSpec } from './parser.js';`,
            },
            {
                path: `${virtualRoot}/src/node/runnerService.ts`,
                relPath: 'src/node/runnerService.ts',
                content: `
                    import { parseSpec } from '../core/dsl/index.js';
                    import type { Runner } from '../core/model/types.js';
                    export const defaultRunner: Runner = {
                        execute(id: string): void {
                            parseSpec(id);
                        },
                    };
                `,
            },
            {
                path: `${virtualRoot}/src/cli/run.ts`,
                relPath: 'src/cli/run.ts',
                content: `
                    import { defaultRunner } from '../node/runnerService.js';
                    function internalRun(id: string): void {
                        defaultRunner.execute(id);
                    }
                    export function runCliCommand(id: string): void {
                        internalRun(id);
                    }
                `,
            },
            {
                path: `${virtualRoot}/viewer/src/state/store.ts`,
                relPath: 'viewer/src/state/store.ts',
                content: `
                    export function selectLabel(id: string): string {
                        return id.toUpperCase();
                    }
                `,
            },
            {
                path: `${virtualRoot}/viewer/src/hooks/useDashboard.ts`,
                relPath: 'viewer/src/hooks/useDashboard.ts',
                content: `
                    import { selectLabel } from '../state/store.js';
                    export interface UseDashboardParams { id: string; }
                    export function useDashboard(params: UseDashboardParams) {
                        const label = selectLabel(params.id);
                        return {
                            label,
                            a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8,
                            longPropNameOne: 'x', longPropNameTwo: 'y', longPropNameThree: 'z',
                        };
                    }
                `,
            },
            {
                path: `${virtualRoot}/viewer/src/components/Badge.tsx`,
                relPath: 'viewer/src/components/Badge.tsx',
                content: `
                    export interface BadgeProps { text: string; }
                    export function Badge(props: BadgeProps): unknown {
                        return <span>{props.text}</span>;
                    }
                `,
            },
            {
                path: `${virtualRoot}/viewer/src/components/App.tsx`,
                relPath: 'viewer/src/components/App.tsx',
                content: `
                    import { useDashboard } from '../hooks/useDashboard.js';
                    import { Badge } from './Badge.js';
                    export function App(): unknown {
                        const state = useDashboard({ id: 'a' });
                        return <Badge text={state.label} />;
                    }
                `,
            },
        ];

        const graph = await typeScriptAnalyzer.analyze(files, { rootDir: virtualRoot });
        const titles = graph.classes.map((c) => c.title);

        expect(titles).toContain('Runner');
        expect(titles).toContain('types');
        expect(titles).toContain('parser');
        expect(titles).toContain('defaultRunner');
        expect(titles).toContain('run');
        expect(titles).toContain('store');
        expect(titles).toContain('useDashboard');
        expect(titles).toContain('Badge');
        expect(titles).toContain('App');

        // Pure barrel, private helpers, and passive Props/Params bags are omitted
        expect(titles).not.toContain('index');
        expect(titles).not.toContain('InternalOnly');
        expect(titles).not.toContain('InternalParser');
        expect(titles).not.toContain('BadgeProps');
        expect(titles).not.toContain('UseDashboardParams');

        // Verify kinds
        expect(graph.classes.find((c) => c.title === 'App')?.kind).toBe('component');
        expect(graph.classes.find((c) => c.title === 'useDashboard')?.kind).toBe('hook');
        expect(graph.classes.find((c) => c.title === 'parser')?.kind).toBe('module');
        expect(graph.classes.find((c) => c.title === 'defaultRunner')?.kind).toBe('service');

        // Verify edges: JSX render, hook call, barrel-resolved call, service implements
        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId.endsWith('.App') &&
                    e.to.nodeId.endsWith('.Badge') &&
                    e.kind === 'render',
            ),
        ).toBe(true);
        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId.endsWith('.App') &&
                    e.to.nodeId.endsWith('.useDashboard') &&
                    e.kind === 'call',
            ),
        ).toBe(true);
        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId.endsWith('.defaultRunner') &&
                    e.to.nodeId.endsWith('.parser') &&
                    e.to.memberId === 'parseSpec',
            ),
        ).toBe(true);
        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId.endsWith('.defaultRunner') &&
                    e.to.nodeId.endsWith('.Runner') &&
                    e.kind === 'implements',
            ),
        ).toBe(true);
        expect(
            graph.edges.some(
                (e) => e.from.nodeId.endsWith('.run') && e.to.nodeId.endsWith('.defaultRunner'),
            ),
        ).toBe(true);

        // Verify multi-root grouping, layers, and full DSL round-trip
        const diagram = graphToDiagram(graph, { title: 'Functional TS App' });
        const groupTitles = diagram.groups.map((g) => g.title);
        expect(groupTitles).toEqual(
            expect.arrayContaining([
                'cli',
                'core/dsl',
                'core/model',
                'node',
                'viewer/components',
                'viewer/hooks',
                'viewer/state',
            ]),
        );
        expect(diagram.layers?.map((l) => l.id)).toEqual(
            expect.arrayContaining(['cli', 'ui', 'hooks', 'node', 'state', 'core', 'model']),
        );

        expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
        expect(parseDiagram(serializeDiagram(diagram))).toEqual(diagram);
    });

    it('extracts static modifier on TypeScript class methods and preserves long complex params in graphToDiagram', async () => {
        const virtualRoot = '/virtual/static-and-params';
        const files: SourceFile[] = [
            {
                path: `${virtualRoot}/src/OrderFactory.ts`,
                relPath: 'src/OrderFactory.ts',
                content: `
          export class OrderFactory {
            public static create(
              customerId: string,
              items: Array<{ sku: string; qty: number }>,
              onDone: (id: string, total: number) => void,
              metadata: Map<string, string>,
            ): OrderFactory {
              onDone(customerId, items.length + metadata.size);
              return new OrderFactory();
            }
            private static helper(): string {
              return 'ok';
            }
            public save(): void {}
          }
        `,
            },
        ];

        const graph = await typeScriptAnalyzer.analyze(files, { rootDir: virtualRoot });
        const factory = graph.classes.find((c) => c.title === 'OrderFactory');
        expect(factory).toBeDefined();
        expect(factory?.methods.find((m) => m.name === 'create')?.isStatic).toBe(true);
        expect(factory?.methods.find((m) => m.name === 'helper')?.isStatic).toBe(true);
        expect(factory?.methods.find((m) => m.name === 'save')?.isStatic).toBeUndefined();

        const diagram = graphToDiagram(graph, { title: 'Static TS' });
        const createMethod = diagram.classes[0].methods.find((m) => m.name === 'create');
        expect(createMethod?.isStatic).toBe(true);
        expect(createMethod?.params.length).toBeGreaterThan(100);
        expect(createMethod?.params).toContain('metadata: Map<string, string>');
        expect(createMethod?.params).not.toContain('...');
        expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
        expect(parseDiagram(serializeDiagram(diagram))).toEqual(diagram);
    });
});
