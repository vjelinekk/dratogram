import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { graphToDiagram, phpAnalyzer } from '../../src/node/analyzers/index.js';
import type { SourceFile } from '../../src/node/analyzers/index.js';
import { parseDiagram, serializeDiagram } from '../../src/core/dsl/index.js';
import { validateDiagram } from '../../src/node/index.js';

const SAMPLE_ROOT = path.resolve(process.cwd(), 'tests/fixtures/php-sample');

function loadFixtureFiles(rootDir: string): SourceFile[] {
    const relPaths = [
        'src/Order/OrderStatus.php',
        'src/Order/OrderRepository.php',
        'src/Order/OrderFacade.php',
        'src/Admin/OrderFacade.php',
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

describe('phpAnalyzer & graphToDiagram', () => {
    it('exposes php metadata and returns empty graph for empty input', async () => {
        expect(phpAnalyzer.id).toBe('php');
        expect(phpAnalyzer.extensions).toEqual(['.php']);

        const empty = await phpAnalyzer.analyze([], { rootDir: SAMPLE_ROOT });
        expect(empty).toEqual({ classes: [], edges: [] });
    });

    it('extracts PHP 8.x declarations, qualified IDs, members, relationships, and skips dynamic/unknown calls (Review Focus #4)', async () => {
        const files = loadFixtureFiles(SAMPLE_ROOT);
        const graph = await phpAnalyzer.analyze(files, { rootDir: SAMPLE_ROOT });

        const orderFacade = graph.classes.find((c) => c.id === 'App.Order.OrderFacade');
        const adminFacade = graph.classes.find((c) => c.id === 'App.Admin.OrderFacade');
        const orderRepo = graph.classes.find((c) => c.id === 'App.Order.OrderRepository');
        const orderStatus = graph.classes.find((c) => c.id === 'App.Order.OrderStatus');
        const auditTrait = graph.classes.find((c) => c.id === 'App.Order.AuditTrait');
        const baseFacade = graph.classes.find((c) => c.id === 'App.Order.BaseFacade');
        const adminAuditable = graph.classes.find((c) => c.id === 'App.Admin.AdminAuditable');

        expect(orderFacade).toBeDefined();
        expect(adminFacade).toBeDefined();
        expect(orderRepo).toBeDefined();
        expect(orderStatus).toBeDefined();
        expect(auditTrait).toBeDefined();
        expect(baseFacade).toBeDefined();
        expect(adminAuditable).toBeDefined();

        // Same short name in distinct namespaces -> distinct qualified IDs, shared title
        expect(orderFacade?.title).toBe('OrderFacade');
        expect(adminFacade?.title).toBe('OrderFacade');
        expect(orderFacade?.namespace).toBe('App\\Order');
        expect(adminFacade?.namespace).toBe('App\\Admin');
        expect(orderFacade?.file).toBe('src/Order/OrderFacade.php');
        expect(adminFacade?.file).toBe('src/Admin/OrderFacade.php');

        // Kinds
        expect(orderFacade?.kind).toBe('class');
        expect(orderRepo?.kind).toBe('interface');
        expect(auditTrait?.kind).toBe('trait');
        expect(orderStatus?.kind).toBe('enum');

        // Backed enum cases and methods
        expect(orderStatus?.props).toEqual([
            { visibility: '', name: 'Pending', type: "'pending'" },
            { visibility: '', name: 'Confirmed', type: "'confirmed'" },
            { visibility: '', name: 'Cancelled', type: "'cancelled'" },
        ]);
        const fromString = orderStatus?.methods.find((m) => m.name === 'fromString');
        const isTerminal = orderStatus?.methods.find((m) => m.name === 'isTerminal');
        expect(fromString).toMatchObject({
            id: 'fromString',
            visibility: '+',
            isStatic: true,
            name: 'fromString',
            params: 'raw: string',
            returnType: 'self',
        });
        expect(fromString?.bodySignature).toBeTruthy();
        expect(isTerminal?.isStatic).toBeUndefined();

        // Constructor property promotion with aliased import and nullable type
        expect(orderFacade?.props).toEqual([
            { visibility: '-', name: 'repo', type: 'Repo' },
            { visibility: '#', name: 'channel', type: '?string' },
        ]);

        const createMethod = orderFacade?.methods.find((m) => m.name === 'create');
        const normalizeMethod = orderFacade?.methods.find((m) => m.name === 'normalizeId');
        expect(createMethod).toMatchObject({
            id: 'create',
            visibility: '+',
            name: 'create',
            params: 'customerId: string, rawStatus?: string',
            returnType: 'OrderStatus',
        });
        expect(createMethod?.bodySignature).toBeTruthy();
        expect(normalizeMethod?.visibility).toBe('-');

        // Interface methods have no concrete bodySignature
        const repoSave = orderRepo?.methods.find((m) => m.name === 'save');
        expect(repoSave).toMatchObject({
            id: 'save',
            visibility: '+',
            name: 'save',
            params: 'order: object',
            returnType: 'void',
        });
        expect(repoSave?.bodySignature).toBeUndefined();

        // Dashed structural / DI edges
        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Order.OrderFacade' &&
                    !e.from.memberId &&
                    e.to.nodeId === 'App.Order.AuditTrait' &&
                    !e.to.memberId &&
                    e.style === 'dashed' &&
                    e.kind === 'uses',
            ),
        ).toBe(true);

        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Order.OrderFacade' &&
                    !e.from.memberId &&
                    e.to.nodeId === 'App.Order.OrderRepository' &&
                    !e.to.memberId &&
                    e.style === 'dashed' &&
                    e.kind === 'di',
            ),
        ).toBe(true);

        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Admin.OrderFacade' &&
                    !e.from.memberId &&
                    e.to.nodeId === 'App.Order.BaseFacade' &&
                    !e.to.memberId &&
                    e.style === 'dashed' &&
                    e.kind === 'extends',
            ),
        ).toBe(true);

        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Admin.OrderFacade' &&
                    !e.from.memberId &&
                    e.to.nodeId === 'App.Admin.AdminAuditable' &&
                    !e.to.memberId &&
                    e.style === 'dashed' &&
                    e.kind === 'implements',
            ),
        ).toBe(true);

        // Solid method->method call edges
        const createCallEdges = graph.edges.filter(
            (e) =>
                e.from.nodeId === 'App.Order.OrderFacade' &&
                e.from.memberId === 'create' &&
                e.kind === 'call',
        );
        expect(createCallEdges).toHaveLength(4);
        expect(createCallEdges.map((e) => `${e.to.nodeId}.${e.to.memberId}`).sort()).toEqual([
            'App.Order.AuditTrait.audit',
            'App.Order.OrderFacade.normalizeId',
            'App.Order.OrderRepository.save',
            'App.Order.OrderStatus.fromString',
        ]);
        for (const edge of createCallEdges) {
            expect(edge.style).toBe('solid');
        }

        // Grouped use + inherited/DI calls from App\Admin\OrderFacade
        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Admin.OrderFacade' &&
                    e.from.memberId === 'approveOrder' &&
                    e.to.nodeId === 'App.Order.BaseFacade' &&
                    e.to.memberId === 'ensureValidId' &&
                    e.style === 'solid' &&
                    e.kind === 'call',
            ),
        ).toBe(true);
        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Admin.OrderFacade' &&
                    e.from.memberId === 'approveOrder' &&
                    e.to.nodeId === 'App.Order.OrderRepository' &&
                    e.to.memberId === 'save' &&
                    e.style === 'solid' &&
                    e.kind === 'call',
            ),
        ).toBe(true);
    });

    it('converts PHP AnalyzedGraph via graphToDiagram and round-trips cleanly through .dg serializer/parser/validator', async () => {
        const files = loadFixtureFiles(SAMPLE_ROOT);
        const graph = await phpAnalyzer.analyze(files, { rootDir: SAMPLE_ROOT });

        const diagram = graphToDiagram(graph, { title: 'Order PHP Sample' });
        expect(diagram.kind).toBe('classes');
        expect(diagram.title).toBe('Order PHP Sample');

        const groupTitles = diagram.groups.map((g) => g.title);
        expect(groupTitles).toEqual(expect.arrayContaining(['Order', 'Admin']));

        const adminNode = diagram.classes.find((c) => c.id === 'App.Admin.OrderFacade');
        const approveOrder = adminNode?.methods.find((m) => m.name === 'approveOrder');
        expect(approveOrder).toBeDefined();
        expect(approveOrder!.params).toBe(
            'orderId: string, targetStatus: OrderStatus, reviewerIdentifier: string, sendCustomerNotification?: bool',
        );

        const statusNode = diagram.classes.find((c) => c.id === 'App.Order.OrderStatus');
        expect(statusNode?.methods.find((m) => m.name === 'fromString')?.isStatic).toBe(true);

        const legend = diagram.notes.find((n) => n.id === 'legenda');
        expect(legend).toBeDefined();

        const issues = validateDiagram(diagram);
        expect(issues.filter((i) => i.severity === 'error')).toEqual([]);

        const serialized = serializeDiagram(diagram);
        const reparsed = parseDiagram(serialized);
        expect(reparsed).toEqual(diagram);
    });

    it('handles braced/global namespaces, no-namespace files, self/static/parent calls, DNF/union types, #[Inject] props, anonymous classes, and bodySignature diffs', async () => {
        const virtualRoot = '/virtual/php-edge';
        const baseFiles: SourceFile[] = [
            {
                path: `${virtualRoot}/src/GlobalUtil.php`,
                relPath: 'src/GlobalUtil.php',
                content: `<?php
          class GlobalUtil {
            public static function clean(string $v): string { return trim($v); }
          }
        `,
            },
            {
                path: `${virtualRoot}/src/Core/Helpers.php`,
                relPath: 'src/Core/Helpers.php',
                content: `<?php
          namespace App\\Core {
            interface MarkerA {}
            interface MarkerB {}
            class Logger {
              public function info(string $msg): void {}
            }
            class BaseWorker {
              protected function init(): void {}
            }
          }
          namespace {
            class RootFallback {
              public function ping(): void {}
            }
          }
        `,
            },
            {
                path: `${virtualRoot}/src/Service/JobRunner.php`,
                relPath: 'src/Service/JobRunner.php',
                content: `<?php
          namespace App\\Service;

          use App\\Core;
          use App\\Core\\{Logger, MarkerA, MarkerB, function nonexistentFn, const SOME_CONST};
          use function strlen;
          use const PHP_EOL;

          final class JobRunner extends Core\\BaseWorker {
            #[Inject]
            private Logger $logger;

            private (MarkerA&MarkerB)|null $marker = null;

            public function run(Logger $inlineLogger, string ...$args): static|self|null {
              $this->logger->info('start');
              $inlineLogger->info('inline');
              self::helper();
              static::helper();
              parent::init();
              \\GlobalUtil::clean(' x ');
              Core\\Logger::class;
              $anon = new class {
                public function hidden(): void {
                  $this->ghost();
                }
              };
              $this->$dynamic();
              $unknown->callMe();
              ($closure)();
              return $this;
            }

            private static function helper(): void {}
          }
        `,
            },
            {
                path: `${virtualRoot}/README.md`,
                relPath: 'README.md',
                content: '# ignored non-php file',
            },
        ];

        const modifiedFiles: SourceFile[] = [
            ...baseFiles.slice(0, 2),
            {
                ...baseFiles[2],
                content: baseFiles[2].content.replace(
                    "$this->logger->info('start');",
                    "$this->logger->info('started-v2');",
                ),
            },
        ];

        const [baseGraph, headGraph] = await Promise.all([
            phpAnalyzer.analyze(baseFiles, { rootDir: virtualRoot }),
            phpAnalyzer.analyze(modifiedFiles, { rootDir: virtualRoot }),
        ]);

        // No-namespace file derives qualified ID from directory of relPath + class name
        const globalUtil = baseGraph.classes.find((c) => c.title === 'GlobalUtil');
        expect(globalUtil?.id).toBe('src.GlobalUtil');

        // Unnamed braced global namespace derives qualified ID from directory of relPath + class name
        const rootFallback = baseGraph.classes.find((c) => c.title === 'RootFallback');
        expect(rootFallback?.id).toBe('src.Core.RootFallback');

        const runner = baseGraph.classes.find((c) => c.id === 'App.Service.JobRunner');
        const headRunner = headGraph.classes.find((c) => c.id === 'App.Service.JobRunner');
        expect(runner).toBeDefined();

        // Anonymous class inside run() must not leak as a top-level class or method
        expect(runner?.methods.map((m) => m.name)).toEqual(['run', 'helper']);

        // #[Inject] property produces DI edge; DNF property produces uses edges to MarkerA & MarkerB
        expect(
            baseGraph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Service.JobRunner' &&
                    e.to.nodeId === 'App.Core.Logger' &&
                    e.kind === 'di',
            ),
        ).toBe(true);
        expect(
            baseGraph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Service.JobRunner' &&
                    e.to.nodeId === 'App.Core.MarkerA' &&
                    e.kind === 'uses',
            ),
        ).toBe(true);
        expect(
            baseGraph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Service.JobRunner' &&
                    e.to.nodeId === 'App.Core.MarkerB' &&
                    e.kind === 'uses',
            ),
        ).toBe(true);

        // Call edges: self/static -> helper, parent -> BaseWorker.init, \GlobalUtil::clean, $this->logger->info
        const runCalls = baseGraph.edges
            .filter(
                (e) =>
                    e.from.nodeId === 'App.Service.JobRunner' &&
                    e.from.memberId === 'run' &&
                    e.kind === 'call',
            )
            .map((e) => `${e.to.nodeId}.${e.to.memberId}`)
            .sort();
        expect(runCalls).toEqual([
            'App.Core.BaseWorker.init',
            'App.Core.Logger.info',
            'App.Service.JobRunner.helper',
            'src.GlobalUtil.clean',
        ]);

        // bodySignature changes when method body changes
        const baseRun = runner?.methods.find((m) => m.name === 'run');
        const headRun = headRunner?.methods.find((m) => m.name === 'run');
        expect(baseRun?.bodySignature).toBeTruthy();
        expect(baseRun?.bodySignature).not.toBe(headRun?.bodySignature);

        // Validated & round-trippable .dg
        const diagram = graphToDiagram(baseGraph, { title: 'PHP Edge Cases' });
        expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
        expect(parseDiagram(serializeDiagram(diagram))).toEqual(diagram);
    });

    it('resolves classic untyped properties assigned in __construct and nullsafe ?-> calls cleanly', async () => {
        const virtualRoot = '/virtual/php-classic-di';
        const files: SourceFile[] = [
            {
                path: `${virtualRoot}/src/Mailer.php`,
                relPath: 'src/Mailer.php',
                content: `<?php
          namespace App\\Mail;
          class Mailer {
            public function send(string $to): void {}
            public function findLog(string $id): ?self { return null; }
          }
        `,
            },
            {
                path: `${virtualRoot}/src/Notifier.php`,
                relPath: 'src/Notifier.php',
                content: `<?php
          namespace App\\Notify;
          use App\\Mail\\Mailer;
          class Notifier {
            private $mailer;
            public function __construct(Mailer $mailer) {
              $this->mailer = $mailer;
            }
            public function notify(string $to): void {
              $this->mailer?->send($to);
              $this->mailer->findLog($to)?->send($to);
              $this->$dynamicMethod();
            }
          }
        `,
            },
        ];

        const graph = await phpAnalyzer.analyze(files, { rootDir: virtualRoot });
        expect(
            graph.edges.some(
                (e) =>
                    e.from.nodeId === 'App.Notify.Notifier' &&
                    !e.from.memberId &&
                    e.to.nodeId === 'App.Mail.Mailer' &&
                    e.kind === 'di',
            ),
        ).toBe(true);

        const notifyCalls = graph.edges
            .filter(
                (e) =>
                    e.from.nodeId === 'App.Notify.Notifier' &&
                    e.from.memberId === 'notify' &&
                    e.kind === 'call',
            )
            .map((e) => `${e.to.nodeId}.${e.to.memberId}`)
            .sort();
        expect(notifyCalls).toEqual(['App.Mail.Mailer.findLog', 'App.Mail.Mailer.send']);
    });

    it('auto-detects Presenter / Facade / Repository / Model layers in graphToDiagram and respects detectLayers: false', async () => {
        const files = loadFixtureFiles(SAMPLE_ROOT);
        const graph = await phpAnalyzer.analyze(files, { rootDir: SAMPLE_ROOT });

        const layered = graphToDiagram(graph, { title: 'PHP Layered' });
        expect(layered.layers?.map((l) => l.id)).toEqual(['facade', 'repository', 'model']);
        expect(layered.classes.find((c) => c.id === 'App.Order.OrderFacade')?.layer).toBe('facade');
        expect(layered.classes.find((c) => c.id === 'App.Order.OrderRepository')?.layer).toBe(
            'repository',
        );
        expect(layered.classes.find((c) => c.id === 'App.Order.OrderStatus')?.layer).toBe('model');
        expect(validateDiagram(layered).filter((i) => i.severity === 'error')).toEqual([]);

        const unlayered = graphToDiagram(graph, { title: 'PHP Flat', detectLayers: false });
        expect(unlayered.layers).toBeUndefined();
        expect(unlayered.classes.every((c) => c.layer === undefined)).toBe(true);
    });
});
