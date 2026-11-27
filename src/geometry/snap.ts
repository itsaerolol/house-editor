import type { Vec2 } from '../model/types';
import { add, dist, dot, lerp, norm, projectToSegment, scale, sub } from './vec';

/**
 * Plan snapping for drawing and dragging. Priority, strongest first:
 * endpoint, midpoint, extension-line crossing, angle ray (+ extension or grid length), on-wall, extension, grid.
 */

export type SnapKind = 'endpoint' | 'midpoint' | 'crossing' | 'angle' | 'wall' | 'extension' | 'grid' | 'free';

export interface SnapGuide {
  a: Vec2;
  b: Vec2;
  kind: 'angle' | 'extension' | 'wall';
}

export interface SnapResult {
  p: Vec2;
  kind: SnapKind;
  guides: SnapGuide[];
  /** wall the point landed on (endpoint, midpoint or on-wall snaps) */
  wallId?: string;
}

export interface SnapSegment {
  id: string;
  a: Vec2;
  b: Vec2;
}

export interface SnapOptions {
  /** previous point of the chain being drawn: enables angle snapping */
  anchor?: Vec2 | null;
  segments: SnapSegment[];
  /** extra points to snap to (corners not on segments) */
  points?: Vec2[];
  /** grid spacing in meters, 0 = off */
  grid: number;
  /** angle step in degrees (15 gives 15/30/45/60/90...), 0 = off */
  angleStep: number;
  /** pick radius in meters (screen radius divided by zoom) */
  radius: number;
  /** set false to turn every snap off (the Alt key) */
  enabled?: boolean;
}

const GUIDE_LEN = 60;

export function snapPoint(raw: Vec2, o: SnapOptions): SnapResult {
  if (o.enabled === false) return { p: { ...raw }, kind: 'free', guides: [] };
  const r = o.radius;
  const ends: { p: Vec2; id?: string }[] = [];
  for (const s of o.segments) ends.push({ p: s.a, id: s.id }, { p: s.b, id: s.id });
  for (const p of o.points ?? []) ends.push({ p });

  // 1. endpoints
  let best: { p: Vec2; id?: string } | null = null;
  let bd = r;
  for (const e of ends) {
    const d = dist(raw, e.p);
    if (d < bd) {
      bd = d;
      best = e;
    }
  }
  if (best) return { p: { ...best.p }, kind: 'endpoint', guides: [], wallId: best.id };

  // 2. midpoints
  for (const s of o.segments) {
    const m = lerp(s.a, s.b, 0.5);
    if (dist(raw, m) < r * 0.8) return { p: m, kind: 'midpoint', guides: [], wallId: s.id };
  }

  // extension lines: horizontal and vertical through every endpoint (and the anchor)
  const exPts = ends.map((e) => e.p);
  let exX: Vec2 | null = null; // a point sharing x (vertical guide)
  let exZ: Vec2 | null = null; // a point sharing z (horizontal guide)
  let dx = r;
  let dz = r;
  for (const p of exPts) {
    if (o.anchor && dist(p, o.anchor) < 1e-6) continue;
    const ax = Math.abs(raw.x - p.x);
    const az = Math.abs(raw.z - p.z);
    if (ax < dx) {
      dx = ax;
      exX = p;
    }
    if (az < dz) {
      dz = az;
      exZ = p;
    }
  }
  const vGuide = (p: Vec2, y: number): SnapGuide => ({ a: p, b: { x: p.x, z: y }, kind: 'extension' });
  const hGuide = (p: Vec2, x: number): SnapGuide => ({ a: p, b: { x, z: p.z }, kind: 'extension' });

  // 3. two extension lines cross
  if (exX && exZ) {
    const p = { x: exX.x, z: exZ.z };
    return { p, kind: 'crossing', guides: [vGuide(exX, p.z), hGuide(exZ, p.x)] };
  }

  // 4. angle ray from the anchor
  if (o.anchor && o.angleStep > 0) {
    const v = sub(raw, o.anchor);
    const L = Math.hypot(v.x, v.z);
    if (L > r) {
      const step = (o.angleStep * Math.PI) / 180;
      const ang = Math.round(Math.atan2(v.z, v.x) / step) * step;
      const u = { x: Math.cos(ang), z: Math.sin(ang) };
      const along = dot(v, u);
      const off = Math.abs(v.x * u.z - v.z * u.x);
      if (along > 0 && off < r) {
        const ray: SnapGuide = { a: o.anchor, b: add(o.anchor, scale(u, GUIDE_LEN)), kind: 'angle' };
        // ray meets an extension line
        const ex = exX ?? exZ;
        if (ex) {
          const useX = !!exX;
          const den = useX ? u.x : u.z;
          if (Math.abs(den) > 1e-6) {
            const s = useX ? (ex.x - o.anchor.x) / u.x : (ex.z - o.anchor.z) / u.z;
            if (s > 0) {
              const p = add(o.anchor, scale(u, s));
              return { p, kind: 'angle', guides: [ray, useX ? vGuide(ex, p.z) : hGuide(ex, p.x)] };
            }
          }
        }
        // ray meets a wall
        for (const sg of o.segments) {
          const pr = projectToSegment(raw, sg.a, sg.b);
          if (pr.d < r * 0.6) {
            const w = sub(sg.b, sg.a);
            const den = u.x * w.z - u.z * w.x;
            if (Math.abs(den) > 1e-9) {
              const q = sub(sg.a, o.anchor);
              const s = (q.x * w.z - q.z * w.x) / den;
              const t = (q.x * u.z - q.z * u.x) / den;
              if (s > 0 && t >= 0 && t <= 1) return { p: add(o.anchor, scale(u, s)), kind: 'wall', guides: [ray], wallId: sg.id };
            }
          }
        }
        const len = o.grid > 0 ? Math.max(o.grid, Math.round(along / o.grid) * o.grid) : along;
        return { p: add(o.anchor, scale(u, len)), kind: 'angle', guides: [ray] };
      }
    }
  }

  // 5. on a wall
  let wb: { p: Vec2; id: string; d: number } | null = null;
  for (const s of o.segments) {
    const pr = projectToSegment(raw, s.a, s.b);
    if (pr.d < r * 0.6 && (!wb || pr.d < wb.d)) wb = { p: pr.p, id: s.id, d: pr.d };
  }
  if (wb) {
    const s = o.segments.find((x) => x.id === wb!.id)!;
    return { p: wb.p, kind: 'wall', guides: [{ a: s.a, b: s.b, kind: 'wall' }], wallId: wb.id };
  }

  // 6. one extension line (grid along it)
  const g = (v: number) => (o.grid > 0 ? Math.round(v / o.grid) * o.grid : v);
  if (exX) {
    const p = { x: exX.x, z: g(raw.z) };
    return { p, kind: 'extension', guides: [vGuide(exX, p.z)] };
  }
  if (exZ) {
    const p = { x: g(raw.x), z: exZ.z };
    return { p, kind: 'extension', guides: [hGuide(exZ, p.x)] };
  }

  // 7. grid
  if (o.grid > 0) return { p: { x: g(raw.x), z: g(raw.z) }, kind: 'grid', guides: [] };
  return { p: { ...raw }, kind: 'free', guides: [] };
}

/** Point at a typed length from the anchor, along the current drawing direction. */
export function pointAtLength(anchor: Vec2, toward: Vec2, length: number): Vec2 {
  const u = norm(sub(toward, anchor));
  if (u.x === 0 && u.z === 0) return { x: anchor.x + length, z: anchor.z };
  return add(anchor, scale(u, length));
}
