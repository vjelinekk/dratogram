import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseDiagram } from '../../src/core/dsl/parser.js';
import { validateDiagramAst } from '../../src/core/dsl/validateAst.js';
import type { Diagram } from '../../src/core/model/types.js';
import { validateDiagram } from '../../src/node/fsAssets.js';

const tempDirs: string[] = [];

function createTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dratogram-validator-'));
    tempDirs.push(dir);
    return dir;
}

function writeFixture(root: string, relPath: string, content: string): void {
    const full = path.join(root, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

describe('validateDiagram', () => {
    it('returns no issues for valid classes and pages diagrams', () => {
        const classDiagram = parseDiagram(`
      Diagram classes "Orders"
      Class App.Order.OrderFacade [kind: service, status: changed] {
        + createOrder(id: int): void [status: new]
        + find(q: string): Order
        + find(q: string, limit: int): Order[] [id: findWithLimit]
      }
      Interface OrderRepository {
        + save(): void
      }
      App.Order.OrderFacade.createOrder -> OrderRepository.save : "saves"
      App.Order.OrderFacade.findWithLimit -> OrderRepository : "queries"
      Group core "Core" {
        App.Order.OrderFacade
        OrderRepository
      }
      Note legend "Legend" {
        "Note text"
      }
    `);
        expect(validateDiagram(classDiagram)).toEqual([]);

        const pageDiagram = parseDiagram(`
      Diagram pages "Flow"
      Page p_list "List" [route: "/orders"] {
        html: "<h1>List</h1>"
      }
      Page p_detail "Detail" [route: "/orders/:id"] {
        html: "<h1>Detail</h1>"
      }
      p_list -> p_detail : "click"
    `);
        expect(validateDiagram(pageDiagram)).toEqual([]);
    });

    it('reports errors on duplicate class, page, group, note, and method IDs', () => {
        const dupClasses = parseDiagram(`
      Diagram classes "Dup"
      Class OrderFacade
      Class OrderFacade
      Class Helper {
        + run(): void
        + run(): void
      }
      Group g1 "G1" { OrderFacade }
      Group g1 "G1 dup" { Helper }
      Note Helper "Collides with class" { "hi" }
      Note n1 "N1" { "a" }
      Note n1 "N1 dup" { "b" }
    `);
        const classIssues = validateDiagram(dupClasses);
        const errors = classIssues.filter((i) => i.severity === 'error');
        expect(errors.length).toBeGreaterThanOrEqual(5);
        expect(errors.some((e) => e.message.includes('OrderFacade'))).toBe(true);
        expect(errors.some((e) => e.message.includes('run'))).toBe(true);
        expect(errors.some((e) => e.message.includes('g1'))).toBe(true);
        expect(errors.some((e) => e.message.includes('Helper'))).toBe(true);
        expect(errors.some((e) => e.message.includes('n1'))).toBe(true);

        const dupPages = parseDiagram(`
      Diagram pages "DupPages"
      Page p1 "One" { html: "<p>1</p>" }
      Page p1 "Two" { html: "<p>2</p>" }
    `);
        const pageIssues = validateDiagram(dupPages);
        expect(pageIssues).toHaveLength(1);
        expect(pageIssues[0].severity).toBe('error');
        expect(pageIssues[0].message).toContain('p1');
    });

    it('reports errors when edges reference nonexistent nodes or nonexistent methods', () => {
        const dg = parseDiagram(`
      Diagram classes "BadEdges"
      Class OrderFacade {
        + createOrder(): void
      }
      OrderFacade.missing -> OrderFacade.createOrder
      OrderFacade.createOrder -> GhostNode.save
      MissingNode -> OrderFacade
    `);
        const issues = validateDiagram(dg);
        expect(issues.every((i) => i.severity === 'error')).toBe(true);
        expect(issues).toHaveLength(3);
        expect(issues.some((i) => i.message.includes('OrderFacade.missing'))).toBe(true);
        expect(issues.some((i) => i.message.includes('GhostNode'))).toBe(true);
        expect(issues.some((i) => i.message.includes('MissingNode'))).toBe(true);
    });

    it('reports errors when a pages diagram edge references a member endpoint', () => {
        const dg = parseDiagram(`
      Diagram pages "PageMemberEdge"
      Page p_list "List" { html: "<button>Open</button>" }
      Page p_detail "Detail" { html: "<h1>Detail</h1>" }
      p_list.btn -> p_detail
      p_list -> p_detail.header
    `);
        const issues = validateDiagram(dg);
        expect(issues).toHaveLength(2);
        expect(issues.every((i) => i.severity === 'error')).toBe(true);
        expect(issues[0].message).toContain('p_list.btn');
        expect(issues[1].message).toContain('p_detail.header');
    });

    it('reports an error when a group references an unknown node ID', () => {
        const dg = parseDiagram(`
      Diagram classes "BadGroup"
      Class OrderFacade
      Group main "Main" {
        OrderFacade
        DoesNotExist
      }
    `);
        const issues = validateDiagram(dg);
        expect(issues).toHaveLength(1);
        expect(issues[0].severity).toBe('error');
        expect(issues[0].message).toContain('DoesNotExist');
    });

    it('reports an error when a page has no preview source', () => {
        const dg = parseDiagram(`
      Diagram pages "MissingSource"
      Page p_empty "Empty"
    `);
        const issues = validateDiagram(dg);
        expect(issues).toHaveLength(1);
        expect(issues[0].severity).toBe('error');
        expect(issues[0].message).toContain('p_empty');

        const programmatic = {
            kind: 'pages',
            title: 'Missing',
            classes: [],
            pages: [
                {
                    id: 'p_missing',
                    title: 'Missing',
                    status: 'unchanged',
                    viewport: 'desktop',
                    source: undefined as unknown as Diagram['pages'][number]['source'],
                },
            ],
            edges: [],
            groups: [],
            notes: [],
        } satisfies Diagram;
        expect(validateDiagram(programmatic)[0].severity).toBe('error');
    });

    it('validates src, image, and transitive CSS/image references when baseDir is provided', () => {
        const baseDir = createTempDir();
        writeFixture(
            baseDir,
            'mockups/list.html',
            `<!doctype html>
      <html>
        <head>
          <!-- <link rel="stylesheet" href="./commented-out.css"> -->
          <link rel="stylesheet" href="../styles/app.css?v=1">
          <link rel="stylesheet" href="https://cdn.example.com/reset.css">
          <style>
            .hero { background-image: url("../img/hero.png#top"); }
            .ext { background-image: url("http://cdn.example.com/bg.jpg"); }
          </style>
        </head>
        <body>
          <img src="../img/logo.svg" alt="logo">
          <img src="data:image/png;base64,AAAA" alt="inline">
        </body>
      </html>`,
        );
        writeFixture(
            baseDir,
            'styles/app.css',
            `/* @import "./ignored.css"; */
      @import "./tokens.css";
      .icon { background: url("../img/icon.png"); }`,
        );
        writeFixture(baseDir, 'styles/tokens.css', `:root { --fg: #111; }`);
        writeFixture(baseDir, 'img/hero.png', 'png');
        writeFixture(baseDir, 'img/logo.svg', '<svg></svg>');
        writeFixture(baseDir, 'img/icon.png', 'png');
        writeFixture(baseDir, 'screenshots/ok.png', 'png');

        const validWithExternalWarnings = parseDiagram(`
      Diagram pages "Assets"
      Page p_list "List" { src: "./mockups/list.html" }
      Page p_img "Img" { image: "./screenshots/ok.png" }
      Page p_inline "Inline" {
        html: '''
          <img src="https://example.com/banner.png">
          <img src="./img/logo.svg">
        '''
      }
    `);

        const issues = validateDiagram(validWithExternalWarnings, { baseDir });
        expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
        const warnings = issues.filter((i) => i.severity === 'warning');
        expect(warnings).toHaveLength(3);
        expect(warnings.some((w) => w.message.includes('https://cdn.example.com/reset.css'))).toBe(
            true,
        );
        expect(warnings.some((w) => w.message.includes('http://cdn.example.com/bg.jpg'))).toBe(
            true,
        );
        expect(warnings.some((w) => w.message.includes('https://example.com/banner.png'))).toBe(
            true,
        );
    });

    it('reports errors for missing src, image, and transitive local CSS/image assets', () => {
        const baseDir = createTempDir();
        writeFixture(
            baseDir,
            'pages/broken.html',
            `<link rel="stylesheet" href="./styles/main.css">
       <img src="./missing-img.png">`,
        );
        writeFixture(
            baseDir,
            'pages/styles/main.css',
            `@import "./missing-tokens.css";
       .bg { background: url("../fonts/missing.woff2"); }`,
        );

        const dg = parseDiagram(`
      Diagram pages "BrokenAssets"
      Page p_missing_src "Missing Src" { src: "./pages/nope.html" }
      Page p_missing_img "Missing Img" { image: "./screenshots/nope.png" }
      Page p_broken_refs "Broken Refs" { src: "./pages/broken.html" }
      Page p_inline_missing "Inline Missing" {
        html: '<link href="./no.css" rel="stylesheet"><img src="./no.png">'
      }
    `);

        const issues = validateDiagram(dg, { baseDir });
        const errors = issues.filter((i) => i.severity === 'error');
        expect(errors.length).toBeGreaterThanOrEqual(7);
        expect(errors.some((e) => e.message.includes('nope.html'))).toBe(true);
        expect(errors.some((e) => e.message.includes('nope.png'))).toBe(true);
        expect(errors.some((e) => e.message.includes('missing-img.png'))).toBe(true);
        expect(errors.some((e) => e.message.includes('missing-tokens.css'))).toBe(true);
        expect(errors.some((e) => e.message.includes('missing.woff2'))).toBe(true);
        expect(errors.some((e) => e.message.includes('no.css'))).toBe(true);
        expect(errors.some((e) => e.message.includes('no.png'))).toBe(true);
    });

    it('handles cyclic CSS @import rules without infinite recursion', () => {
        const baseDir = createTempDir();
        writeFixture(baseDir, 'a.css', '@import "./b.css";');
        writeFixture(baseDir, 'b.css', '@import "./a.css"; .x { color: red; }');
        const dg = parseDiagram(`
      Diagram pages "Cycle"
      Page p1 "P1" {
        html: '<link rel="stylesheet" href="./a.css">'
      }
    `);
        expect(validateDiagram(dg, { baseDir })).toEqual([]);
    });

    it('aligns data: image URIs, external src vs image URLs, root-relative /... resolution, and data-* attributes', () => {
        const baseDir = createTempDir();
        writeFixture(baseDir, 'shared.css', '.ok { background: url("/img/bg.png"); }');
        writeFixture(baseDir, 'img/bg.png', 'png');
        writeFixture(
            baseDir,
            'mockups/page.html',
            `<!doctype html>
      <html>
        <head><link rel="stylesheet" href="/shared.css"></head>
        <body>
          <div data-style="background: url(./nope-style.png)" style="background: url('/img/bg.png')"></div>
          <img data-src="./nope-src.png" src="/img/bg.png" alt="ok">
        </body>
      </html>`,
        );

        const alignedDg = parseDiagram(`
      Diagram pages "Aligned"
      Page p_local "Local" { src: "./mockups/page.html" }
      Page p_data_img "Data URI" { image: "data:image/png;base64,AAAA" }
      Page p_ext_img "External Image" { image: "https://cdn.example.com/shot.png" }
    `);
        const alignedIssues = validateDiagram(alignedDg, { baseDir });
        expect(alignedIssues.filter((i) => i.severity === 'error')).toEqual([]);
        const alignedWarnings = alignedIssues.filter((i) => i.severity === 'warning');
        expect(alignedWarnings).toHaveLength(1);
        expect(alignedWarnings[0].message).toContain('https://cdn.example.com/shot.png');

        const badDg = parseDiagram(`
      Diagram pages "ExternalSrcAndEscape"
      Page p_ext_src "External Src" { src: "https://example.com/live.html" }
      Page p_escape "Escaping Ref" {
        html: '<link rel="stylesheet" href="/../../outside.css">'
      }
    `);
        const badIssues = validateDiagram(badDg, { baseDir });
        const badErrors = badIssues.filter((i) => i.severity === 'error');
        expect(badErrors).toHaveLength(2);
        expect(badErrors.some((e) => e.message.includes('https://example.com/live.html'))).toBe(
            true,
        );
        expect(badErrors.some((e) => e.message.includes('/../../outside.css'))).toBe(true);
    });

    it('validates duplicate layer IDs and unknown node layer references', () => {
        const badLayers = parseDiagram(`
      Diagram classes "Layers"
      Layers {
        presenter "Presentery"
        presenter "Duplicitní"
      }
      Class OrderPresenter [layer: presenter]
      Class OrderFacade [layer: missing_layer]
    `);
        const issues = validateDiagram(badLayers);
        expect(issues.some((i) => i.code === 'duplicate-layer-id')).toBe(true);
        expect(
            issues.some((i) => i.code === 'unknown-layer' && i.message.includes('missing_layer')),
        ).toBe(true);
    });

    it('validates pure AST rules via validateDiagramAst including wrong-diagram-node and inline external URLs', () => {
        const wrongNode = parseDiagram(`
      Diagram classes "Mixed"
      Page p1 "P1" { html: "<p>Hi</p>" }
    `);
        const wrongIssues = validateDiagramAst(wrongNode);
        expect(wrongIssues).toHaveLength(1);
        expect(wrongIssues[0].code).toBe('wrong-diagram-node');

        const inlineExternal = parseDiagram(`
      Diagram pages "Inline"
      Page p1 "P1" {
        html: '<img src="https://cdn.example.com/a.png"><img src="./local.png">'
      }
    `);
        const astIssues = validateDiagramAst(inlineExternal);
        expect(astIssues).toHaveLength(1);
        expect(astIssues[0].severity).toBe('warning');
        expect(astIssues[0].code).toBe('external-url');
    });
});
