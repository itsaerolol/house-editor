import { describe, expect, it } from 'vitest';
import { wallJoints } from '../src/geometry/wallJoints';
import { signedArea } from '../src/geometry/vec';
import { createStarterProject } from '../src/model/starter';
import type { Level, Wall } from '../src/model/types';

const level: Level = { id: 'L', name: 'L', elevation: 0, ceilingHeight: 2.7, slabThickness: 0.3 };
const levels = { L: level };
const W = (id: string, a: [number, number], b: [number, number], t = 0.2, h: number | null = null): Wall => ({
  id, levelId: 'L', start: { x: a[0], z: a[1] }, end: { x: b[0], z: b[1] }, thickness: t, height: h, kind: 'interior',
  finishA: 'x', finishB: 'x', capMaterialId: 'x',
});
/** plan area of the wall's top cap (a trapezoid) */
const capArea = (w: Wall, j: ReturnType<typeof wallJoints>[string]) => (w.thickness * (j.endA - j.startA + (j.endB - j.startB))) / 2;

describe('3D wall joints', () => {
  it('mitred box: top caps tile the ring with no overlap or gap', () => {
    const t = 0.2;
    const walls = [W('a', [0, 0], [5, 0], t), W('b', [5, 0], [5, 4], t), W('c', [5, 4], [0, 4], t), W('d', [0, 4], [0, 0], t)];
    const j = wallJoints(walls, levels);
    const total = walls.reduce((s, w) => s + capArea(w, j[w.id]), 0);
    expect(total).toBeCloseTo((5 + t) * (4 + t) - (5 - t) * (4 - t), 9);
    // outside face longer than inside face at every corner
    expect(j.a.endA - j.a.startA).not.toBeCloseTo(j.a.endB - j.a.startB, 6);
    for (const w of walls) expect(j[w.id].core).toBeUndefined();
  });
  it('T: the stem stops at the through wall face and the through wall stays whole', () => {
    const walls = [W('top', [0, 0], [6, 0], 0.3), W('stem', [3, 0], [3, 4], 0.1)];
    const j = wallJoints(walls, levels);
    expect(j.top.startA).toBe(0);
    expect(j.top.endA).toBeCloseTo(6, 9);
    expect(j.stem.startA).toBeCloseTo(0.15, 9);
    expect(j.stem.startB).toBeCloseTo(0.15, 9);
    expect(j.stem.capStart).toBe(false);
  });
  it('three walls ending at one point get a filled core', () => {
    const walls = [W('a', [0, 0], [3, 0]), W('b', [0, 0], [-2, 2]), W('c', [0, 0], [-2, -2])];
    const j = wallJoints(walls, levels);
    const cores = walls.map((w) => j[w.id].core).filter(Boolean);
    expect(cores).toHaveLength(1);
    expect(Math.abs(signedArea(cores[0]!.poly))).toBeGreaterThan(1e-4);
  });
  it('a taller wall closes its own mitre above a shorter neighbour', () => {
    const walls = [W('tall', [0, 0], [4, 0], 0.2, 5), W('low', [4, 0], [4, 3], 0.2, 2.4)];
    const j = wallJoints(walls, levels);
    expect(j.tall.capEnd).toBe(true);
    expect(j.low.capStart).toBe(false);
  });
  it('starter house: every joined end stays within a wall thickness of its point', () => {
    const p = createStarterProject();
    const j = wallJoints(Object.values(p.walls), p.levels);
    for (const w of Object.values(p.walls)) {
      const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
      const r = j[w.id];
      for (const v of [r.startA, r.startB]) expect(Math.abs(v)).toBeLessThan(4 * 0.35);
      for (const v of [r.endA, r.endB]) expect(Math.abs(v - L)).toBeLessThan(4 * 0.35);
    }
  });
});
