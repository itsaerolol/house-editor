import type { Id, Level, Stair, Vec2 } from './types';

export interface StairBox {
  kind: 'tread' | 'landing';
  /** along the run and across the lanes, local meters */
  a0: number;
  a1: number;
  c0: number;
  c1: number;
  top: number;
  bottom: number;
  pair: number;
}

export const stairType = (s: Stair) => s.type ?? 'switchback';

/** Width of the stair footprint across `side`. */
export function stairTotalAcross(s: Stair): number {
  const t = stairType(s);
  if (t === 'straight') return s.laneWidth;
  if (t === 'L') return s.laneWidth + (s.risersPerFlight - 1) * s.treadDepth;
  return s.laneWidth * 2 + s.gap;
}

/** Length of the stair footprint along `dir`. */
export function stairTotalAlong(s: Stair): number {
  const t = stairType(s);
  if (t === 'straight') return (2 * s.risersPerFlight - 1) * s.treadDepth;
  if (t === 'L') return (s.risersPerFlight - 1) * s.treadDepth + s.laneWidth;
  return (s.risersPerFlight - 1) * s.treadDepth + s.landingDepth;
}

export function stairToWorld(s: Stair, along: number, across: number): Vec2 {
  return {
    x: s.origin.x + s.dir.x * along + s.side.x * across,
    z: s.origin.z + s.dir.z * along + s.side.z * across,
  };
}

export function stairToLocal(s: Stair, x: number, z: number): { along: number; across: number } {
  const dx = x - s.origin.x;
  const dz = z - s.origin.z;
  return { along: dx * s.dir.x + dz * s.dir.z, across: dx * s.side.x + dz * s.side.z };
}

/** World polygon of the stair core footprint (use it for slab holes). */
export function stairCorePolygon(s: Stair): Vec2[] {
  const A = stairTotalAlong(s);
  const C = stairTotalAcross(s);
  return [stairToWorld(s, 0, 0), stairToWorld(s, A, 0), stairToWorld(s, A, C), stairToWorld(s, 0, C)];
}

/**
 * Treads and landings in stair-local meters (along `dir`, across `side`), for every level pair.
 * Each level pair rises in 2 x risersPerFlight risers.
 *  straight: one flight along dir.
 *  L: a flight along dir, a square landing, a flight along side.
 *  U / switchback: a flight along dir in lane A, a full-width landing, a flight back in lane B.
 */
export function stairBoxes(s: Stair, levels: Record<Id, Level>): StairBox[] {
  const boxes: StairBox[] = [];
  const n = s.risersPerFlight;
  const t = s.treadDepth;
  const W = s.laneWidth;
  const type = stairType(s);
  const C = stairTotalAcross(s);
  for (let k = 0; k + 1 < s.levelIds.length; k++) {
    const lo = levels[s.levelIds[k]];
    const hi = levels[s.levelIds[k + 1]];
    if (!lo || !hi) continue;
    const rise = (hi.elevation - lo.elevation) / (2 * n);
    const base = lo.elevation;
    const tread = (step: number, a0: number, a1: number, c0: number, c1: number) => {
      const top = base + step * rise;
      boxes.push({ kind: 'tread', a0, a1, c0, c1, top, bottom: top - 0.28, pair: k });
    };
    if (type === 'straight') {
      for (let i = 1; i <= 2 * n - 1; i++) tread(i, (i - 1) * t, i * t, 0, W);
      continue;
    }
    for (let i = 1; i <= n - 1; i++) tread(i, (i - 1) * t, i * t, 0, W);
    const landTop = base + n * rise;
    if (type === 'L') {
      const a0 = (n - 1) * t;
      boxes.push({ kind: 'landing', a0, a1: a0 + W, c0: 0, c1: W, top: landTop, bottom: landTop - 0.3, pair: k });
      for (let j = 1; j <= n - 1; j++) tread(n + j, a0, a0 + W, W + (j - 1) * t, W + j * t);
      continue;
    }
    boxes.push({ kind: 'landing', a0: (n - 1) * t, a1: (n - 1) * t + s.landingDepth, c0: 0, c1: C, top: landTop, bottom: landTop - 0.3, pair: k });
    for (let j = 1; j <= n - 1; j++) tread(n + j, (n - 1 - j) * t, (n - j) * t, W + s.gap, C);
  }
  return boxes;
}

/** Head height a person needs above a tread (6 ft 8 in). */
export const HEADROOM = 2.032;

/**
 * Floor openings each auto-hole stair needs, per upper level, as world polygons: every tread or landing whose
 * headroom would hit the floor above, merged into one outline per stair and level.
 */
export function stairHoles(stairs: Stair[], levels: Record<Id, Level>): Record<Id, Vec2[][]> {
  const out: Record<Id, Vec2[][]> = {};
  for (const s of stairs) {
    if (!s.autoHole) continue;
    const boxes = stairBoxes(s, levels);
    for (let k = 0; k + 1 < s.levelIds.length; k++) {
      const hi = levels[s.levelIds[k + 1]];
      if (!hi) continue;
      const underside = hi.elevation - hi.slabThickness;
      const cut = boxes.filter((b) => b.pair === k && b.top + HEADROOM > underside);
      if (!cut.length) continue;
      const loops = rectUnion(cut.map((b) => [b.a0, b.c0, b.a1, b.c1] as [number, number, number, number]));
      for (const loop of loops) (out[hi.id] ??= []).push(loop.map(([a, c]) => stairToWorld(s, a, c)));
    }
  }
  return out;
}

/**
 * Union of axis-aligned rectangles [x0, y0, x1, y1] as outer boundary loops (grid cells, then edge tracing).
 * Good for the handful of rectangles a stair makes.
 */
export function rectUnion(rects: [number, number, number, number][]): [number, number][][] {
  const xs = [...new Set(rects.flatMap((r) => [r[0], r[2]]).map((v) => Math.round(v * 1e6) / 1e6))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap((r) => [r[1], r[3]]).map((v) => Math.round(v * 1e6) / 1e6))].sort((a, b) => a - b);
  const on = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
    const cx = (xs[i] + xs[i + 1]) / 2;
    const cy = (ys[j] + ys[j + 1]) / 2;
    return rects.some((r) => cx > r[0] && cx < r[2] && cy > r[1] && cy < r[3]);
  };
  // directed boundary edges with the filled cell on the left
  const edges = new Map<string, [number, number]>();
  const key = (p: [number, number]) => `${p[0]},${p[1]}`;
  const add = (a: [number, number], b: [number, number]) => edges.set(key(a), b);
  for (let i = 0; i < xs.length - 1; i++)
    for (let j = 0; j < ys.length - 1; j++) {
      if (!on(i, j)) continue;
      if (!on(i, j - 1)) add([i, j], [i + 1, j]);
      if (!on(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
      if (!on(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
      if (!on(i - 1, j)) add([i, j + 1], [i, j]);
    }
  const loops: [number, number][][] = [];
  while (edges.size) {
    const [k0] = edges.keys();
    const start = k0.split(',').map(Number) as [number, number];
    const loop: [number, number][] = [];
    let cur = start;
    let guard = 0;
    do {
      loop.push(cur);
      const nxt = edges.get(key(cur))!;
      edges.delete(key(cur));
      cur = nxt;
    } while (cur && key(cur) !== key(start) && guard++ < 10000);
    // drop collinear grid points
    const pts = loop.filter((p, i) => {
      const a = loop[(i - 1 + loop.length) % loop.length];
      const b = loop[(i + 1) % loop.length];
      return !((a[0] === p[0] && p[0] === b[0]) || (a[1] === p[1] && p[1] === b[1]));
    });
    loops.push(pts.map(([i, j]) => [xs[i], ys[j]]));
  }
  return loops;
}

export function defaultStairParams() {
  return { laneWidth: 1.0, gap: 0.15, treadDepth: 0.28, landingDepth: 1.1, risersPerFlight: 8 };
}
