import type { Point } from '../../src/model/types.js';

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
  sameSide: 'left' | 'right' | null;
}

const PARALLEL_STEP = 20;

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
    if (
      !curr.pinned &&
      simplified.length > 0 &&
      i < deduped.length - 1
    ) {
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

function routeWithBendPoints(
  from: Point,
  to: Point,
  bendPoints: Point[],
  key: string,
): RoutedEdge {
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
  const offset =
    safeCount > 1 ? (parallelIndex - (safeCount - 1) / 2) * PARALLEL_STEP : 0;

  const dx = to.x - from.x;
  const dy = to.y - from.y;

  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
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

  if (Math.abs(dx) >= Math.abs(dy)) {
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
      const points: Point[] = cleanupTaggedPoints([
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
      sameSide: null,
    };
  }

  if (fromRect.x >= toRect.x + toRect.width - 8) {
    return {
      from: { x: fromRect.x, y: fromY },
      to: { x: toRect.x + toRect.width, y: toY },
      sameSide: null,
    };
  }

  return {
    from: { x: fromRect.x + fromRect.width, y: fromY },
    to: { x: toRect.x + toRect.width, y: toY },
    sameSide: 'right',
  };
}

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

  if (bendPoints.length === 0 && ports.sameSide === 'right') {
    const gutterX = Math.max(ports.from.x, ports.to.x) + 28 + parallelIndex * PARALLEL_STEP;
    if (Math.abs(ports.from.y - ports.to.y) < 1) {
      const loopH = 22 + parallelIndex * 10;
      const points: Point[] = [
        ports.from,
        { x: gutterX, y: ports.from.y },
        { x: gutterX, y: ports.from.y + loopH },
        { x: ports.to.x, y: ports.from.y + loopH },
        ports.to,
      ];
      return {
        key,
        points,
        labelPos: { x: gutterX, y: ports.from.y + loopH / 2 },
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

  return routeOrthogonalEdge(
    ports.from,
    ports.to,
    bendPoints,
    parallelIndex,
    parallelCount,
    key,
  );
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
