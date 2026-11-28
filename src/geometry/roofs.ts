import type { Vec2 } from '../model/types';
import { signedArea } from './vec';

/**
 * Roofs as convex solids. A roof has a convex footprint (its wall-top line, counter-clockwise) and per-edge types:
 *  eave edges carry a plane that rises inward at that edge's pitch from the wall-top height;
 *  gable edges carry no plane (a vertical gable end closes them).
 * The roof surface is the lower envelope of the eave planes (the straight skeleton of a convex footprint).
 * Several roofs combine as a union: a face is hidden wherever another roof's surface is higher, which is what
 * makes valleys, cross gables and dormers.
 */

export interface RoofEdgeSpec {
  type: 'eave' | 'gable';
  /** rise per run */
  pitch: number;
  /** horizontal overhang past the wall-top line */
  overhang: number;
  /** this edge's plate sits this much above the roof's base (main block: front plate higher than rear) */
  lift?: number;
}

/** y = a*x + b*z + c */
export interface Plane {
  a: number;
  b: number;
  c: number;
}

export interface RoofSolid {
  /** wall-top line, CCW (positive signed area) */
  line: Vec2[];
  edges: RoofEdgeSpec[];
  /** eave planes by edge index (null for gables) */
  planes: (Plane | null)[];
  /** footprint grown by each edge's overhang */
  outer: Vec2[];
  /** wall-top height (world y) where the planes start */
  base: number;
  /** outline that takes other roofs away beneath this one (default: `outer`). A dormer only cuts along its walls. */
  cut?: Vec2[];
}

export const planeAt = (pl: Plane, p: Vec2) => pl.a * p.x + pl.b * p.z + pl.c;

/** Half-plane a*x + b*z + c <= 0. */
export interface HalfPlane {
  a: number;
  b: number;
  c: number;
}

export function clipConvex(poly: Vec2[], h: HalfPlane): Vec2[] {
  const out: Vec2[] = [];
  const f = (p: Vec2) => h.a * p.x + h.b * p.z + h.c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const fp = f(p);
    const fq = f(q);
    if (fp <= 1e-12) out.push(p);
    if ((fp < -1e-12 && fq > 1e-12) || (fp > 1e-12 && fq < -1e-12)) {
      const t = fp / (fp - fq);
      out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
    }
  }
  return dedupe(out);
}

function dedupe(poly: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of poly) if (!out.length || Math.hypot(out[out.length - 1].x - p.x, out[out.length - 1].z - p.z) > 1e-9) out.push(p);
  if (out.length > 1 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].z - out[out.length - 1].z) <= 1e-9) out.pop();
  return out.length >= 3 && Math.abs(signedArea(out)) > 1e-10 ? out : [];
}

/** Is the polygon convex (allowing collinear points)? */
export function isConvex(poly: Vec2[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = poly[(i + 2) % poly.length];
    const cr = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    if (Math.abs(cr) < 1e-12) continue;
    if (sign === 0) sign = Math.sign(cr);
    else if (Math.sign(cr) !== sign) return false;
  }
  return true;
}

export function makeSolid(footprint: Vec2[], edges: RoofEdgeSpec[], base: number): RoofSolid {
  const ccw = signedArea(footprint) >= 0;
  const line = ccw ? footprint : [...footprint].reverse();
  // edge i runs line[i] -> line[i+1]; reversing the loop reverses which spec belongs to which edge
  const specs = ccw ? edges : footprint.map((_, i) => edges[(footprint.length - 2 - i + footprint.length) % footprint.length]);
  const n = line.length;
  const planes: (Plane | null)[] = [];
  const offLines: { p: Vec2; d: Vec2 }[] = [];
  for (let i = 0; i < n; i++) {
    const p = line[i];
    const q = line[(i + 1) % n];
    const L = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    const d = { x: (q.x - p.x) / L, z: (q.z - p.z) / L };
    // inward normal of a CCW loop is the left of the edge
    const m = { x: -d.z, z: d.x };
    const e = specs[i] ?? { type: 'eave', pitch: 0.5, overhang: 0.3 };
    planes.push(e.type === 'eave' ? { a: e.pitch * m.x, b: e.pitch * m.z, c: base + (e.lift ?? 0) - e.pitch * (m.x * p.x + m.z * p.z) } : null);
    offLines.push({ p: { x: p.x - m.x * e.overhang, z: p.z - m.z * e.overhang }, d });
  }
  const outer: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const A = offLines[(i - 1 + n) % n];
    const B = offLines[i];
    const den = A.d.x * B.d.z - A.d.z * B.d.x;
    if (Math.abs(den) < 1e-12) {
      outer.push(B.p);
      continue;
    }
    const t = ((B.p.x - A.p.x) * B.d.z - (B.p.z - A.p.z) * B.d.x) / den;
    outer.push({ x: A.p.x + A.d.x * t, z: A.p.z + A.d.z * t });
  }
  return { line, edges: specs, planes, outer, base };
}

/** Roof surface height at p (lower envelope of the eave planes), or null outside the roof. */
export function solidHeight(s: RoofSolid, p: Vec2): number | null {
  if (!insideConvex(s.outer, p)) return null;
  let h = Infinity;
  for (const pl of s.planes) if (pl) h = Math.min(h, planeAt(pl, p));
  return Number.isFinite(h) ? h : s.base;
}

export function insideConvex(poly: Vec2[], p: Vec2): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if ((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x) < -1e-9) return false;
  }
  return true;
}

/** The plan region where plane i is the lowest of the roof (that plane's face). */
export function faceRegion(s: RoofSolid, i: number): Vec2[] {
  const pi = s.planes[i];
  if (!pi) return [];
  let poly = s.outer;
  for (let j = 0; j < s.planes.length && poly.length; j++) {
    const pj = s.planes[j];
    if (!pj || j === i) continue;
    // keep pi <= pj
    poly = clipConvex(poly, { a: pi.a - pj.a, b: pi.b - pj.b, c: pi.c - pj.c });
  }
  return poly;
}

/**
 * Parts of `face` (lying in plane `pl`) that are not buried under another roof: a convex polygon minus the convex
 * region where `other` is higher, as disjoint convex pieces.
 */
export function subtractHigher(face: Vec2[], pl: Plane, other: RoofSolid): Vec2[][] {
  // region K where other is above pl: inside other's outline and every other plane above pl
  const halfs: HalfPlane[] = [];
  const ring = other.cut ?? other.outer;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    // inside a CCW loop: cross(b-a, p-a) >= 0  ->  -(...) <= 0
    halfs.push({ a: b.z - a.z, b: -(b.x - a.x), c: -((b.z - a.z) * a.x - (b.x - a.x) * a.z) });
  }
  const qs = other.planes.filter((q): q is Plane => !!q);
  if (!qs.length) qs.push({ a: 0, b: 0, c: other.base });
  for (const q of qs) halfs.push({ a: pl.a - q.a, b: pl.b - q.b, c: pl.c - q.c + 1e-6 });
  const pieces: Vec2[][] = [];
  let rest = face;
  for (const h of halfs) {
    if (!rest.length) break;
    // outside this half-plane (and inside the earlier ones) is not covered
    const out = clipConvex(rest, { a: -h.a, b: -h.b, c: -h.c });
    if (out.length) pieces.push(out);
    rest = clipConvex(rest, h);
  }
  return pieces;
}

/** Visible pieces of every face of `solids[k]`, with their planes, after the other roofs take their share. */
export function visibleFaces(solids: RoofSolid[], k: number): { plane: Plane; edge: number; pieces: Vec2[][] }[] {
  const s = solids[k];
  const out: { plane: Plane; edge: number; pieces: Vec2[][] }[] = [];
  const flat = s.planes.every((p) => !p);
  (flat ? [{ a: 0, b: 0, c: s.base } as Plane] : s.planes).forEach((pl, i) => {
    if (!pl) return;
    let pieces = (flat ? [s.outer] : [faceRegion(s, i)]).filter((p) => p.length);
    solids.forEach((o, j) => {
      if (j === k) return;
      pieces = pieces.flatMap((pc) => subtractHigher(pc, pl, o));
    });
    if (pieces.length) out.push({ plane: pl, edge: i, pieces });
  });
  return out;
}

/** Height of the union of roofs at p (the highest surface), or null when no roof covers p. */
export function unionHeight(solids: RoofSolid[], p: Vec2): number | null {
  let best: number | null = null;
  for (const s of solids) {
    const h = solidHeight(s, p);
    if (h !== null && (best === null || h > best)) best = h;
  }
  return best;
}
