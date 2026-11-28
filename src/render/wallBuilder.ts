import { wallBase, wallVec } from '../model/arch';
import type { Id, Level, Opening, Wall } from '../model/types';
import { baseProfile, profileAt, type ProfilePt } from '../model/wallProfile';
import type { WallJoint } from '../geometry/wallJoints';
import { MeshBuilder } from './meshBuilder';
import type { Built } from './builders';

type V3 = [number, number, number];
export const CUT_ID = '__cut';

interface Band {
  lo: number;
  hi: number;
  m: number;
}

/** Paint [lo, hi) with material m over a band list that covers every height. */
function paint(bands: Band[], lo: number, hi: number, m: number): Band[] {
  const out: Band[] = [];
  for (const b of bands) {
    if (b.hi <= lo || b.lo >= hi) {
      out.push(b);
      continue;
    }
    if (b.lo < lo) out.push({ lo: b.lo, hi: lo, m: b.m });
    out.push({ lo: Math.max(b.lo, lo), hi: Math.min(b.hi, hi), m });
    if (b.hi > hi) out.push({ lo: hi, hi: b.hi, m: b.m });
  }
  return out;
}

/**
 * Wall geometry in columns along its length. Columns break at opening edges, profile corners and wherever the
 * top crosses a band or opening height, so every piece is a trapezoid: flat bottom, flat or sloped top.
 * Handles raked and gabled tops, cladding bands, the plinth band, the plan cut, and per-face mitred ends.
 */
export function buildWallColumns(
  wall: Wall,
  ops: Opening[],
  level: Level,
  levels: Record<Id, Level>,
  joint: WallJoint,
  cutY?: number,
  profile?: ProfilePt[],
): Built | null {
  const { len, tx, tz, nx, nz } = wallVec(wall);
  if (len < 1e-4) return null;
  const h = wall.thickness / 2;
  const P = (a: number, s: number, y: number): V3 => [wall.start.x + tx * a + nx * s, y, wall.start.z + tz * a + nz * s];
  const mats: Id[] = [wall.finishA, wall.finishB, wall.capMaterialId, wall.plinth?.materialId ?? wall.finishA, CUT_ID];
  const A = 0, B = 1, CAP = 2, PLINTH = 3, CUT = 4;
  const matIndex = (id: Id) => {
    const i = mats.indexOf(id, 5);
    if (i >= 0) return i;
    mats.push(id);
    return mats.length - 1;
  };
  const base = wallBase(wall, level);
  const prof = profile ?? baseProfile(wall, level, levels);
  const top = (a: number) => {
    const t = profileAt(prof, a);
    return cutY !== undefined ? Math.min(t, cutY) : t;
  };

  // material bands per face
  const bandsFor = (side: 'A' | 'B'): Band[] => {
    let bands: Band[] = [{ lo: -Infinity, hi: Infinity, m: side === 'A' ? A : B }];
    if (wall.plinth) bands = paint(bands, -Infinity, level.elevation + wall.plinth.top, PLINTH);
    if (wall.cladding?.side === side) for (const z of wall.cladding.zones) bands = paint(bands, level.elevation + z.z0, level.elevation + z.z1, matIndex(z.materialId));
    return bands;
  };
  const bandsA = bandsFor('A');
  const bandsB = bandsFor('B');

  const opsR = ops
    .filter((o) => o.wallId === wall.id)
    .map((o) => ({
      a0: Math.max(0, Math.min(len, o.offset)),
      a1: Math.max(0, Math.min(len, o.offset + o.width)),
      y0: Math.max(base, level.elevation + o.sill),
      y1: level.elevation + o.sill + o.height,
      arch: o.arch && o.arch > 1e-4 ? Math.min(o.arch, o.height) : 0,
      rake: o.headRake ?? 0,
    }))
    .filter((o) => o.a1 - o.a0 > 1e-4 && o.y1 - o.y0 > 1e-4);

  // horizontal heights a sloped top may cross
  const H = new Set<number>([base]);
  for (const b of [...bandsA, ...bandsB]) for (const v of [b.lo, b.hi]) if (Number.isFinite(v)) H.add(v);
  for (const o of opsR) H.add(o.y0), H.add(o.y1), o.arch && H.add(o.y1 - o.arch);
  if (cutY !== undefined) H.add(cutY);

  // arched heads are cut in slices so each column sees a straight piece of the arc
  const ARCH_SLICES = 16;
  const archCols = opsR.filter((o) => o.arch).flatMap((o) => Array.from({ length: ARCH_SLICES - 1 }, (_, k) => o.a0 + ((o.a1 - o.a0) * (k + 1)) / ARCH_SLICES));
  let xs = [0, len, ...prof.map((p) => p.a).filter((a) => a > 0 && a < len), ...opsR.flatMap((o) => [o.a0, o.a1]), ...archCols];
  xs = [...new Set(xs.map((x) => Math.round(x * 1e7) / 1e7))].sort((a, b) => a - b);
  const extra: number[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const p = xs[i];
    const q = xs[i + 1];
    const tp = top(p);
    const tq = top(q);
    for (const y of H) if ((tp - y) * (tq - y) < -1e-12) extra.push(p + ((q - p) * (tp - y)) / (tp - tq));
  }
  xs = [...new Set([...xs, ...extra].map((x) => Math.round(x * 1e7) / 1e7))].sort((a, b) => a - b);

  const headAt = (o: (typeof opsR)[number], a: number) => {
    if (o.rake) return o.y1 + (o.rake * Math.max(0, Math.min(1, (a - o.a0) / (o.a1 - o.a0))));
    if (!o.arch) return o.y1;
    const w = o.a1 - o.a0;
    const r = o.arch;
    const R = (w * w) / 4 / (2 * r) + r / 2;
    const mid = (o.a0 + o.a1) / 2;
    const d = Math.min(Math.abs(a - mid), w / 2);
    return o.y1 - R + Math.sqrt(Math.max(0, R * R - d * d));
  };
  const mb = new MeshBuilder();
  const n = xs.length - 1;
  /** bottom of a solid piece: flat, or the underside of an arch (values at the column's two edges) */
  type Iv = { lo: number; lo2?: number; hi: number | 'top' };
  const solidAt = (c0: number, c1: number): Iv[] => {
    const mid = (c0 + c1) / 2;
    const tm = top(mid);
    if (tm <= base + 1e-6) return [];
    let ivs: Iv[] = [{ lo: base, hi: 'top' }];
    for (const o of opsR) {
      if (!(o.a0 <= c0 + 1e-7 && o.a1 >= c1 - 1e-7)) continue;
      const next: Iv[] = [];
      for (const iv of ivs) {
        const hiV = iv.hi === 'top' ? tm : iv.hi;
        if (Math.max(o.y1, o.y1 + o.rake) <= iv.lo || o.y0 >= hiV) {
          next.push(iv);
          continue;
        }
        if (o.y0 > iv.lo + 1e-6) next.push({ lo: iv.lo, hi: o.y0 });
        const h0 = headAt(o, c0);
        const h1 = headAt(o, c1);
        // a raked head under a raked top: solid wherever the head is below the top at either edge of the column
        const hi0 = iv.hi === 'top' ? top(c0) : iv.hi;
        const hi1 = iv.hi === 'top' ? top(c1) : iv.hi;
        const some = o.rake ? h0 < hi0 - 1e-6 || h1 < hi1 - 1e-6 : Math.max(h0, h1) < hiV - 1e-6;
        if (some) next.push(o.arch || o.rake ? { lo: Math.max(Math.min(h0, hi0), iv.lo), lo2: Math.max(Math.min(h1, hi1), iv.lo), hi: iv.hi } : { lo: o.y1, hi: iv.hi });
      }
      ivs = next;
    }
    return ivs;
  };

  const face = (side: 'A' | 'B', a0: number, a1: number, ivs: Iv[], tmid: number) => {
    const s = side === 'A' ? h : -h;
    const out: V3 = side === 'A' ? [nx, 0, nz] : [-nx, 0, -nz];
    for (const iv of ivs) {
      const loA = iv.lo;
      const loB = iv.lo2 ?? iv.lo;
      for (const b of side === 'A' ? bandsA : bandsB) {
        const lo = Math.max(Math.min(loA, loB), b.lo);
        const l0 = Math.max(loA, b.lo);
        const l1 = Math.max(loB, b.lo);
        const ivHi = iv.hi === 'top' ? tmid : iv.hi;
        if (b.hi <= lo + 1e-7 || ivHi <= lo + 1e-7) continue;
        const sloped = iv.hi === 'top' && b.hi >= tmid - 1e-7;
        const y0a = lo;
        const hiFlat = Math.min(ivHi, b.hi);
        const ya1 = sloped ? top(a0) : hiFlat;
        const yb1 = sloped ? top(a1) : hiFlat;
        if (Math.max(ya1, yb1) <= lo + 1e-7) continue;
        void y0a;
        mb.quad(b.m, [P(a0, s, l0), P(a1, s, l1), P(a1, s, Math.max(yb1, l1)), P(a0, s, Math.max(ya1, l0))], out);
      }
    }
  };

  for (let i = 0; i < n; i++) {
    const c0 = xs[i];
    const c1 = xs[i + 1];
    if (c1 - c0 < 1e-6) continue;
    const ivs = solidAt(c0, c1);
    if (!ivs.length) continue;
    const tmid = top((c0 + c1) / 2);
    const aA0 = i === 0 ? joint.startA : c0;
    const aB0 = i === 0 ? joint.startB : c0;
    const aA1 = i === n - 1 ? joint.endA : c1;
    const aB1 = i === n - 1 ? joint.endB : c1;
    face('A', aA0, aA1, ivs, tmid);
    face('B', aB0, aB1, ivs, tmid);
    // top cap (or the plan cut)
    if (ivs[ivs.length - 1].hi === 'top') {
      const atCut = cutY !== undefined && Math.abs(top(c0) - cutY) < 1e-7 && Math.abs(top(c1) - cutY) < 1e-7;
      mb.quad(atCut ? CUT : CAP, [P(aB0, -h, top(aB0)), P(aB1, -h, top(aB1)), P(aA1, h, top(aA1)), P(aA0, h, top(aA0))], [0, 1, 0]);
    }
    // undersides above openings and tops of sills
    for (let k = 0; k < ivs.length; k++) {
      const iv = ivs[k];
      if (iv.lo > base + 1e-6) {
        const l1 = iv.lo2 ?? iv.lo;
        mb.quad(CAP, [P(c0, -h, iv.lo), P(c1, -h, l1), P(c1, h, l1), P(c0, h, iv.lo)], [0, -1, 0]);
      }
      if (iv.hi !== 'top' && k === ivs.length - 1) mb.quad(CAP, [P(c0, -h, iv.hi), P(c1, -h, iv.hi), P(c1, h, iv.hi), P(c0, h, iv.hi)], [0, 1, 0]);
      else if (iv.hi !== 'top' && ivs[k + 1] && ivs[k + 1].lo > iv.hi + 1e-6) mb.quad(CAP, [P(c0, -h, iv.hi), P(c1, -h, iv.hi), P(c1, h, iv.hi), P(c0, h, iv.hi)], [0, 1, 0]);
    }
  }

  // jambs: the sides of each opening through the wall
  for (const o of opsR) {
    for (const [a, dir] of [[o.a0, 1], [o.a1, -1]] as const) {
      const y1 = Math.min(o.arch ? o.y1 - o.arch : headAt(o, a), top(a));
      if (y1 <= o.y0 + 1e-6) continue;
      mb.quad(CAP, [P(a, -h, o.y0), P(a, h, o.y0), P(a, h, y1), P(a, -h, y1)], [tx * dir, 0, tz * dir]);
    }
  }

  // ends: square at free ends, along the mitre where a taller wall closes itself
  const endFace = (atStart: boolean) => {
    const aA = atStart ? joint.startA : joint.endA;
    const aB = atStart ? joint.startB : joint.endB;
    const c0 = atStart ? xs[0] : xs[n - 1];
    const c1 = atStart ? xs[1] : xs[n];
    for (const iv of solidAt(c0, c1)) {
      const yA = iv.hi === 'top' ? top(aA) : iv.hi;
      const yB = iv.hi === 'top' ? top(aB) : iv.hi;
      const ex = aA - aB;
      const nl = Math.hypot(ex, 2 * h) || 1;
      const sgn = atStart ? -1 : 1;
      const ax = (sgn * 2 * h) / nl;
      const as = (-sgn * ex) / nl;
      mb.quad(CAP, [P(aB, -h, iv.lo), P(aA, h, iv.lo), P(aA, h, yA), P(aB, -h, yB)], [tx * ax + nx * as, 0, tz * ax + nz * as]);
    }
  };
  if (n >= 1 && (!joint.joinedStart || joint.capStart)) endFace(true);
  if (n >= 1 && (!joint.joinedEnd || joint.capEnd)) endFace(false);

  // junction core where three or more walls end at one point
  if (joint.core) {
    const c = joint.core;
    const y1 = cutY !== undefined ? Math.min(c.y1, cutY) : c.y1;
    if (y1 > c.y0 + 1e-4) mb.polygon(cutY !== undefined && y1 === cutY ? CUT : CAP, c.poly, y1, true);
  }
  if (mb.isEmpty) return null;
  return { geometry: mb.build(), materialIds: mats };
}
