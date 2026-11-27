import type { Opening, Vec2, Wall } from './types';
import { pointInPoly } from './physics';

/**
 * Which side of the wall a door or window treats as "outside": +1 if along (-tz, tx) from the wall, else -1.
 * The exterior is the side whose sample point is not inside any room of the level. Doors open toward this side.
 * `swingFlip` on a door mirrors it. Shared by the 3D builder and the 2D plan so both agree.
 */
export function openingOutside(op: Opening, wall: Wall, rooms: Vec2[][]): 1 | -1 {
  const dx = wall.end.x - wall.start.x;
  const dz = wall.end.z - wall.start.z;
  const L = Math.hypot(dx, dz) || 1;
  const tx = dx / L;
  const tz = dz / L;
  const a = op.offset + op.width / 2;
  const px = wall.start.x + tx * a;
  const pz = wall.start.z + tz * a;
  const off = wall.thickness / 2 + 0.4;
  const inside = (x: number, z: number) => rooms.some((r) => pointInPoly(x, z, r));
  const plus = inside(px - tz * off, pz + tx * off);
  const minus = inside(px + tz * off, pz - tx * off);
  const side: 1 | -1 = plus && !minus ? -1 : !plus && minus ? 1 : -1;
  return op.kind === 'door' && op.swingFlip ? (side === 1 ? -1 : 1) : side;
}

/** World direction a door leaf swings toward (unit vector across the wall). */
export function swingDirection(wall: Wall, outside: 1 | -1): Vec2 {
  const dx = wall.end.x - wall.start.x;
  const dz = wall.end.z - wall.start.z;
  const L = Math.hypot(dx, dz) || 1;
  const tx = dx / L;
  const tz = dz / L;
  const zs = outside === 1 ? -1 : 1;
  // leaves are authored opening toward local -z; local z = (-tz*zs, tx*zs)
  return { x: tz * zs, z: -tx * zs };
}
