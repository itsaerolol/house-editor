import { describe, expect, it } from 'vitest';
import { convexOverlap, footprint, snapToWall, swingClashes } from '../src/editor2d/furnish';
import { createStarterProject } from '../src/model/starter';
import type { Door, Wall } from '../src/model/types';

const wall: Wall = { id: 'w', levelId: 'L1', start: { x: 0, z: 0 }, end: { x: 6, z: 0 }, thickness: 0.2, height: null, kind: 'interior', finishA: 'a', finishB: 'b', capMaterialId: 'c' };

describe('furnishing', () => {
  it('snaps an item flat against the nearest wall face, facing into the room', () => {
    const s = snapToWall({ x: 3, z: 0.6 }, { w: 2, d: 0.9 }, [wall])!;
    expect(s.position.z).toBeCloseTo(0.1 + 0.005 + 0.45, 9);
    // front (+z local) points away from the wall: rotation 0 faces +z
    expect(Math.sin(s.rotationY)).toBeCloseTo(0, 9);
    expect(Math.cos(s.rotationY)).toBeCloseTo(1, 9);
    const other = snapToWall({ x: 3, z: -0.6 }, { w: 2, d: 0.9 }, [wall])!;
    expect(Math.cos(other.rotationY)).toBeCloseTo(-1, 9);
    expect(snapToWall({ x: 3, z: 3 }, { w: 2, d: 0.9 }, [wall])).toBeNull();
    // stays inside the wall's length
    expect(snapToWall({ x: 5.9, z: 0.5 }, { w: 2, d: 0.9 }, [wall])!.position.x).toBeCloseTo(5, 9);
  });
  it('separating axes: overlapping and apart', () => {
    expect(convexOverlap(footprint({ x: 0, z: 0 }, 0, 1, 1), footprint({ x: 0.5, z: 0.5 }, 0.3, 1, 1))).toBe(true);
    expect(convexOverlap(footprint({ x: 0, z: 0 }, 0, 1, 1), footprint({ x: 2, z: 0 }, 0, 1, 1))).toBe(false);
  });
  it('finds furniture inside a door swing', () => {
    const p = createStarterProject();
    const door = Object.values(p.openings).find((o) => o.kind === 'door' && (o as Door).style === 'single') as Door;
    const w = p.walls[door.wallId];
    const before = swingClashes(p).filter((c) => c.doorId === door.id).length;
    // drop a chair right in front of the hinge on both sides
    const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
    const u = { x: (w.end.x - w.start.x) / L, z: (w.end.z - w.start.z) / L };
    const mid = { x: w.start.x + u.x * (door.offset + door.width / 2), z: w.start.z + u.z * (door.offset + door.width / 2) };
    const n = { x: u.z, z: -u.x };
    for (const s of [1, -1]) {
      p.furniture[`chair${s}`] = { id: `chair${s}`, name: 'Chair', catalogId: Object.values(p.furniture)[0].catalogId, levelId: w.levelId, position: { x: mid.x + n.x * s * 0.5, z: mid.z + n.z * s * 0.5 }, elevation: 0, rotationY: 0, size: { w: 0.4, d: 0.4, h: 0.8 }, materialOverrides: {} };
    }
    const after = swingClashes(p).filter((c) => c.doorId === door.id);
    expect(after.length).toBe(before + 1);
  });
});

import { applyInteriorScheme, INTERIOR_SCHEMES } from '../src/model/interiorSchemes';
import { produce } from 'immer';

describe('interior schemes', () => {
  it('repaints rooms by kind and never touches outside faces or utility rooms', () => {
    const p0 = createStarterProject();
    for (const sc of INTERIOR_SCHEMES) {
      const p = produce(p0, (d) => applyInteriorScheme(d, sc.id));
      for (const id of [...new Set(Object.values(p.walls).flatMap((w) => [w.finishA, w.finishB]))]) expect(p.materials[id], id).toBeTruthy();
      for (const r of Object.values(p.rooms)) expect(p.materials[r.floorMaterialId], r.floorMaterialId).toBeTruthy();
      const ext0 = Object.values(p0.walls).filter((w) => w.kind === 'exterior').map((w) => [w.finishA, w.finishB].filter((f) => f.startsWith('siding') || f.startsWith('stone')).join());
      const ext1 = Object.values(p.walls).filter((w) => w.kind === 'exterior').map((w) => [w.finishA, w.finishB].filter((f) => f.startsWith('siding') || f.startsWith('stone')).join());
      expect(ext1).toEqual(ext0);
      const garage = Object.values(p.rooms).find((r) => /garage/i.test(r.name))!;
      expect(garage.floorMaterialId).toBe(p0.rooms[garage.id].floorMaterialId);
    }
  });
});
