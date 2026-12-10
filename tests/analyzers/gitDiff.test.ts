import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generateDiffDiagram } from '../../src/node/analyzers/gitDiff.js';
import { parseDiagram } from '../../src/core/dsl/parser.js';
import { serializeDiagram } from '../../src/core/dsl/serializer.js';
import { validateDiagram } from '../../src/node/fsAssets.js';

const tempDirs: string[] = [];

function git(cwd: string, args: string[]): string {
    return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

function writeRepoFile(repoDir: string, relPath: string, content: string): void {
    const fullPath = path.join(repoDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
}

function initTempRepo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dratogram-gitdiff-'));
    tempDirs.push(dir);
    git(dir, ['init']);
    git(dir, ['config', 'user.email', 'test@dratogram.local']);
    git(dir, ['config', 'user.name', 'Test Runner']);
    git(dir, ['config', 'commit.gpgsign', 'false']);
    return dir;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

describe('generateDiffDiagram', () => {
    it('detects new, changed, removed classes/methods and contextDepth: 1 neighbors in working tree against HEAD, and respects paths scope', async () => {
        const repoDir = initTempRepo();

        writeRepoFile(
            repoDir,
            'src/Order/OrderRepository.php',
            `<?php
namespace App\\Order;

interface OrderRepository
{
    public function save(object $order): void;
}
`,
        );

        writeRepoFile(
            repoDir,
            'src/Order/OrderFacade.php',
            `<?php
namespace App\\Order;

class OrderFacade
{
    public function __construct(private readonly OrderRepository $repo)
    {
    }

    public function create(string $customerId): void
    {
        $order = (object) ['customerId' => $customerId];
        $this->repo->save($order);
    }

    public function archive(string $id): void
    {
        $this->repo->save((object) ['archived' => $id]);
    }
}
`,
        );

        writeRepoFile(
            repoDir,
            'src/Legacy/LegacyHelper.php',
            `<?php
namespace App\\Legacy;

class LegacyHelper
{
    public function cleanup(string $target): bool
    {
        return $target !== '';
    }
}
`,
        );

        writeRepoFile(
            repoDir,
            'src/Audit/AuditCaller.php',
            `<?php
namespace App\\Audit;

use App\\Order\\OrderFacade;

class AuditCaller
{
    public function __construct(private readonly OrderFacade $facade)
    {
    }

    public function record(string $customerId): void
    {
        $this->facade->create($customerId);
    }
}
`,
        );

        writeRepoFile(
            repoDir,
            'src/Unrelated/MetricsService.php',
            `<?php
namespace App\\Unrelated;

class MetricsService
{
    public function increment(string $key): void
    {
    }
}
`,
        );

        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'base commit']);

        // Modify OrderFacade (change create(), add cancel(), keep archive()), delete LegacyHelper, add untracked InvoiceService
        writeRepoFile(
            repoDir,
            'src/Order/OrderFacade.php',
            `<?php
namespace App\\Order;

class OrderFacade
{
    public function __construct(private readonly OrderRepository $repo)
    {
    }

    public function create(string $customerId, bool $priority = false): void
    {
        $order = (object) ['customerId' => $customerId, 'priority' => $priority];
        $this->repo->save($order);
    }

    public function cancel(int $orderId): void
    {
        $this->repo->save((object) ['cancelled' => $orderId]);
    }

    public function archive(string $id): void
    {
        $this->repo->save((object) ['archived' => $id]);
    }
}
`,
        );

        fs.unlinkSync(path.join(repoDir, 'src/Legacy/LegacyHelper.php'));

        writeRepoFile(
            repoDir,
            'src/Billing/InvoiceService.php',
            `<?php
namespace App\\Billing;

use App\\Order\\OrderRepository;

class InvoiceService
{
    public function __construct(private readonly OrderRepository $repo)
    {
    }

    public function issue(string $orderId): void
    {
        $this->repo->save((object) ['invoiceFor' => $orderId]);
    }
}
`,
        );

        const diagram = await generateDiffDiagram({
            repoDir,
            diffRef: 'HEAD',
            langs: ['php'],
            contextDepth: 1,
        });

        const byId = new Map(diagram.classes.map((c) => [c.id, c]));

        const facade = byId.get('App.Order.OrderFacade');
        expect(facade).toBeDefined();
        expect(facade?.status).toBe('changed');
        expect(facade?.methods.find((m) => m.name === 'cancel')).toMatchObject({
            status: 'new',
            tag: 'NOVÁ',
        });
        expect(facade?.methods.find((m) => m.name === 'create')).toMatchObject({
            status: 'changed',
            tag: 'ZMĚNA',
        });
        const archiveMethod = facade?.methods.find((m) => m.name === 'archive');
        expect(archiveMethod).toBeDefined();
        expect(archiveMethod?.status === undefined || archiveMethod?.status === 'unchanged').toBe(
            true,
        );

        const invoice = byId.get('App.Billing.InvoiceService');
        expect(invoice).toBeDefined();
        expect(invoice?.status).toBe('new');
        expect(invoice?.methods.find((m) => m.name === 'issue')).toMatchObject({
            status: 'new',
            tag: 'NOVÁ',
        });

        const legacy = byId.get('App.Legacy.LegacyHelper');
        expect(legacy).toBeDefined();
        expect(legacy?.status).toBe('removed');
        expect(legacy?.methods.find((m) => m.name === 'cleanup')).toMatchObject({
            status: 'removed',
            tag: 'ODEBRÁNA',
        });

        const auditCaller = byId.get('App.Audit.AuditCaller');
        const orderRepo = byId.get('App.Order.OrderRepository');
        expect(auditCaller?.status).toBe('unchanged');
        expect(orderRepo?.status).toBe('unchanged');
        expect(byId.has('App.Unrelated.MetricsService')).toBe(false);

        // Call edge from unchanged AuditCaller to OrderFacade.create existed in HEAD -> not marked new
        const auditCallEdge = diagram.edges.find(
            (e) =>
                e.from.nodeId === 'App.Audit.AuditCaller' &&
                e.from.memberId === 'record' &&
                e.to.nodeId === 'App.Order.OrderFacade' &&
                e.to.memberId === 'create',
        );
        expect(auditCallEdge).toBeDefined();
        expect(auditCallEdge?.status === undefined || auditCallEdge?.status === 'unchanged').toBe(
            true,
        );

        // New call edge from OrderFacade.cancel and InvoiceService.issue -> OrderRepository.save are marked new
        const cancelCallEdge = diagram.edges.find(
            (e) =>
                e.from.nodeId === 'App.Order.OrderFacade' &&
                e.from.memberId === 'cancel' &&
                e.to.nodeId === 'App.Order.OrderRepository' &&
                e.to.memberId === 'save',
        );
        expect(cancelCallEdge?.status).toBe('new');

        const invoiceCallEdge = diagram.edges.find(
            (e) =>
                e.from.nodeId === 'App.Billing.InvoiceService' &&
                e.from.memberId === 'issue' &&
                e.to.nodeId === 'App.Order.OrderRepository' &&
                e.to.memberId === 'save',
        );
        expect(invoiceCallEdge?.status).toBe('new');

        expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
        expect(parseDiagram(serializeDiagram(diagram))).toEqual(diagram);

        // Restricting paths to src/Order excludes InvoiceService, LegacyHelper, AND AuditCaller context scan
        const scopedDiagram = await generateDiffDiagram({
            repoDir,
            diffRef: 'HEAD',
            paths: ['src/Order'],
            langs: ['php'],
            contextDepth: 1,
        });
        const scopedIds = scopedDiagram.classes.map((c) => c.id).sort();
        expect(scopedIds).toEqual(['App.Order.OrderFacade', 'App.Order.OrderRepository']);
    });

    it('supports <base>..<head> commit ranges, removed methods on modified classes, and contextDepth: 0', async () => {
        const repoDir = initTempRepo();

        writeRepoFile(
            repoDir,
            'src/Store.php',
            `<?php
namespace App;

class Store
{
    public function persist(string $v): void {}
}
`,
        );
        writeRepoFile(
            repoDir,
            'src/Runner.php',
            `<?php
namespace App;

class Runner
{
    public function __construct(private readonly Store $store) {}

    public function run(): void {}

    public function obsolete(): void {}
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'c1']);
        const c1 = git(repoDir, ['rev-parse', 'HEAD']).trim();

        // Commit c2: remove obsolete(), make run() call store->persist()
        writeRepoFile(
            repoDir,
            'src/Runner.php',
            `<?php
namespace App;

class Runner
{
    public function __construct(private readonly Store $store) {}

    public function run(): void
    {
        $this->store->persist('ok');
    }
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'c2']);
        const c2 = git(repoDir, ['rev-parse', 'HEAD']).trim();

        // Commit c3 + dirty working tree should NOT leak into c1..c2 diff
        writeRepoFile(
            repoDir,
            'src/Extra.php',
            `<?php
namespace App;

class Extra {}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'c3']);

        const diffRange = await generateDiffDiagram({
            repoDir,
            diffRef: `${c1}..${c2}`,
            langs: ['php'],
            contextDepth: 1,
        });

        const ids = diffRange.classes.map((c) => c.id).sort();
        expect(ids).toEqual(['App.Runner', 'App.Store']);

        const runner = diffRange.classes.find((c) => c.id === 'App.Runner');
        expect(runner?.status).toBe('changed');
        expect(runner?.methods.find((m) => m.name === 'run')).toMatchObject({
            status: 'changed',
            tag: 'ZMĚNA',
        });
        expect(runner?.methods.find((m) => m.name === 'obsolete')).toMatchObject({
            status: 'removed',
            tag: 'ODEBRÁNA',
        });

        const newCallEdge = diffRange.edges.find(
            (e) =>
                e.from.nodeId === 'App.Runner' &&
                e.from.memberId === 'run' &&
                e.to.nodeId === 'App.Store' &&
                e.to.memberId === 'persist',
        );
        expect(newCallEdge?.status).toBe('new');

        // contextDepth: 0 omits unchanged neighbor App.Store
        const zeroDepth = await generateDiffDiagram({
            repoDir,
            diffRef: `${c1}..${c2}`,
            langs: ['php'],
            contextDepth: 0,
        });
        expect(zeroDepth.classes.map((c) => c.id)).toEqual(['App.Runner']);
    });

    it('analyzes TypeScript diffs and ignores node_modules, dist, vendor, build, .superpowers', async () => {
        const repoDir = initTempRepo();

        writeRepoFile(
            repoDir,
            'src/repo/UserRepo.ts',
            `export interface UserRepo {
  findById(id: string): string;
}
`,
        );
        writeRepoFile(
            repoDir,
            'src/service/UserService.ts',
            `import type { UserRepo } from '../repo/UserRepo.js';

export class UserService {
  constructor(private readonly repo: UserRepo) {}

  getName(id: string): string {
    return this.repo.findById(id);
  }
}
`,
        );
        writeRepoFile(
            repoDir,
            'src/old/OldMapper.ts',
            `export class OldMapper {
  map(x: string): string {
    return x;
  }
}
`,
        );
        writeRepoFile(
            repoDir,
            'node_modules/fake/Ignored.ts',
            `export class Ignored {
  ping(): void {}
}
`,
        );
        git(repoDir, ['add', '-f', 'node_modules/fake/Ignored.ts']);
        git(repoDir, ['add', 'src']);
        git(repoDir, ['commit', '-m', 'ts base']);

        writeRepoFile(
            repoDir,
            'src/service/UserService.ts',
            `import type { UserRepo } from '../repo/UserRepo.js';

export class UserService {
  constructor(private readonly repo: UserRepo) {}

  getName(id: string): string {
    return this.repo.findById(id).trim();
  }

  rename(id: string, name: string): void {
    void id;
    void name;
  }
}
`,
        );
        fs.unlinkSync(path.join(repoDir, 'src/old/OldMapper.ts'));
        writeRepoFile(
            repoDir,
            'src/notify/EmailSender.ts',
            `export class EmailSender {
  send(to: string): void {
    void to;
  }
}
`,
        );
        writeRepoFile(
            repoDir,
            'dist/Compiled.ts',
            `export class Compiled {}
`,
        );
        writeRepoFile(
            repoDir,
            'node_modules/fake/Ignored.ts',
            `export class Ignored {
  ping(): void {
    console.log('changed');
  }
}
`,
        );

        const diagram = await generateDiffDiagram({
            repoDir,
            diffRef: 'HEAD',
            langs: ['ts'],
            contextDepth: 1,
        });

        const byId = new Map(diagram.classes.map((c) => [c.id, c]));
        expect(byId.get('src.service.UserService')?.status).toBe('changed');
        expect(
            byId.get('src.service.UserService')?.methods.find((m) => m.name === 'getName'),
        ).toMatchObject({
            status: 'changed',
            tag: 'ZMĚNA',
        });
        expect(
            byId.get('src.service.UserService')?.methods.find((m) => m.name === 'rename'),
        ).toMatchObject({
            status: 'new',
            tag: 'NOVÁ',
        });
        expect(byId.get('src.notify.EmailSender')?.status).toBe('new');
        expect(byId.get('src.old.OldMapper')?.status).toBe('removed');
        expect(byId.get('src.repo.UserRepo')?.status).toBe('unchanged');

        expect(diagram.classes.some((c) => c.title === 'Ignored' || c.title === 'Compiled')).toBe(
            false,
        );
        expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
    });

    it('returns an empty valid diagram when nothing in scope changed', async () => {
        const repoDir = initTempRepo();
        writeRepoFile(
            repoDir,
            'src/Stable.ts',
            `export class Stable {
  ok(): boolean { return true; }
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'stable']);

        const diagram = await generateDiffDiagram({
            repoDir,
            diffRef: 'HEAD',
            langs: ['ts'],
            contextDepth: 1,
        });

        expect(diagram.classes).toEqual([]);
        expect(diagram.edges).toEqual([]);
        expect(validateDiagram(diagram).filter((i) => i.severity === 'error')).toEqual([]);
    });

    it('supports <base>...<head> merge-base diff without reporting base-branch-only additions as removed', async () => {
        const repoDir = initTempRepo();

        writeRepoFile(
            repoDir,
            'src/Shared.php',
            `<?php
namespace App;

class Shared
{
    public function ping(): void {}
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'ancestor']);
        const mainBranch = git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();

        git(repoDir, ['checkout', '-b', 'feature']);
        writeRepoFile(
            repoDir,
            'src/FeatureService.php',
            `<?php
namespace App;

class FeatureService
{
    public function __construct(private readonly Shared $shared) {}

    public function handle(): void
    {
        $this->shared->ping();
    }
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'feature work']);

        git(repoDir, ['checkout', mainBranch]);
        writeRepoFile(
            repoDir,
            'src/MainOnly.php',
            `<?php
namespace App;

class MainOnly
{
    public function noop(): void {}
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'main diverges']);

        const diagram = await generateDiffDiagram({
            repoDir,
            diffRef: `${mainBranch}...feature`,
            langs: ['php'],
            contextDepth: 1,
        });

        const ids = diagram.classes.map((c) => c.id).sort();
        expect(ids).toEqual(['App.FeatureService', 'App.Shared']);
        expect(diagram.classes.find((c) => c.id === 'App.FeatureService')?.status).toBe('new');
        expect(diagram.classes.find((c) => c.id === 'App.Shared')?.status).toBe('unchanged');
    });

    it('marks classes as changed when only implements/extends/use relationships change without property or method changes', async () => {
        const repoDir = initTempRepo();

        writeRepoFile(
            repoDir,
            'src/Contracts.php',
            `<?php
namespace App;

interface Auditable {}

trait Timestampable {}
`,
        );
        writeRepoFile(
            repoDir,
            'src/BaseEntity.php',
            `<?php
namespace App;

class BaseEntity {}
`,
        );
        writeRepoFile(
            repoDir,
            'src/OrderModel.php',
            `<?php
namespace App;

class OrderModel
{
    public function getId(): int
    {
        return 1;
    }
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'base relations']);

        // Add extends, implements, and trait use without changing props or methods
        writeRepoFile(
            repoDir,
            'src/OrderModel.php',
            `<?php
namespace App;

class OrderModel extends BaseEntity implements Auditable
{
    use Timestampable;

    public function getId(): int
    {
        return 1;
    }
}
`,
        );

        const diagram = await generateDiffDiagram({
            repoDir,
            diffRef: 'HEAD',
            langs: ['php'],
            contextDepth: 1,
        });

        const model = diagram.classes.find((c) => c.id === 'App.OrderModel');
        expect(model).toBeDefined();
        expect(model?.status).toBe('changed');
        expect(model?.methods.find((m) => m.name === 'getId')?.status).toBeUndefined();

        const relKinds = diagram.edges
            .filter((e) => e.from.nodeId === 'App.OrderModel')
            .map((e) => `${e.kind}:${e.to.nodeId}:${e.status}`)
            .sort();
        expect(relKinds).toEqual([
            'extends:App.BaseEntity:new',
            'implements:App.Auditable:new',
            'uses:App.Timestampable:new',
        ]);
    });

    it('reads multi-byte UTF-8 blobs via cat-file --batch and ignores git symlinks (120000)', async () => {
        const repoDir = initTempRepo();

        writeRepoFile(
            repoDir,
            'src/Alpha.php',
            `<?php
namespace App;

// Příliš žluťoučký kůň úpěl ďábelské ódy
class Alpha
{
    public function label(): string
    {
        return 'Český název č. 1';
    }
}
`,
        );
        writeRepoFile(
            repoDir,
            'src/Beta.php',
            `<?php
namespace App;

class Beta
{
    public function ping(): void {}
}
`,
        );
        fs.symlinkSync('Alpha.php', path.join(repoDir, 'src/Alias.php'));
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'c1 with utf8 and symlink']);
        const c1 = git(repoDir, ['rev-parse', 'HEAD']).trim();

        writeRepoFile(
            repoDir,
            'src/Beta.php',
            `<?php
namespace App;

class Beta
{
    public function ping(): void
    {
        // Žluťoučký update
    }
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'c2']);
        const c2 = git(repoDir, ['rev-parse', 'HEAD']).trim();

        const diagram = await generateDiffDiagram({
            repoDir,
            diffRef: `${c1}..${c2}`,
            langs: ['php'],
            contextDepth: 0,
        });

        expect(diagram.classes.map((c) => c.id)).toEqual(['App.Beta']);
        expect(diagram.classes[0]?.status).toBe('changed');
    });

    it('throws a clear Error when diff scope paths resolve outside the repository root', async () => {
        const repoDir = initTempRepo();
        const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dratogram-outside-'));
        tempDirs.push(outsideDir);

        writeRepoFile(repoDir, 'src/Core.ts', 'export class Core {}\n');
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'init']);

        await expect(
            generateDiffDiagram({
                repoDir,
                diffRef: 'HEAD',
                paths: ['../outside'],
                langs: ['ts'],
                contextDepth: 1,
            }),
        ).rejects.toThrow(/outside repository/i);

        await expect(
            generateDiffDiagram({
                repoDir,
                diffRef: 'HEAD',
                paths: ['.', outsideDir],
                langs: ['ts'],
                contextDepth: 1,
            }),
        ).rejects.toThrow(/outside repository/i);
    });
});
