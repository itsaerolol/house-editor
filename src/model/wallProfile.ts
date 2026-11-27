import type { Id, Level, Wall } from './types';

/**
 * A wall's top as a piecewise-linear line along its length: points {a: meters from start, y: world height}.
 * Sources, strongest first: an explicit `topProfile`, per-end heights, the level (or `topLevelId`) top.
 * `extra` raises it where it is lower (walls filling up to a vaulted ceiling).
 */
export interface ProfilePt {
  a: number;
  y: number;
}

export function wallLen(w: Wall) {
  return Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
}

export function baseProfile(w: Wall, level: Level, levels: Record<Id, Level>): ProfilePt[] {
  const L = wallLen(w);
  if (w.topProfile && w.topProfile.length >= 2) {
    const pts = [...w.topProfile].sort((p, q) => p[0] - q[0]).map(([s, h]) => ({ a: s, y: level.elevation + h }));
    if (pts[0].a > 0) pts.unshift({ a: 0, y: pts[0].y });
    if (pts[pts.length - 1].a < L) pts.push({ a: L, y: pts[pts.length - 1].y });
    return pts;
  }
  if (w.topLevelId && levels[w.topLevelId]) {
    const t = levels[w.topLevelId];
    const y = t.elevation + t.ceilingHeight;
    return [{ a: 0, y }, { a: L, y }];
  }
  const h0 = w.height ?? level.ceilingHeight;
  const h1 = w.heightEnd ?? h0;
  return [{ a: 0, y: level.elevation + h0 }, { a: L, y: level.elevation + h1 }];
}

/** Height of the profile at `a`; beyond the ends the end segments continue (mitred corners on raked walls). */
export function profileAt(pts: ProfilePt[], a: number): number {
  if (pts.length === 1) return pts[0].y;
  let i = 0;
  if (a <= pts[0].a) i = 0;
  else if (a >= pts[pts.length - 1].a) i = pts.length - 2;
  else while (i < pts.length - 2 && a > pts[i + 1].a) i++;
  const p = pts[i];
  const q = pts[i + 1];
  const d = q.a - p.a;
  if (Math.abs(d) < 1e-12) return Math.max(p.y, q.y);
  return p.y + ((q.y - p.y) * (a - p.a)) / d;
}

/** Upper envelope of two profiles (exact: adds the crossing points). */
export function maxProfile(p: ProfilePt[], q: ProfilePt[]): ProfilePt[] {
  const xs = [...new Set([...p.map((v) => v.a), ...q.map((v) => v.a)])].sort((a, b) => a - b);
  const out: ProfilePt[] = [];
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i];
    out.push({ a, y: Math.max(profileAt(p, a), profileAt(q, a)) });
    if (i + 1 < xs.length) {
      const b = xs[i + 1];
      const d0 = profileAt(p, a) - profileAt(q, a);
      const d1 = profileAt(p, b) - profileAt(q, b);
      if (d0 * d1 < -1e-12) {
        const t = d0 / (d0 - d1);
        const c = a + (b - a) * t;
        out.push({ a: c, y: profileAt(p, c) });
      }
    }
  }
  return simplify(out);
}

/** Drop points that sit on a straight line between their neighbours. */
export function simplify(pts: ProfilePt[]): ProfilePt[] {
  const out: ProfilePt[] = [];
  for (const p of pts) {
    if (out.length && Math.abs(out[out.length - 1].a - p.a) < 1e-9) {
      out[out.length - 1] = { a: p.a, y: Math.max(out[out.length - 1].y, p.y) };
      continue;
    }
    while (out.length >= 2) {
      const a = out[out.length - 2];
      const b = out[out.length - 1];
      const yi = a.y + ((p.y - a.y) * (b.a - a.a)) / (p.a - a.a || 1e-12);
      if (Math.abs(yi - b.y) < 1e-9) out.pop();
      else break;
    }
    out.push(p);
  }
  return out;
}

export const profileMax = (pts: ProfilePt[]) => Math.max(...pts.map((p) => p.y));

/** Lowest top over [a0, a1] (openings must fit under it). */
export function profileMinOver(pts: ProfilePt[], a0: number, a1: number): number {
  let m = Math.min(profileAt(pts, a0), profileAt(pts, a1));
  for (const p of pts) if (p.a > a0 && p.a < a1) m = Math.min(m, p.y);
  return m;
}
