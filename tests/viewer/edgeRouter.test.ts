import { describe, expect, it } from 'vitest';
import type { Point } from '../../src/core/model/index.js';
import {
    findSegmentInsertIndex,
    resolveEdgePorts,
    routeEdgeBetweenRects,
    routeOrthogonalEdge,
} from '../../viewer/src/geometry/edgeRouter.js';
import { renderNoteMarkdown } from '../../viewer/src/geometry/markdown.js';

function assertStrictlyOrthogonal(points: Point[]): void {
    expect(points.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < points.length - 1; i += 1) {
        const a = points[i];
        const b = points[i + 1];
        const isHorizontal = a.y === b.y && a.x !== b.x;
        const isVertical = a.x === b.x && a.y !== b.y;
        expect(
            isHorizontal || isVertical,
            `Segment ${i} (${a.x},${a.y})->(${b.x},${b.y}) must be horizontal or vertical`,
        ).toBe(true);
    }
}

function distance(a: Point, b: Point): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

describe('routeOrthogonalEdge', () => {
    it('computes an orthogonal polyline from from-port to to-port across directions', () => {
        const cases: Array<{ from: Point; to: Point }> = [
            { from: { x: 260, y: 120 }, to: { x: 480, y: 240 } },
            { from: { x: 500, y: 120 }, to: { x: 200, y: 260 } },
            { from: { x: 200, y: 100 }, to: { x: 500, y: 100 } },
            { from: { x: 200, y: 100 }, to: { x: 200, y: 360 } },
            { from: { x: 200, y: 100 }, to: { x: 230, y: 360 } },
        ];

        for (const { from, to } of cases) {
            const routed = routeOrthogonalEdge(from, to, [], 0, 1);
            expect(routed.points[0]).toEqual(from);
            expect(routed.points[routed.points.length - 1]).toEqual(to);
            assertStrictlyOrthogonal(routed.points);
            expect(routed.pathD.startsWith(`M ${from.x} ${from.y}`)).toBe(true);
            expect(routed.pathD.endsWith(`L ${to.x} ${to.y}`)).toBe(true);
        }
    });

    it('offsets parallel edges (parallelCount=3) by at least 14px on mid-segments and labelPos', () => {
        const from = { x: 260, y: 120 };
        const to = { x: 540, y: 240 };

        const routes = [0, 1, 2].map((idx) => routeOrthogonalEdge(from, to, [], idx, 3));

        for (const route of routes) {
            assertStrictlyOrthogonal(route.points);
        }

        const midXs = routes.map((r) => r.points[1].x);
        expect(Math.abs(midXs[1] - midXs[0])).toBeGreaterThanOrEqual(14);
        expect(Math.abs(midXs[2] - midXs[1])).toBeGreaterThanOrEqual(14);

        expect(distance(routes[0].labelPos, routes[1].labelPos)).toBeGreaterThanOrEqual(14);
        expect(distance(routes[1].labelPos, routes[2].labelPos)).toBeGreaterThanOrEqual(14);
        expect(distance(routes[0].labelPos, routes[2].labelPos)).toBeGreaterThanOrEqual(28);
    });

    it('offsets parallel edges even when endpoints share the exact same Y coordinate', () => {
        const from = { x: 260, y: 150 };
        const to = { x: 540, y: 150 };

        const routes = [0, 1, 2].map((idx) => routeOrthogonalEdge(from, to, [], idx, 3));

        for (const route of routes) {
            assertStrictlyOrthogonal(route.points);
        }

        expect(distance(routes[0].labelPos, routes[1].labelPos)).toBeGreaterThanOrEqual(14);
        expect(distance(routes[1].labelPos, routes[2].labelPos)).toBeGreaterThanOrEqual(14);
        expect(Math.abs(routes[0].labelPos.y - routes[1].labelPos.y)).toBeGreaterThanOrEqual(14);
        expect(Math.abs(routes[1].labelPos.y - routes[2].labelPos.y)).toBeGreaterThanOrEqual(14);
    });

    it('offsets parallel edges along vertical runs by at least 14px', () => {
        const from = { x: 200, y: 100 };
        const to = { x: 230, y: 400 };

        const routes = [0, 1, 2].map((idx) => routeOrthogonalEdge(from, to, [], idx, 3));
        for (const route of routes) {
            assertStrictlyOrthogonal(route.points);
        }

        expect(distance(routes[0].labelPos, routes[1].labelPos)).toBeGreaterThanOrEqual(14);
        expect(distance(routes[1].labelPos, routes[2].labelPos)).toBeGreaterThanOrEqual(14);
    });

    it('incorporates manual bendPoints while keeping every segment orthogonal', () => {
        const from = { x: 200, y: 160 };
        const to = { x: 560, y: 160 };
        const singleBend: Point[] = [{ x: 380, y: 80 }];

        const singleRoute = routeOrthogonalEdge(from, to, singleBend, 0, 1);
        expect(singleRoute.points[0]).toEqual(from);
        expect(singleRoute.points[singleRoute.points.length - 1]).toEqual(to);
        expect(singleRoute.points).toContainEqual(singleBend[0]);
        assertStrictlyOrthogonal(singleRoute.points);

        const multiBends: Point[] = [
            { x: 320, y: 80 },
            { x: 440, y: 280 },
        ];
        const multiRoute = routeOrthogonalEdge(from, { x: 560, y: 200 }, multiBends, 0, 1);
        expect(multiRoute.points[0]).toEqual(from);
        expect(multiRoute.points[multiRoute.points.length - 1]).toEqual({ x: 560, y: 200 });
        expect(multiRoute.points).toContainEqual(multiBends[0]);
        expect(multiRoute.points).toContainEqual(multiBends[1]);
        assertStrictlyOrthogonal(multiRoute.points);
    });

    it('routes between card rects using method Y-ports and right gutter for same-side cards', () => {
        const leftRect = { x: 100, y: 100, width: 220, height: 140 };
        const rightRect = { x: 440, y: 120, width: 220, height: 140 };

        const ports = resolveEdgePorts(leftRect, rightRect, 148, 176);
        expect(ports.from).toEqual({ x: 320, y: 148 });
        expect(ports.to).toEqual({ x: 440, y: 176 });
        expect(ports.sameSide).toBeNull();

        const stackedTop = { x: 100, y: 100, width: 220, height: 100 };
        const stackedBottom = { x: 110, y: 260, width: 220, height: 100 };
        const gutterRoute = routeEdgeBetweenRects({
            key: 'A->B',
            fromRect: stackedTop,
            toRect: stackedBottom,
            bendPoints: [],
            parallelIndex: 0,
            parallelCount: 1,
        });
        assertStrictlyOrthogonal(gutterRoute.points);
        expect(gutterRoute.points[1].x).toBeGreaterThan(330);
    });

    it('computes segment insertion index before or after existing bendPoints', () => {
        const from = { x: 200, y: 160 };
        const to = { x: 560, y: 160 };
        const bends = [{ x: 380, y: 80 }];
        const routed = routeOrthogonalEdge(from, to, bends, 0, 1);

        expect(findSegmentInsertIndex(routed.points, bends, { x: 240, y: 160 })).toBe(0);
        expect(findSegmentInsertIndex(routed.points, bends, { x: 500, y: 160 })).toBe(1);
    });

    it('routes near-aligned endpoints (|dy| = 1 and |dx| = 1) strictly orthogonally via Z-bends', () => {
        const nearHoriz = routeOrthogonalEdge({ x: 200, y: 100 }, { x: 500, y: 101 }, [], 0, 1);
        expect(nearHoriz.points[0]).toEqual({ x: 200, y: 100 });
        expect(nearHoriz.points[nearHoriz.points.length - 1]).toEqual({ x: 500, y: 101 });
        assertStrictlyOrthogonal(nearHoriz.points);

        const nearVert = routeOrthogonalEdge({ x: 200, y: 100 }, { x: 201, y: 360 }, [], 0, 1);
        expect(nearVert.points[0]).toEqual({ x: 200, y: 100 });
        expect(nearVert.points[nearVert.points.length - 1]).toEqual({ x: 201, y: 360 });
        assertStrictlyOrthogonal(nearVert.points);
    });

    it('always exits and enters card side ports horizontally even when |dy| >> |dx| or with bendPoints', () => {
        const facade = { x: 100, y: 460, width: 520, height: 300 };
        const repo = { x: 860, y: 70, width: 340, height: 150 };
        const invoice = { x: 1520, y: 420, width: 490, height: 245 };

        // Steep left -> right (|dy| = 470 >> |dx| = 240)
        const lr = routeEdgeBetweenRects({
            key: 'Facade->Repo',
            fromRect: facade,
            toRect: repo,
            fromMemberY: 610,
            toMemberY: 140,
            bendPoints: [],
            parallelIndex: 0,
            parallelCount: 1,
        });
        assertStrictlyOrthogonal(lr.points);
        // First segment leaves right horizontally
        expect(lr.points[1].y).toBe(lr.points[0].y);
        expect(lr.points[1].x).toBeGreaterThan(lr.points[0].x);
        // Final segment enters left border horizontally (->)
        const lrPrev = lr.points[lr.points.length - 2];
        const lrEnd = lr.points[lr.points.length - 1];
        expect(lrPrev.y).toBe(lrEnd.y);
        expect(lrPrev.x).toBeLessThan(lrEnd.x);

        // Steep right -> left (|dy| = 400 >> |dx| = 320)
        const rl = routeEdgeBetweenRects({
            key: 'Invoice->Repo',
            fromRect: invoice,
            toRect: repo,
            bendPoints: [],
            parallelIndex: 0,
            parallelCount: 1,
        });
        assertStrictlyOrthogonal(rl.points);
        expect(rl.points[1].y).toBe(rl.points[0].y);
        expect(rl.points[1].x).toBeLessThan(rl.points[0].x);
        const rlPrev = rl.points[rl.points.length - 2];
        const rlEnd = rl.points[rl.points.length - 1];
        expect(rlPrev.y).toBe(rlEnd.y);
        expect(rlPrev.x).toBeGreaterThan(rlEnd.x);

        // With manual bendPoint directly below target: still enters horizontally into left border
        const bent = routeEdgeBetweenRects({
            key: 'Facade->Repo#bent',
            fromRect: facade,
            toRect: repo,
            bendPoints: [{ x: 860, y: 360 }],
            parallelIndex: 0,
            parallelCount: 1,
        });
        assertStrictlyOrthogonal(bent.points);
        expect(bent.points[1].y).toBe(bent.points[0].y);
        expect(bent.points[bent.points.length - 2].y).toBe(bent.points[bent.points.length - 1].y);
        expect(bent.points[bent.points.length - 2].x).toBeLessThan(
            bent.points[bent.points.length - 1].x,
        );
    });
});

describe('renderNoteMarkdown', () => {
    it('renders bold, italic, inline code, and bullet lists while escaping raw HTML', () => {
        const md = [
            '**Stavy tříd** a *kurzíva* plus `a * b < c`',
            '',
            '- první položka',
            '- druhá **tučná** položka',
            '',
            '<script>alert("xss")</script>',
        ].join('\n');

        const html = renderNoteMarkdown(md);

        expect(html).toContain('<strong>Stavy tříd</strong>');
        expect(html).toContain('<em>kurzíva</em>');
        expect(html).toContain('<code>a * b &lt; c</code>');
        expect(html).toContain('<ul>');
        expect(html).toContain('<li>první položka</li>');
        expect(html).toContain('<li>druhá <strong>tučná</strong> položka</li>');
        expect(html).toContain('</ul>');
        expect(html).not.toMatch(/<script/i);
        expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    });

    it('renders color swatches for built-in status codes and hex colors in legends', () => {
        const legend = [
            '**Stavy prvků**',
            '- oranžová (`changed`): upraveno',
            '- zelená (`new`): nově přidáno',
            '- vlastní (`#E67E22`): speciální',
            '- bez barvy: poznámka',
            '',
            'Pozor na `#6D28D9` návrh.',
        ].join('\n');

        const darkHtml = renderNoteMarkdown(legend, true);
        expect(darkHtml).toContain('<ul class="dg-md-swatch-list">');
        expect(darkHtml).toContain('class="dg-md-swatch" style="background-color:#B45309"');
        expect(darkHtml).toContain('class="dg-md-swatch" style="background-color:#1E8E5A"');
        expect(darkHtml).toContain('class="dg-md-swatch" style="background-color:#E67E22"');
        expect(darkHtml).toContain('class="dg-md-bullet-dot"');
        expect(darkHtml).toContain('class="dg-md-swatch-inline" style="background-color:#6D28D9"');

        const lightHtml = renderNoteMarkdown('- břidlicová (`unchanged`): beze změny', false);
        expect(lightHtml).toContain('class="dg-md-swatch" style="background-color:#334155"');
    });
});
