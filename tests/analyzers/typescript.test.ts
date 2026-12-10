import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { graphToDiagram } from '../../src/node/analyzers/graphToDiagram.js';
import { truncateParams } from '../../src/node/analyzers/sanitize.js';
import type { SourceFile } from '../../src/node/analyzers/types.js';
import { typeScriptAnalyzer } from '../../src/node/analyzers/typescript/index.js';
import { parseDiagram } from '../../src/core/dsl/parser.js';
import { serializeDiagram } from '../../src/core/dsl/serializer.js';
import { validateDiagram } from '../../src/node/fsAssets.js';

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

    it('converts AnalyzedGraph to a valid round-trip Diagram with groups, truncated params, and Note legenda', async () => {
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
        expect(placeOrder!.params.length).toBeLessThanOrEqual(80);
        expect(placeOrder!.params.endsWith('...')).toBe(true);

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
});
