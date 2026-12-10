import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/args.js';
import { runBuild } from '../../src/cli/build.js';
import { runGenerate } from '../../src/cli/generate.js';
import { runValidate } from '../../src/cli/validate.js';
import { parseDiagram } from '../../src/core/dsl/parser.js';
import type { ViewerPayload } from '../../src/node/htmlBuilder.js';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'dratogram-cli-'): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

function writeText(filePath: string, content: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
}

function createCaptureStreams() {
    let out = '';
    let err = '';
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    stdout.on('data', (chunk) => {
        out += String(chunk);
    });
    stderr.on('data', (chunk) => {
        err += String(chunk);
    });
    return {
        stdout,
        stderr,
        getStdout: () => out,
        getStderr: () => err,
    };
}

function git(cwd: string, args: string[]): string {
    return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

describe('dratogram CLI commands', () => {
    it('validate exits 0 on valid .dg, exits 1 with line:col on syntax error, and warns (exit 0) on external https:// URL', async () => {
        const dir = makeTempDir();

        const validDg = path.join(dir, 'valid.dg');
        writeText(
            path.join(dir, 'mockups/home.html'),
            '<!doctype html><html><body><h1>Home</h1></body></html>',
        );
        writeText(
            validDg,
            `Diagram pages "Valid Pages"

Page home "Domů" [route: "/", status: unchanged] {
  src: "./mockups/home.html"
}
`,
        );

        const ioValid = createCaptureStreams();
        const validCode = await runValidate({
            filePath: validDg,
            stdout: ioValid.stdout,
            stderr: ioValid.stderr,
        });
        expect(validCode).toBe(0);
        expect(ioValid.getStderr()).toBe('');

        const invalidDg = path.join(dir, 'invalid.dg');
        writeText(
            invalidDg,
            `Diagram classes "Broken"
Class Foo {
  + bar( : void
}
`,
        );
        const ioInvalid = createCaptureStreams();
        const invalidCode = await runValidate({
            filePath: invalidDg,
            stdout: ioInvalid.stdout,
            stderr: ioInvalid.stderr,
        });
        expect(invalidCode).toBe(1);
        expect(ioInvalid.getStderr()).toMatch(/\b\d+:\d+\b/);

        const externalUrlDg = path.join(dir, 'external.dg');
        writeText(
            externalUrlDg,
            `Diagram pages "External URL Warning"

Page cdn "External" [route: "/ext"] {
  html: '''<link rel="stylesheet" href="https://cdn.example.com/app.css"><div>Hi</div>'''
}
`,
        );
        const ioWarn = createCaptureStreams();
        const warnCode = await runValidate({
            filePath: externalUrlDg,
            stdout: ioWarn.stdout,
            stderr: ioWarn.stderr,
        });
        expect(warnCode).toBe(0);
        expect(ioWarn.getStderr()).toContain('https://cdn.example.com/app.css');
    });

    it('generate writes .dg from paths and --diff without touching pre-existing .dg.layout.json (Review Focus #5)', async () => {
        const repoDir = makeTempDir('dratogram-cli-gen-');
        git(repoDir, ['init']);
        git(repoDir, ['config', 'user.email', 'test@dratogram.local']);
        git(repoDir, ['config', 'user.name', 'Test Runner']);
        git(repoDir, ['config', 'commit.gpgsign', 'false']);

        writeText(
            path.join(repoDir, 'src/OrderRepo.ts'),
            `export interface OrderRepo {\n  save(id: string): void;\n}\n`,
        );
        writeText(
            path.join(repoDir, 'src/OrderService.ts'),
            `import type { OrderRepo } from './OrderRepo.js';
export class OrderService {
  constructor(private readonly repo: OrderRepo) {}
  place(id: string): void {
    this.repo.save(id);
  }
}
`,
        );
        git(repoDir, ['add', '.']);
        git(repoDir, ['commit', '-m', 'init']);

        // Modify OrderService in working tree
        writeText(
            path.join(repoDir, 'src/OrderService.ts'),
            `import type { OrderRepo } from './OrderRepo.js';
export class OrderService {
  constructor(private readonly repo: OrderRepo) {}
  place(id: string): void {
    this.repo.save(id.trim());
  }
  cancel(id: string): void {
    void id;
  }
}
`,
        );

        const outDg = path.join(repoDir, 'docs/arch.dg');
        const layoutPath = `${outDg}.layout.json`;
        const customLayoutBytes = `{
  "version": "1.0",
  "darkMode": false,
  "showGrid": true,
  "currentView": "default",
  "views": {
    "default": {
      "label": "Výchozí",
      "detailLevel": "all",
      "edgeMode": "all",
      "viewport": { "x": 12, "y": 34, "zoom": 1.1 },
      "nodes": {
        "src.OrderService": { "x": 910, "y": 420 }
      },
      "notes": {},
      "groups": {},
      "edges": {},
      "hiddenNodes": []
    }
  }
}
`;
        writeText(layoutPath, customLayoutBytes);

        // 1. Directory generate
        const ioGen = createCaptureStreams();
        const genCode = await runGenerate({
            paths: ['src'],
            outPath: outDg,
            langs: ['ts'],
            cwd: repoDir,
            stdout: ioGen.stdout,
            stderr: ioGen.stderr,
        });
        expect(genCode).toBe(0);
        expect(fs.existsSync(outDg)).toBe(true);
        expect(fs.readFileSync(layoutPath, 'utf8')).toBe(customLayoutBytes);

        const parsedGen = parseDiagram(fs.readFileSync(outDg, 'utf8'));
        expect(parsedGen.classes.some((c) => c.title === 'OrderService')).toBe(true);

        // 2. --diff generate + --build
        const ioDiff = createCaptureStreams();
        const diffCode = await runGenerate({
            outPath: outDg,
            langs: ['ts'],
            diffRef: 'HEAD',
            contextDepth: 1,
            build: true,
            cwd: repoDir,
            stdout: ioDiff.stdout,
            stderr: ioDiff.stderr,
        });
        expect(diffCode).toBe(0);
        expect(fs.readFileSync(layoutPath, 'utf8')).toBe(customLayoutBytes);

        const parsedDiff = parseDiagram(fs.readFileSync(outDg, 'utf8'));
        const svc = parsedDiff.classes.find((c) => c.title === 'OrderService');
        expect(svc?.status).toBe('changed');
        expect(svc?.methods.find((m) => m.name === 'cancel')?.status).toBe('new');

        // 3. Out-of-repo path in --diff mode must fail instead of widening to full repo
        const outsideDir = makeTempDir('dratogram-outside-');
        const ioOut = createCaptureStreams();
        const outErrCode = await runGenerate({
            paths: [outsideDir],
            outPath: outDg,
            langs: ['ts'],
            diffRef: 'HEAD',
            contextDepth: 1,
            cwd: repoDir,
            stdout: ioOut.stdout,
            stderr: ioOut.stderr,
        });
        expect(outErrCode).toBe(1);
        expect(ioOut.getStderr()).toMatch(/outside git repository/i);

        const builtHtmlPath = path.join(repoDir, 'docs/arch.html');
        expect(fs.existsSync(builtHtmlPath)).toBe(true);
        const builtHtml = fs.readFileSync(builtHtmlPath, 'utf8');
        const match = builtHtml.match(
            /<script id="dratogram-data" type="application\/json">([\s\S]*?)<\/script>/,
        );
        expect(match).not.toBeNull();
        const payload = JSON.parse(match![1]) as ViewerPayload;
        expect(payload.layout.views.default.nodes['src.OrderService']).toEqual({ x: 910, y: 420 });
    });

    it('build produces a standalone .html with inlined page assets, embedded JSON payload, and preserved layout positions', async () => {
        const dir = makeTempDir('dratogram-cli-build-');

        const png1x1 = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            'base64',
        );
        fs.mkdirSync(path.join(dir, 'mockups'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'mockups/logo.png'), png1x1);
        writeText(
            path.join(dir, 'mockups/shared.css'),
            `.banner { background-image: url('./logo.png'); color: #222; }\n`,
        );
        writeText(
            path.join(dir, 'mockups/list.html'),
            `<!doctype html><html><head><link rel="stylesheet" href="./shared.css"></head><body><div class="banner">Orders</div><img src="./logo.png"></body></html>`,
        );

        const dgPath = path.join(dir, 'orders.pages.dg');
        writeText(
            dgPath,
            `Diagram pages "Objednávky — stránky"

Page order_list "Seznam objednávek" [route: "/orders", status: unchanged] {
  src: "./mockups/list.html"
  note: "Testovací náhled."
}

Page order_detail "Detail" [route: "/orders/:id", status: new] {
  html: '''<div class="card">Detail</div>'''
}

order_list -> order_detail : "otevřít" [status: new]
`,
        );

        const layoutPath = `${dgPath}.layout.json`;
        const layoutJson = JSON.stringify(
            {
                version: '1.0',
                darkMode: false,
                showGrid: false,
                currentView: 'default',
                views: {
                    default: {
                        label: 'Výchozí',
                        detailLevel: 'all',
                        edgeMode: 'all',
                        viewport: { x: 0, y: 0, zoom: 1 },
                        nodes: {
                            order_list: { x: 640, y: 280 },
                        },
                        notes: {},
                        groups: {},
                        edges: {},
                        hiddenNodes: [],
                    },
                },
            },
            null,
            2,
        );
        writeText(layoutPath, layoutJson);

        const outHtml = path.join(dir, 'dist-out/orders.html');
        const io = createCaptureStreams();
        const result = await runBuild({
            filePath: dgPath,
            outPath: outHtml,
            stdout: io.stdout,
            stderr: io.stderr,
        });

        expect(result.exitCode).toBe(0);
        expect(result.outPath).toBe(outHtml);
        expect(fs.existsSync(outHtml)).toBe(true);
        expect(fs.readFileSync(layoutPath, 'utf8')).toBe(layoutJson);

        const html = fs.readFileSync(outHtml, 'utf8');
        expect(html).not.toContain('<!--DRATOGRAM_PAYLOAD-->');
        expect(html).toContain('<title>Objednávky — stránky</title>');

        const match = html.match(
            /<script id="dratogram-data" type="application\/json">([\s\S]*?)<\/script>/,
        );
        expect(match).not.toBeNull();
        const payload = JSON.parse(match![1]) as ViewerPayload;
        expect(payload.suggestedLayoutFilename).toBe('orders.pages.dg.layout.json');
        expect(payload.layout.darkMode).toBe(false);
        expect(payload.layout.views.default.nodes.order_list).toEqual({ x: 640, y: 280 });
        expect(payload.layout.views.default.nodes.order_detail).toBeDefined();
        expect(payload.assets.order_list.kind).toBe('html');
        expect(payload.assets.order_list.content).toContain('<style>');
        expect(payload.assets.order_list.content).toContain('data:image/png;base64,');
        expect(payload.assets.order_list.content).not.toContain('./shared.css');
    });

    it('parses CLI flags via runCli for validate, generate, and build', async () => {
        const dir = makeTempDir('dratogram-cli-parse-');
        const dgPath = path.join(dir, 'sample.dg');
        writeText(
            dgPath,
            `Diagram classes "CLI Sample"
Class Alpha {
  + run(): void
}
`,
        );

        const ioVal = createCaptureStreams();
        expect(
            await runCli(['validate', dgPath], {
                cwd: dir,
                stdout: ioVal.stdout,
                stderr: ioVal.stderr,
            }),
        ).toBe(0);

        const ioBuild = createCaptureStreams();
        expect(
            await runCli(['build', dgPath], {
                cwd: dir,
                stdout: ioBuild.stdout,
                stderr: ioBuild.stderr,
            }),
        ).toBe(0);
        expect(fs.existsSync(path.join(dir, 'sample.html'))).toBe(true);

        const ioErr = createCaptureStreams();
        expect(
            await runCli(['unknown-cmd'], { cwd: dir, stdout: ioErr.stdout, stderr: ioErr.stderr }),
        ).toBe(1);

        const outDg = path.join(dir, 'gen/out.dg');
        writeText(
            path.join(dir, 'src/Item.ts'),
            'export class Item {\n  id(): string { return "1"; }\n}\n',
        );
        const ioGen = createCaptureStreams();
        expect(
            await runCli(['generate', 'src', '-o', outDg, '--lang', 'ts', '--context-depth', '1'], {
                cwd: dir,
                stdout: ioGen.stdout,
                stderr: ioGen.stderr,
            }),
        ).toBe(0);
        expect(fs.existsSync(outDg)).toBe(true);

        const ioBadLang = createCaptureStreams();
        expect(
            await runCli(['generate', 'src', '-o', outDg, '--lang', 'rust'], {
                cwd: dir,
                stdout: ioBadLang.stdout,
                stderr: ioBadLang.stderr,
            }),
        ).toBe(1);

        const ioMissingOut = createCaptureStreams();
        expect(
            await runCli(['generate', 'src'], {
                cwd: dir,
                stdout: ioMissingOut.stdout,
                stderr: ioMissingOut.stderr,
            }),
        ).toBe(1);
    });

    it('validates and builds both committed example diagrams cleanly', async () => {
        const tmpOut = makeTempDir('dratogram-examples-');
        const repoRoot = process.cwd();
        const examples = ['examples/orders.classes.dg', 'examples/orders.pages.dg'];

        for (const rel of examples) {
            const dgPath = path.join(repoRoot, rel);
            const ioVal = createCaptureStreams();
            expect(
                await runValidate({ filePath: dgPath, stdout: ioVal.stdout, stderr: ioVal.stderr }),
            ).toBe(0);
            expect(ioVal.getStderr()).toBe('');

            const outHtml = path.join(tmpOut, `${path.basename(rel, '.dg')}.html`);
            const ioBuild = createCaptureStreams();
            const res = await runBuild({
                filePath: dgPath,
                outPath: outHtml,
                stdout: ioBuild.stdout,
                stderr: ioBuild.stderr,
            });
            expect(res.exitCode).toBe(0);
            const html = fs.readFileSync(outHtml, 'utf8');
            expect(html).not.toContain('<!--DRATOGRAM_PAYLOAD-->');
            expect(html).toContain('<script id="dratogram-data" type="application/json">');
        }
    });

    it('build --watch rebuilds when a watched asset changes', async () => {
        const dir = makeTempDir('dratogram-cli-watch-');
        const cssPath = path.join(dir, 'mockups/app.css');
        const htmlMockup = path.join(dir, 'mockups/page.html');
        writeText(cssPath, '.box { color: red; }\n');
        writeText(
            htmlMockup,
            '<!doctype html><html><head><link rel="stylesheet" href="./app.css"></head><body><div class="box">Watch</div></body></html>',
        );
        const dgPath = path.join(dir, 'watch.dg');
        writeText(
            dgPath,
            `Diagram pages "Watch Test"
Page main "Main" {
  src: "./mockups/page.html"
}
`,
        );

        const outHtml = path.join(dir, 'watch.html');
        let rebuildCount = 0;
        let resolveSecondBuild: (() => void) | undefined;
        const secondBuildDone = new Promise<void>((resolve) => {
            resolveSecondBuild = resolve;
        });

        const io = createCaptureStreams();
        const handle = await runBuild({
            filePath: dgPath,
            outPath: outHtml,
            watch: true,
            stdout: io.stdout,
            stderr: io.stderr,
            onBuild: () => {
                rebuildCount += 1;
                if (rebuildCount >= 2 && resolveSecondBuild) {
                    resolveSecondBuild();
                    resolveSecondBuild = undefined;
                }
            },
        });

        try {
            expect(handle.exitCode).toBe(0);
            expect(fs.readFileSync(outHtml, 'utf8')).toContain('color: red');

            writeText(cssPath, '.box { color: blue; }\n');
            await Promise.race([
                secondBuildDone,
                new Promise((_, reject) =>
                    setTimeout(
                        () => reject(new Error('Timed out waiting for watch rebuild')),
                        4000,
                    ),
                ),
            ]);

            expect(fs.readFileSync(outHtml, 'utf8')).toContain('color: blue');
        } finally {
            handle.close?.();
        }
    });

    it('non-diff generate fails fast with exit code 1 when an explicit input path does not exist', async () => {
        const dir = makeTempDir('dratogram-cli-missing-path-');
        writeText(
            path.join(dir, 'src/Valid.ts'),
            'export class Valid {\n  ok(): boolean { return true; }\n}\n',
        );
        const outDg = path.join(dir, 'out/diagram.dg');

        const ioSingle = createCaptureStreams();
        const codeSingle = await runGenerate({
            paths: ['does-not-exist'],
            outPath: outDg,
            langs: ['ts'],
            cwd: dir,
            stdout: ioSingle.stdout,
            stderr: ioSingle.stderr,
        });
        expect(codeSingle).toBe(1);
        expect(ioSingle.getStderr()).toContain('does-not-exist');
        expect(fs.existsSync(outDg)).toBe(false);

        const ioMixed = createCaptureStreams();
        const codeMixed = await runCli(
            ['generate', 'src', 'src/Missing.ts', '-o', outDg, '--lang', 'ts'],
            {
                cwd: dir,
                stdout: ioMixed.stdout,
                stderr: ioMixed.stderr,
            },
        );
        expect(codeMixed).toBe(1);
        expect(ioMixed.getStderr()).toContain('src/Missing.ts');
        expect(fs.existsSync(outDg)).toBe(false);
    });
});
