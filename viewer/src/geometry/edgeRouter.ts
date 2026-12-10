import type { Point } from '../../../src/core/model/index.js';

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface RoutedEdge {
    key: string;
    points: Point[];
    labelPos: Point;
    pathD: string;
}

export interface ResolvedPorts {
    from: Point;
    to: Point;
    fromSide: 'left' | 'right';
    toSide: 'left' | 'right';
    sameSide: 'left' | 'right' | null;
}

const PARALLEL_STEP = 20;
const MIN_PORT_STUB = 22;

function pointsEqual(a: Point, b: Point): boolean {
    return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
}

function buildPathD(points: Point[]): string {
    if (points.length === 0) return '';
    const parts = [`M ${points[0].x} ${points[0].y}`];
    for (let i = 1; i < points.length; i += 1) {
        parts.push(`L ${points[i].x} ${points[i].y}`);
    }
    return parts.join(' ');
}

function polylineMidpoint(points: Point[]): Point {
    if (points.length === 0) return { x: 0, y: 0 };
    if (points.length === 1) return { ...points[0] };

    let totalLength = 0;
    const lengths: number[] = [];
    for (let i = 0; i < points.length - 1; i += 1) {
        const segLen = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
        lengths.push(segLen);
        totalLength += segLen;
    }

    if (totalLength === 0) {
        return { ...points[0] };
    }

    const half = totalLength / 2;
    let acc = 0;
    for (let i = 0; i < lengths.length; i += 1) {
        const segLen = lengths[i];
        if (acc + segLen >= half) {
            const t = segLen > 0 ? (half - acc) / segLen : 0;
            return {
                x: points[i].x + (points[i + 1].x - points[i].x) * t,
                y: points[i].y + (points[i + 1].y - points[i].y) * t,
            };
        }
        acc += segLen;
    }

    return { ...points[points.length - 1] };
}

interface TaggedPoint {
    pt: Point;
    pinned: boolean;
}

function cleanupTaggedPoints(raw: TaggedPoint[]): Point[] {
    const deduped: TaggedPoint[] = [];
    for (const item of raw) {
        const prev = deduped[deduped.length - 1];
        if (prev && pointsEqual(prev.pt, item.pt)) {
            if (item.pinned) {
                prev.pinned = true;
            }
            continue;
        }
        deduped.push({ pt: { x: item.pt.x, y: item.pt.y }, pinned: item.pinned });
    }

    const simplified: TaggedPoint[] = [];
    for (let i = 0; i < deduped.length; i += 1) {
        const curr = deduped[i];
        if (!curr.pinned && simplified.length > 0 && i < deduped.length - 1) {
            const prev = simplified[simplified.length - 1];
            const next = deduped[i + 1];
            const sameX =
                Math.abs(prev.pt.x - curr.pt.x) < 1e-6 &&
                Math.abs(curr.pt.x - next.pt.x) < 1e-6 &&
                (curr.pt.y - prev.pt.y) * (next.pt.y - curr.pt.y) >= 0;
            const sameY =
                Math.abs(prev.pt.y - curr.pt.y) < 1e-6 &&
                Math.abs(curr.pt.y - next.pt.y) < 1e-6 &&
                (curr.pt.x - prev.pt.x) * (next.pt.x - curr.pt.x) >= 0;
            if (sameX || sameY) {
                continue;
            }
        }
        simplified.push(curr);
    }

    return simplified.map((item) => item.pt);
}

function routeWithBendPoints(from: Point, to: Point, bendPoints: Point[], key: string): RoutedEdge {
    const waypoints: Point[] = [from, ...bendPoints, to];
    const raw: TaggedPoint[] = [{ pt: from, pinned: true }];

    let prevAxis: 'h' | 'v' | null = null;
    let prevSign = 0;

    for (let i = 0; i < waypoints.length - 1; i += 1) {
        const a = waypoints[i];
        const b = waypoints[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;

        if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
            raw.push({ pt: b, pinned: true });
            continue;
        }
        if (Math.abs(dx) < 1e-6) {
            raw.push({ pt: b, pinned: true });
            prevAxis = 'v';
            prevSign = Math.sign(dy);
            continue;
        }
        if (Math.abs(dy) < 1e-6) {
            raw.push({ pt: b, pinned: true });
            prevAxis = 'h';
            prevSign = Math.sign(dx);
            continue;
        }

        let useHFirst: boolean;
        if (prevAxis === 'h' && Math.sign(dx) === -prevSign) {
            useHFirst = false;
        } else if (prevAxis === 'v' && Math.sign(dy) === -prevSign) {
            useHFirst = true;
        } else if (i === 0 || i === waypoints.length - 2) {
            useHFirst = Math.abs(dx) >= 16 || Math.abs(dx) >= Math.abs(dy);
        } else {
            useHFirst = Math.abs(dx) >= Math.abs(dy);
        }

        if (useHFirst) {
            const midX = (a.x + b.x) / 2;
            raw.push({ pt: { x: midX, y: a.y }, pinned: false });
            raw.push({ pt: { x: midX, y: b.y }, pinned: false });
            raw.push({ pt: b, pinned: true });
            prevAxis = 'h';
            prevSign = Math.sign(b.x - midX) || Math.sign(dx);
        } else {
            const midY = (a.y + b.y) / 2;
            raw.push({ pt: { x: a.x, y: midY }, pinned: false });
            raw.push({ pt: { x: b.x, y: midY }, pinned: false });
            raw.push({ pt: b, pinned: true });
            prevAxis = 'v';
            prevSign = Math.sign(b.y - midY) || Math.sign(dy);
        }
    }

    const points = cleanupTaggedPoints(raw);
    return {
        key,
        points,
        labelPos: polylineMidpoint(points),
        pathD: buildPathD(points),
    };
}

function routeSelfLoop(from: Point, to: Point, parallelIndex: number, key: string): RoutedEdge {
    const loopW = 32 + parallelIndex * PARALLEL_STEP;
    const loopH = 24 + parallelIndex * 10;
    const points: Point[] = [
        from,
        { x: from.x + loopW, y: from.y },
        { x: from.x + loopW, y: from.y + loopH },
        { x: to.x, y: from.y + loopH },
        to,
    ];
    return {
        key,
        points,
        labelPos: { x: from.x + loopW, y: from.y + loopH / 2 },
        pathD: buildPathD(points),
    };
}

function routeHorizontalRun(
    from: Point,
    to: Point,
    dx: number,
    dy: number,
    offset: number,
    key: string,
): RoutedEdge {
    if (Math.abs(offset) < 0.5 && Math.abs(dy) < 1e-6) {
        const points: Point[] = [from, to];
        return {
            key,
            points,
            labelPos: { x: (from.x + to.x) / 2, y: from.y },
            pathD: buildPathD(points),
        };
    }

    if (Math.abs(offset) >= 0.5 && Math.abs(dy) < 2) {
        const signX = dx >= 0 ? 1 : -1;
        const stub = Math.min(28, Math.abs(dx) * 0.25);
        const midY = from.y + offset;
        const points = cleanupTaggedPoints([
            { pt: from, pinned: true },
            { pt: { x: from.x + signX * stub, y: from.y }, pinned: false },
            { pt: { x: from.x + signX * stub, y: midY }, pinned: false },
            { pt: { x: to.x - signX * stub, y: midY }, pinned: false },
            { pt: { x: to.x - signX * stub, y: to.y }, pinned: false },
            { pt: to, pinned: true },
        ]);
        return {
            key,
            points,
            labelPos: { x: (from.x + to.x) / 2, y: midY },
            pathD: buildPathD(points),
        };
    }

    const midX = (from.x + to.x) / 2 + offset;
    const points = cleanupTaggedPoints([
        { pt: from, pinned: true },
        { pt: { x: midX, y: from.y }, pinned: false },
        { pt: { x: midX, y: to.y }, pinned: false },
        { pt: to, pinned: true },
    ]);
    return {
        key,
        points,
        labelPos: { x: midX, y: (from.y + to.y) / 2 },
        pathD: buildPathD(points),
    };
}

function routeVerticalRun(
    from: Point,
    to: Point,
    dx: number,
    dy: number,
    offset: number,
    key: string,
): RoutedEdge {
    if (Math.abs(offset) < 0.5 && Math.abs(dx) < 1e-6) {
        const points: Point[] = [from, to];
        return {
            key,
            points,
            labelPos: { x: from.x, y: (from.y + to.y) / 2 },
            pathD: buildPathD(points),
        };
    }

    if (Math.abs(offset) >= 0.5 && Math.abs(dx) < 2) {
        const signY = dy >= 0 ? 1 : -1;
        const stub = Math.min(28, Math.abs(dy) * 0.25);
        const midX = from.x + offset;
        const points = cleanupTaggedPoints([
            { pt: from, pinned: true },
            { pt: { x: from.x, y: from.y + signY * stub }, pinned: false },
            { pt: { x: midX, y: from.y + signY * stub }, pinned: false },
            { pt: { x: midX, y: to.y - signY * stub }, pinned: false },
            { pt: { x: to.x, y: to.y - signY * stub }, pinned: false },
            { pt: to, pinned: true },
        ]);
        return {
            key,
            points,
            labelPos: { x: midX, y: (from.y + to.y) / 2 },
            pathD: buildPathD(points),
        };
    }

    const midY = (from.y + to.y) / 2 + offset;
    const points = cleanupTaggedPoints([
        { pt: from, pinned: true },
        { pt: { x: from.x, y: midY }, pinned: false },
        { pt: { x: to.x, y: midY }, pinned: false },
        { pt: to, pinned: true },
    ]);
    return {
        key,
        points,
        labelPos: { x: (from.x + to.x) / 2, y: midY },
        pathD: buildPathD(points),
    };
}

/** Route an orthogonal polyline between two explicit points, offsetting parallel lanes. */
export function routeOrthogonalEdge(
    from: Point,
    to: Point,
    bendPoints: Point[],
    parallelIndex: number,
    parallelCount: number,
    key = '',
): RoutedEdge {
    if (bendPoints.length > 0) {
        return routeWithBendPoints(from, to, bendPoints, key);
    }

    const safeCount = Math.max(1, parallelCount);
    const offset = safeCount > 1 ? (parallelIndex - (safeCount - 1) / 2) * PARALLEL_STEP : 0;

    const dx = to.x - from.x;
    const dy = to.y - from.y;

    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
        return routeSelfLoop(from, to, parallelIndex, key);
    }
    if (Math.abs(dx) >= Math.abs(dy)) {
        return routeHorizontalRun(from, to, dx, dy, offset, key);
    }
    return routeVerticalRun(from, to, dx, dy, offset, key);
}

/** Resolve horizontal side ports for two card rectangles and optional member Y offsets. */
export function resolveEdgePorts(
    fromRect: Rect,
    toRect: Rect,
    fromMemberY?: number,
    toMemberY?: number,
): ResolvedPorts {
    const fromY = fromMemberY ?? fromRect.y + fromRect.height / 2;
    const toY = toMemberY ?? toRect.y + toRect.height / 2;

    if (toRect.x >= fromRect.x + fromRect.width - 8) {
        return {
            from: { x: fromRect.x + fromRect.width, y: fromY },
            to: { x: toRect.x, y: toY },
            fromSide: 'right',
            toSide: 'left',
            sameSide: null,
        };
    }

    if (fromRect.x >= toRect.x + toRect.width - 8) {
        return {
            from: { x: fromRect.x, y: fromY },
            to: { x: toRect.x + toRect.width, y: toY },
            fromSide: 'left',
            toSide: 'right',
            sameSide: null,
        };
    }

    return {
        from: { x: fromRect.x + fromRect.width, y: fromY },
        to: { x: toRect.x + toRect.width, y: toY },
        fromSide: 'right',
        toSide: 'right',
        sameSide: 'right',
    };
}

function routeWithHorizontalPortStubs(
    from: Point,
    to: Point,
    fromSide: 'left' | 'right',
    toSide: 'left' | 'right',
    bendPoints: Point[],
    key: string,
): RoutedEdge {
    const fromDir = fromSide === 'right' ? 1 : -1;
    const toDir = toSide === 'right' ? 1 : -1;
    const fromStub: Point = { x: from.x + fromDir * MIN_PORT_STUB, y: from.y };
    const toStub: Point = { x: to.x + toDir * MIN_PORT_STUB, y: to.y };

    const inner = routeWithBendPoints(fromStub, toStub, bendPoints, key);
    const raw: TaggedPoint[] = [
        { pt: from, pinned: true },
        { pt: fromStub, pinned: false },
        ...inner.points.slice(1, -1).map((pt) => ({
            pt,
            pinned: bendPoints.some((bp) => pointsEqual(bp, pt)),
        })),
        { pt: toStub, pinned: false },
        { pt: to, pinned: true },
    ];

    // Ensure the final segment always enters horizontally from toSide into `to`
    const points = cleanupTaggedPoints(raw);
    return {
        key,
        points,
        labelPos: polylineMidpoint(points),
        pathD: buildPathD(points),
    };
}

function routeSameSideGutter(
    ports: ResolvedPorts,
    toRect: Rect,
    parallelIndex: number,
    key: string,
): RoutedEdge {
    const gutterX = Math.max(ports.from.x, ports.to.x) + 28 + parallelIndex * PARALLEL_STEP;
    if (Math.abs(ports.from.y - ports.to.y) < 1) {
        const loopH = 24 + parallelIndex * 12;
        const entryY = Math.min(toRect.y + toRect.height - 10, ports.to.y + loopH);
        const effectiveLoopH = Math.abs(entryY - ports.from.y) >= 8 ? entryY - ports.from.y : loopH;
        const targetY = ports.from.y + effectiveLoopH;
        const points = cleanupTaggedPoints([
            { pt: ports.from, pinned: true },
            { pt: { x: gutterX, y: ports.from.y }, pinned: false },
            { pt: { x: gutterX, y: targetY }, pinned: false },
            { pt: { x: ports.to.x, y: targetY }, pinned: true },
        ]);
        return {
            key,
            points,
            labelPos: { x: gutterX, y: (ports.from.y + targetY) / 2 },
            pathD: buildPathD(points),
        };
    }
    const points = cleanupTaggedPoints([
        { pt: ports.from, pinned: true },
        { pt: { x: gutterX, y: ports.from.y }, pinned: false },
        { pt: { x: gutterX, y: ports.to.y }, pinned: false },
        { pt: ports.to, pinned: true },
    ]);
    return {
        key,
        points,
        labelPos: { x: gutterX, y: (ports.from.y + ports.to.y) / 2 },
        pathD: buildPathD(points),
    };
}

function routeOppositeForwardPorts(
    ports: ResolvedPorts,
    forwardGap: number,
    dy: number,
    offset: number,
    key: string,
): RoutedEdge {
    const fromDir = ports.fromSide === 'right' ? 1 : -1;
    const toDir = ports.toSide === 'right' ? 1 : -1;

    if (Math.abs(offset) < 0.5 && Math.abs(dy) < 1e-6) {
        const points: Point[] = [ports.from, ports.to];
        return {
            key,
            points,
            labelPos: { x: (ports.from.x + ports.to.x) / 2, y: ports.from.y },
            pathD: buildPathD(points),
        };
    }

    if (Math.abs(offset) >= 0.5 && Math.abs(dy) < 2) {
        const stub = Math.min(28, forwardGap * 0.25);
        const midY = ports.from.y + offset;
        const points = cleanupTaggedPoints([
            { pt: ports.from, pinned: true },
            { pt: { x: ports.from.x + fromDir * stub, y: ports.from.y }, pinned: false },
            { pt: { x: ports.from.x + fromDir * stub, y: midY }, pinned: false },
            { pt: { x: ports.to.x + toDir * stub, y: midY }, pinned: false },
            { pt: { x: ports.to.x + toDir * stub, y: ports.to.y }, pinned: false },
            { pt: ports.to, pinned: true },
        ]);
        return {
            key,
            points,
            labelPos: { x: (ports.from.x + ports.to.x) / 2, y: midY },
            pathD: buildPathD(points),
        };
    }

    const stubMargin = Math.min(MIN_PORT_STUB, forwardGap * 0.35);
    const minCorridorX = Math.min(ports.from.x, ports.to.x) + stubMargin;
    const maxCorridorX = Math.max(ports.from.x, ports.to.x) - stubMargin;
    const rawMidX = (ports.from.x + ports.to.x) / 2 + offset;
    const midX = Math.max(minCorridorX, Math.min(maxCorridorX, rawMidX));

    const points = cleanupTaggedPoints([
        { pt: ports.from, pinned: true },
        { pt: { x: midX, y: ports.from.y }, pinned: false },
        { pt: { x: midX, y: ports.to.y }, pinned: false },
        { pt: ports.to, pinned: true },
    ]);
    return {
        key,
        points,
        labelPos: { x: midX, y: (ports.from.y + ports.to.y) / 2 },
        pathD: buildPathD(points),
    };
}

function routeTightOppositePorts(
    ports: ResolvedPorts,
    fromRect: Rect,
    toRect: Rect,
    dy: number,
    offset: number,
    key: string,
): RoutedEdge {
    const fromDir = ports.fromSide === 'right' ? 1 : -1;
    const toDir = ports.toSide === 'right' ? 1 : -1;
    const fromStubX = ports.from.x + fromDir * MIN_PORT_STUB;
    const toStubX = ports.to.x + toDir * MIN_PORT_STUB;
    const midY =
        Math.abs(dy) >= 24
            ? (ports.from.y + ports.to.y) / 2 + offset
            : Math.min(fromRect.y, toRect.y) - 24 - Math.abs(offset);

    const points = cleanupTaggedPoints([
        { pt: ports.from, pinned: true },
        { pt: { x: fromStubX, y: ports.from.y }, pinned: false },
        { pt: { x: fromStubX, y: midY }, pinned: false },
        { pt: { x: toStubX, y: midY }, pinned: false },
        { pt: { x: toStubX, y: ports.to.y }, pinned: false },
        { pt: ports.to, pinned: true },
    ]);
    return {
        key,
        points,
        labelPos: { x: (fromStubX + toStubX) / 2, y: midY },
        pathD: buildPathD(points),
    };
}

/** Route an orthogonal edge between two card rects, always entering/exiting horizontal side ports. */
export function routeEdgeBetweenRects(params: {
    key: string;
    fromRect: Rect;
    toRect: Rect;
    fromMemberY?: number;
    toMemberY?: number;
    bendPoints: Point[];
    parallelIndex: number;
    parallelCount: number;
}): RoutedEdge {
    const {
        key,
        fromRect,
        toRect,
        fromMemberY,
        toMemberY,
        bendPoints,
        parallelIndex,
        parallelCount,
    } = params;

    const ports = resolveEdgePorts(fromRect, toRect, fromMemberY, toMemberY);
    const safeCount = Math.max(1, parallelCount);
    const offset = safeCount > 1 ? (parallelIndex - (safeCount - 1) / 2) * PARALLEL_STEP : 0;

    if (bendPoints.length > 0) {
        return routeWithHorizontalPortStubs(
            ports.from,
            ports.to,
            ports.fromSide,
            ports.toSide,
            bendPoints,
            key,
        );
    }

    if (ports.sameSide === 'right') {
        return routeSameSideGutter(ports, toRect, parallelIndex, key);
    }

    const fromDir = ports.fromSide === 'right' ? 1 : -1;
    const dy = ports.to.y - ports.from.y;
    const forwardGap = (ports.to.x - ports.from.x) * fromDir;

    if (forwardGap >= 24) {
        return routeOppositeForwardPorts(ports, forwardGap, dy, offset, key);
    }

    return routeTightOppositePorts(ports, fromRect, toRect, dy, offset, key);
}

function pointToSegmentDistSq(p: Point, a: Point, b: Point): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) {
        return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
    }
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
    const projX = a.x + t * dx;
    const projY = a.y + t * dy;
    return (p.x - projX) ** 2 + (p.y - projY) ** 2;
}

/** Find the bendPoints array index where a new point along the routed polyline should be inserted. */
export function findSegmentInsertIndex(
    points: Point[],
    bendPoints: Point[],
    worldPoint: Point,
): number {
    if (points.length < 2 || bendPoints.length === 0) {
        return 0;
    }

    let bestSegIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < points.length - 1; i += 1) {
        const dist = pointToSegmentDistSq(worldPoint, points[i], points[i + 1]);
        if (dist < bestDist) {
            bestDist = dist;
            bestSegIdx = i;
        }
    }

    let bendIdx = 0;
    for (let i = 1; i <= bestSegIdx && bendIdx < bendPoints.length; i += 1) {
        if (pointsEqual(points[i], bendPoints[bendIdx])) {
            bendIdx += 1;
        }
    }
    return bendIdx;
}
