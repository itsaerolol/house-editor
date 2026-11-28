import type { Id, Level, Room, RoomCeiling, Vec2, Wall } from './types';
import { pointInPoly } from './physics';
import type { ProfilePt } from './wallProfile';
import { maxProfile, simplify } from './wallProfile';

/**
 * Ceiling shapes. Heights are meters above the room's level floor.
 *  flat: at `base`.
 *  gableVault: rises from `base` at both sides toward a ridge along `ridgeAxis` (plan angle, radians) through the
 *    middle of the room, at `pitch` (rise per run). `rise` caps it into a flat top (12/12 up to a 9' flat).
 *  shed: rises from `base` in direction `ridgeAxis` at `pitch` from the room's low edge, capped by `rise`.
 *  tray: flat at `base` around the edge, raised by `rise` inside an inset of `inset`.
 *  followRoof: follows the roof underside above the room (falls back to `base` where there is no roof).
 */
export type { RoomCeiling };
export type CeilingKind = RoomCeiling['kind'];

/** Underside of whatever roof is above a plan point (world y), if any. */
export type RoofUnderside = (p: Vec2) => number | null;

interface Frame {
  /** unit along the ridge / rise direction */
  u: Vec2;
  /** unit across */
  v: Vec2;
  /** projections of the room on u and v */
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

function frameOf(room: Room, axis: number): Frame {
  const u = { x: Math.cos(axis), z: Math.sin(axis) };
  const v = { x: -u.z, z: u.x };
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of room.outline) {
    const a = p.x * u.x + p.z * u.z;
    const b = p.x * v.x + p.z * v.z;
    u0 = Math.min(u0, a); u1 = Math.max(u1, a);
    v0 = Math.min(v0, b); v1 = Math.max(v1, b);
  }
  return { u, v, u0, u1, v0, v1 };
}

/** Effective ceiling description (rooms without one are flat at their old height). */
export function roomCeiling(room: Room, level: Level, levels: Record<Id, Level>): RoomCeiling {
  if (room.ceiling) return room.ceiling;
  if (room.ceilingLevelId && levels[room.ceilingLevelId]) {
    const l = levels[room.ceilingLevelId];
    return { kind: 'flat', base: l.elevation + l.ceilingHeight - level.elevation };
  }
  return { kind: 'flat', base: room.ceilingHeight ?? level.ceilingHeight };
}

/** Ceiling height (world y) at plan point p. */
export function ceilingAt(room: Room, level: Level, levels: Record<Id, Level>, p: Vec2, roof?: RoofUnderside): number {
  const c = roomCeiling(room, level, levels);
  const y0 = level.elevation + c.base;
  const cap = c.rise !== undefined ? y0 + c.rise : Infinity;
  switch (c.kind) {
    case 'gableVault': {
      const f = frameOf(room, c.ridgeAxis ?? 0);
      const mid = (f.v0 + f.v1) / 2;
      const half = c.span !== undefined ? c.span / 2 : (f.v1 - f.v0) / 2;
      const d = Math.abs(p.x * f.v.x + p.z * f.v.z - mid);
      return Math.min(cap, y0 + (c.pitch ?? 0.5) * Math.max(0, half - d));
    }
    case 'shed': {
      const f = frameOf(room, c.ridgeAxis ?? 0);
      const t = p.x * f.u.x + p.z * f.u.z - f.u0;
      return Math.min(cap, y0 + (c.pitch ?? 0.25) * Math.max(0, t));
    }
    case 'followRoof': {
      const r = roof?.(p);
      return r !== null && r !== undefined ? Math.max(y0, r) : y0;
    }
    default:
      return y0;
  }
}

/**
 * Lines (in the ceiling's frame, as offsets along the frame's `v` for gables or `u` for sheds) where the
 * ceiling bends. Between two consecutive lines the ceiling is one plane.
 */
function bendLines(room: Room, c: RoomCeiling): { dir: Vec2; at: number[] } | null {
  if (c.kind === 'gableVault') {
    const f = frameOf(room, c.ridgeAxis ?? 0);
    const mid = (f.v0 + f.v1) / 2;
    const half = c.span !== undefined ? c.span / 2 : (f.v1 - f.v0) / 2;
    const at = [mid];
    // the flat top starts where pitch * (half - |d|) = rise, i.e. |d| = half - rise / pitch
    if (c.rise !== undefined && c.pitch) {
      const dcap = half - c.rise / c.pitch;
      // the ridge sits inside the flat top then, so only the two cap lines bend the surface
      if (dcap > 0) at.splice(0, 1, mid - dcap, mid + dcap);
    }
    return { dir: f.v, at };
  }
  if (c.kind === 'shed') {
    const f = frameOf(room, c.ridgeAxis ?? 0);
    if (c.rise !== undefined && c.pitch) return { dir: f.u, at: [f.u0 + c.rise / c.pitch] };
    return { dir: f.u, at: [] };
  }
  return null;
}

/** Clip a polygon to lo <= dot(p, dir) <= hi (Sutherland-Hodgman, twice). */
function clipStrip(poly: Vec2[], dir: Vec2, lo: number, hi: number): Vec2[] {
  const clip = (pts: Vec2[], keep: (s: number) => boolean, edge: number) => {
    const out: Vec2[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const sa = a.x * dir.x + a.z * dir.z;
      const sb = b.x * dir.x + b.z * dir.z;
      const ia = keep(sa);
      const ib = keep(sb);
      if (ia) out.push(a);
      if (ia !== ib) {
        const t = (edge - sa) / (sb - sa);
        out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      }
    }
    return out;
  };
  let p = poly;
  if (Number.isFinite(lo)) p = clip(p, (s) => s >= lo, lo);
  if (p.length >= 3 && Number.isFinite(hi)) p = clip(p, (s) => s <= hi, hi);
  return p.length >= 3 ? p : [];
}

/** The room outline cut into pieces that are each one plane of the ceiling (flat rooms: the outline). */
export function ceilingPieces(room: Room, level: Level, levels: Record<Id, Level>): Vec2[][] {
  const c = roomCeiling(room, level, levels);
  const lines = bendLines(room, c);
  if (!lines || !lines.at.length) return [room.outline];
  const cuts = [-Infinity, ...[...lines.at].sort((a, b) => a - b), Infinity];
  const out: Vec2[][] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const piece = clipStrip(room.outline, lines.dir, cuts[i], cuts[i + 1]);
    if (piece.length >= 3) out.push(piece);
  }
  return out;
}

/**
 * How high the walls must reach so they meet the ceilings of the rooms on either side, along the wall.
 * Returns a profile (world y) or null when no room needs more than the wall already has.
 */
export function ceilingFill(wall: Wall, rooms: Room[], level: Level, levels: Record<Id, Level>, roof?: RoofUnderside): ProfilePt[] | null {
  const L = Math.hypot(wall.end.x - wall.start.x, wall.end.z - wall.start.z);
  if (L < 1e-6) return null;
  const t = { x: (wall.end.x - wall.start.x) / L, z: (wall.end.z - wall.start.z) / L };
  const n = { x: t.z, z: -t.x };
  let fill: ProfilePt[] | null = null;
  for (const room of rooms) {
    if (room.levelId !== wall.levelId || room.outline.length < 3) continue;
    const c = roomCeiling(room, level, levels);
    if (c.kind === 'flat' && !room.ceiling) continue; // classic rooms: walls already follow the level or topLevelId
    for (const side of [1, -1]) {
      // just inside the face: the wall should meet the ceiling at its own face, not a step into the room
      const off = side * (wall.thickness / 2 + 0.002);
      const at = (a: number): Vec2 => ({ x: wall.start.x + t.x * a + n.x * off, z: wall.start.z + t.z * a + n.z * off });
      // breakpoints: ends, crossings of the room outline, and the ceiling's bend lines
      const xs = new Set<number>([0, L]);
      const o = room.outline;
      for (let i = 0; i < o.length; i++) {
        const p = o[i];
        const q = o[(i + 1) % o.length];
        const ex = q.x - p.x;
        const ez = q.z - p.z;
        const den = t.x * ez - t.z * ex;
        if (Math.abs(den) < 1e-12) continue;
        const s0 = at(0);
        const wx = p.x - s0.x;
        const wz = p.z - s0.z;
        const a = (wx * ez - wz * ex) / den;
        const u = (wx * t.z - wz * t.x) / den;
        if (a > 0 && a < L && u >= -1e-9 && u <= 1 + 1e-9) xs.add(a);
      }
      const lines = bendLines(room, c);
      if (lines) {
        const s0 = at(0);
        const k = t.x * lines.dir.x + t.z * lines.dir.z;
        const d0 = s0.x * lines.dir.x + s0.z * lines.dir.z;
        if (Math.abs(k) > 1e-12) for (const v of lines.at) {
          const a = (v - d0) / k;
          if (a > 0 && a < L) xs.add(a);
        }
      }
      if (c.kind === 'followRoof') for (let a = 0; a < L; a += 0.25) xs.add(a);
      const sorted = [...xs].sort((a, b) => a - b);
      for (let i = 0; i + 1 < sorted.length; i++) {
        const a = sorted[i];
        const b = sorted[i + 1];
        const m = at((a + b) / 2);
        if (!pointInPoly(m.x, m.z, o)) continue;
        // this stretch of the wall faces the room: reach its ceiling here, nowhere else
        const e = 1e-6;
        const seg: ProfilePt[] = [{ a: 0, y: level.elevation }];
        if (a > e) seg.push({ a: a - e, y: level.elevation });
        seg.push({ a, y: ceilingAt(room, level, levels, at(a), roof) }, { a: b, y: ceilingAt(room, level, levels, at(b), roof) });
        if (b < L - e) seg.push({ a: b + e, y: level.elevation });
        seg.push({ a: L, y: level.elevation });
        const prof = simplify(seg);
        fill = fill ? maxProfile(fill, prof) : prof;
      }
    }
  }
  return fill;
}
