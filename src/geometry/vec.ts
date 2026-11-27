import type { Vec2 } from '../model/types';

/** Small plan-vector helpers. Plan points are world (x, z). Pure, no allocation tricks. */

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, z: a.z + b.z });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, z: a.z - b.z });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, z: a.z * s });
export const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.z * b.z;
export const cross = (a: Vec2, b: Vec2) => a.x * b.z - a.z * b.x;
export const len = (a: Vec2) => Math.hypot(a.x, a.z);
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
export const norm = (a: Vec2): Vec2 => {
  const l = len(a);
  return l > 1e-12 ? { x: a.x / l, z: a.z / l } : { x: 0, z: 0 };
};
/** Rotate +90 degrees in the plan's angle sense (angle = atan2(z, x)). */
export const left = (a: Vec2): Vec2 => ({ x: -a.z, z: a.x });
export const right = (a: Vec2): Vec2 => ({ x: a.z, z: -a.x });
export const angleOf = (a: Vec2) => Math.atan2(a.z, a.x);

/** Signed area: positive when the loop turns in the +angle direction. */
export function signedArea(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.x * q.z - q.x * p.z;
  }
  return a / 2;
}

/** Intersection of two infinite lines p + u*s and q + v*t. Null when (nearly) parallel. */
export function lineIntersect(p: Vec2, u: Vec2, q: Vec2, v: Vec2): Vec2 | null {
  const d = cross(u, v);
  if (Math.abs(d) < 1e-9) return null;
  const s = cross(sub(q, p), v) / d;
  return { x: p.x + u.x * s, z: p.z + u.z * s };
}

/** Segment intersection parameters (s on ab, t on cd), or null when parallel or outside. */
export function segmentIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2, eps = 1e-9): { s: number; t: number; p: Vec2 } | null {
  const r = sub(b, a);
  const q = sub(d, c);
  const den = cross(r, q);
  if (Math.abs(den) < 1e-12) return null;
  const ac = sub(c, a);
  const s = cross(ac, q) / den;
  const t = cross(ac, r) / den;
  if (s < -eps || s > 1 + eps || t < -eps || t > 1 + eps) return null;
  return { s, t, p: { x: a.x + r.x * s, z: a.z + r.z * s } };
}

/** Closest point on segment ab to p, with its parameter along ab (0..1). */
export function projectToSegment(p: Vec2, a: Vec2, b: Vec2): { p: Vec2; t: number; d: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  const q = lerp(a, b, t);
  return { p: q, t, d: dist(p, q) };
}
