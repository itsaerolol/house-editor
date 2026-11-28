import type { Door, FurnitureInstance, Id, Project, Vec2, Wall } from '../model/types';
import { openingOutside, swingDirection } from '../model/openingSide';
import { CATALOG_BY_ID } from '../model/catalog';

/**
 * Furnishing helpers on the plan (pure). Catalog items face +z locally; three.js rotateY(θ) turns local +z
 * toward world (sin θ, cos θ).
 */

export interface WallSnap {
  position: Vec2;
  rotationY: number;
  wallId: Id;
}

/** World corners of an item's footprint. */
export function footprint(pos: Vec2, rotationY: number, w: number, d: number): Vec2[] {
  const c = Math.cos(rotationY);
  const s = Math.sin(rotationY);
  const at = (x: number, z: number) => ({ x: pos.x + x * c + z * s, z: pos.z - x * s + z * c });
  return [at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(-w / 2, d / 2)];
}

/**
 * Pull an item against the nearest wall face within `reach` of its back, turned to face away from the wall,
 * sliding along the wall with the cursor and kept inside the face's length. Null when no wall is near.
 */
export function snapToWall(cursor: Vec2, size: { w: number; d: number }, walls: Wall[], reach = 0.45): WallSnap | null {
  let best: (WallSnap & { dist: number }) | null = null;
  for (const w of walls) {
    if (w.kind === 'rail' || w.kind === 'divider') continue;
    const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
    if (L < size.w) continue;
    const t = { x: (w.end.x - w.start.x) / L, z: (w.end.z - w.start.z) / L };
    for (const side of [1, -1]) {
      const n = { x: -t.z * side, z: t.x * side };
      const off = w.thickness / 2;
      const rel = { x: cursor.x - w.start.x, z: cursor.z - w.start.z };
      const along = rel.x * t.x + rel.z * t.z;
      const away = rel.x * n.x + rel.z * n.z - off; // distance from this face into the room
      // the item's centre sits d/2 off the face: accept cursors from the face out to a little past that
      if (away < -0.05 || away > size.d / 2 + reach) continue;
      const a = Math.max(size.w / 2, Math.min(L - size.w / 2, along));
      const dist = Math.abs(away - size.d / 2);
      if (best && dist >= best.dist) continue;
      const gap = 0.005;
      const position = { x: w.start.x + t.x * a + n.x * (off + gap + size.d / 2), z: w.start.z + t.z * a + n.z * (off + gap + size.d / 2) };
      best = { position, rotationY: Math.atan2(n.x, n.z), wallId: w.id, dist };
    }
  }
  return best && { position: best.position, rotationY: best.rotationY, wallId: best.wallId };
}

/** Quarter-disc a door leaf sweeps (as a convex polygon), per leaf. */
export function swingSectors(door: Door, wall: Wall, rooms: Vec2[][]): Vec2[][] {
  if (door.style !== 'single' && door.style !== 'double') return [];
  const L = Math.hypot(wall.end.x - wall.start.x, wall.end.z - wall.start.z) || 1;
  const u = { x: (wall.end.x - wall.start.x) / L, z: (wall.end.z - wall.start.z) / L };
  const sw = swingDirection(wall, openingOutside(door, wall, rooms));
  const face = wall.thickness / 2;
  const sector = (s: number, width: number, dir: 1 | -1): Vec2[] => {
    const pivot = { x: wall.start.x + u.x * s + sw.x * face, z: wall.start.z + u.z * s + sw.z * face };
    const pts: Vec2[] = [pivot];
    for (let k = 0; k <= 8; k++) {
      const a = (k / 8) * (Math.PI / 2);
      const dx = u.x * dir * Math.cos(a) + sw.x * Math.sin(a);
      const dz = u.z * dir * Math.cos(a) + sw.z * Math.sin(a);
      pts.push({ x: pivot.x + dx * width, z: pivot.z + dz * width });
    }
    return pts;
  };
  const s0 = door.offset;
  const s1 = door.offset + door.width;
  if (door.style === 'single') return [door.hinge === 'start' ? sector(s0, door.width, 1) : sector(s1, door.width, -1)];
  return [sector(s0, door.width / 2, 1), sector(s1, door.width / 2, -1)];
}

/** Separating-axis test for two convex polygons (shrunk a hair so touching does not count). */
export function convexOverlap(a: Vec2[], b: Vec2[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const nx = -(q.z - p.z);
      const nz = q.x - p.x;
      if (nx * nx + nz * nz < 1e-18) continue;
      let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
      for (const v of a) {
        const d = v.x * nx + v.z * nz;
        amin = Math.min(amin, d); amax = Math.max(amax, d);
      }
      for (const v of b) {
        const d = v.x * nx + v.z * nz;
        bmin = Math.min(bmin, d); bmax = Math.max(bmax, d);
      }
      const eps = 1e-3 * Math.hypot(nx, nz);
      if (amax <= bmin + eps || bmax <= amin + eps) return false;
    }
  }
  return true;
}

/** Furniture low enough to pass under a door leaf (rugs, mats). */
const underLeaf = (f: FurnitureInstance) => f.elevation + f.size.h < 0.03 || /rug|mat\b/i.test(CATALOG_BY_ID[f.catalogId]?.name ?? f.name);

export interface SwingClash {
  doorId: Id;
  furnitureId: Id;
}

/** Every door whose swing runs into a piece of furniture on its level. */
export function swingClashes(p: Pick<Project, 'openings' | 'walls' | 'furniture' | 'rooms'>, levelId?: Id): SwingClash[] {
  const out: SwingClash[] = [];
  for (const o of Object.values(p.openings)) {
    if (o.kind !== 'door' || o.hidden) continue;
    const w = p.walls[o.wallId];
    if (!w || (levelId && w.levelId !== levelId)) continue;
    const rooms = Object.values(p.rooms).filter((r) => r.levelId === w.levelId).map((r) => r.outline);
    const sectors = swingSectors(o, w, rooms);
    if (!sectors.length) continue;
    for (const f of Object.values(p.furniture)) {
      if (f.levelId !== w.levelId || f.hidden || underLeaf(f)) continue;
      const fp = footprint(f.position, f.rotationY, f.size.w, f.size.d);
      if (sectors.some((s) => convexOverlap(s, fp))) out.push({ doorId: o.id, furnitureId: f.id });
    }
  }
  return out;
}
