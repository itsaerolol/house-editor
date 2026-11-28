import type { Id, Project, Vec2, Wall } from '../model/types';
import { segmentIntersect } from '../geometry/vec';
import type { SplitPiece, WallFaces } from '../geometry/wallGraph';

/** Pure dimension helpers for the 2D plan. Meters, plan (x, z). */

export type Side = 'zmin' | 'zmax' | 'xmin' | 'xmax';

export interface DimChain {
  side: Side;
  /** coordinate of the face line nearest to this side (z for zmin/zmax, x for xmin/xmax) */
  edge: number;
  /** sorted tick positions along the side (x for zmin/zmax, z for xmin/xmax) */
  ticks: number[];
}

/**
 * Outside dimension strings. Each side gets ticks at the outline corners of the walls seen first from that side,
 * so the chain shows every facade jog. The first and last ticks give the overall length.
 */
export function exteriorChains(pieces: SplitPiece[], outlines: Record<string, Vec2[]>): DimChain[] {
  if (!pieces.length) return [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const poly of Object.values(outlines))
    for (const p of poly) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
  const chains: DimChain[] = [];
  const sides: { side: Side; along: 'x' | 'z'; dir: 1 | -1; edge: number }[] = [
    { side: 'zmin', along: 'x', dir: -1, edge: minZ },
    { side: 'zmax', along: 'x', dir: 1, edge: maxZ },
    { side: 'xmin', along: 'z', dir: -1, edge: minX },
    { side: 'xmax', along: 'z', dir: 1, edge: maxX },
  ];
  for (const sd of sides) {
    const across = sd.along === 'x' ? 'z' : 'x';
    const par = pieces.filter((p) => {
      const d = Math.abs(p.b[sd.along] - p.a[sd.along]);
      const l = Math.hypot(p.b.x - p.a.x, p.b.z - p.a.z);
      return l > 1e-6 && d / l > 0.95;
    });
    // a wall is seen from this side when no other parallel wall overlaps its span closer to the side
    const seen = par.filter((p) => {
      const lo = Math.min(p.a[sd.along], p.b[sd.along]);
      const hi = Math.max(p.a[sd.along], p.b[sd.along]);
      const c = (p.a[across] + p.b[across]) / 2;
      return !par.some((q) => {
        if (q === p) return false;
        const qlo = Math.min(q.a[sd.along], q.b[sd.along]);
        const qhi = Math.max(q.a[sd.along], q.b[sd.along]);
        const qc = (q.a[across] + q.b[across]) / 2;
        const overlap = Math.min(hi, qhi) - Math.max(lo, qlo);
        const closer = sd.dir === -1 ? qc < c - 1e-6 : qc > c + 1e-6;
        return closer && overlap > (hi - lo) * 0.9;
      });
    });
    const raw: number[] = [];
    for (const p of seen) for (const v of outlines[p.id] ?? []) raw.push(v[sd.along]);
    raw.sort((a, b) => a - b);
    const ticks: number[] = [];
    for (const t of raw) if (!ticks.length || t - ticks[ticks.length - 1] > 0.01) ticks.push(t);
    if (ticks.length >= 2) chains.push({ side: sd.side, edge: sd.edge, ticks });
  }
  return chains;
}

/**
 * Positions along `wall` (meters from its start) where a face of another wall meets it, plus both ends.
 * Used to show an opening's distance to the nearest wall faces while it is dragged.
 */
export function wallStops(p: Pick<Project, 'walls'>, wall: Wall): number[] {
  const L = Math.hypot(wall.end.x - wall.start.x, wall.end.z - wall.start.z);
  const stops = [0, L];
  for (const o of Object.values(p.walls)) {
    if (o.id === wall.id || o.levelId !== wall.levelId || o.kind === 'rail' || o.kind === 'divider') continue;
    const x = segmentIntersect(wall.start, wall.end, o.start, o.end, 1e-3 / Math.max(L, 1e-6));
    if (!x) continue;
    // the crossing wall's faces sit half its thickness either side, measured along this wall
    const ux = (wall.end.x - wall.start.x) / L;
    const uz = (wall.end.z - wall.start.z) / L;
    const ol = Math.hypot(o.end.x - o.start.x, o.end.z - o.start.z) || 1;
    const sin = Math.abs(ux * ((o.end.z - o.start.z) / ol) - uz * ((o.end.x - o.start.x) / ol));
    if (sin < 0.2) continue; // nearly parallel: not a crossing face
    const half = o.thickness / 2 / sin;
    const s = x.s * L;
    for (const v of [s - half, s + half]) if (v > 1e-4 && v < L - 1e-4) stops.push(v);
  }
  return stops.sort((a, b) => a - b);
}

/** Nearest stops outside [s0, s1]: the clear distances to the wall faces on each side of an opening. */
export function clearances(stops: number[], s0: number, s1: number): { before: number; after: number; from: number; to: number } {
  let from = 0;
  let to = stops[stops.length - 1] ?? s1;
  for (const v of stops) if (v <= s0 + 1e-6) from = v;
  for (const v of [...stops].reverse()) if (v >= s1 - 1e-6) to = v;
  return { before: s0 - from, after: to - s1, from, to };
}

/** Lengths of a wall's two faces, summed over its split pieces. */
export function faceLengths(pieceIds: Id[], faces: Record<string, WallFaces>): { right: number; left: number } {
  let right = 0;
  let left = 0;
  for (const id of pieceIds) {
    const f = faces[id];
    if (!f) continue;
    right += Math.hypot(f.right[1].x - f.right[0].x, f.right[1].z - f.right[0].z);
    left += Math.hypot(f.left[1].x - f.left[0].x, f.left[1].z - f.left[0].z);
  }
  return { right, left };
}
