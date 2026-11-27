import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createStarterProject } from '../src/model/starter';
import { addLevel, floorToFloor, moveLevel, removeLevel, setFloorToFloor } from '../src/editor2d/levelOps';
import { validateProjectShape } from '../src/model/serialize';

const elev = (p: ReturnType<typeof createStarterProject>) => p.levelOrder.map((id) => +p.levels[id].elevation.toFixed(4));

describe('level operations', () => {
  const p0 = createStarterProject();
  it('adds a level above the top using its ceiling plus slab', () => {
    let id = '';
    const p = produce(p0, (d) => void (id = addLevel(d, 'L2', 'above')));
    expect(p.levelOrder[p.levelOrder.length - 1]).toBe(id);
    expect(p.levels[id].elevation).toBeCloseTo(p0.levels.L2.elevation + floorToFloor(p0, 'L2'), 9);
    expect(validateProjectShape(p)).toEqual([]);
  });
  it('adding in the middle lifts the levels above, not the ones below', () => {
    let id = '';
    const p = produce(p0, (d) => void (id = addLevel(d, 'L1', 'above')));
    expect(p.levelOrder).toEqual(['L0', 'L1', id, 'L2']);
    expect(p.levels.L0.elevation).toBe(p0.levels.L0.elevation);
    expect(p.levels.L1.elevation).toBe(p0.levels.L1.elevation);
    expect(p.levels.L2.elevation).toBeCloseTo(p0.levels.L2.elevation + floorToFloor(p, id), 9);
  });
  it('adding under the bottom digs down', () => {
    let id = '';
    const p = produce(p0, (d) => void (id = addLevel(d, 'L0', 'below')));
    expect(p.levelOrder[0]).toBe(id);
    expect(p.levels.L0.elevation).toBe(p0.levels.L0.elevation);
    expect(p.levels[id].elevation).toBeLessThan(p0.levels.L0.elevation);
  });
  it('removes a level with everything on it and drops the ones above', () => {
    const p = produce(p0, (d) => void removeLevel(d, 'L1'));
    expect(p.levelOrder).toEqual(['L0', 'L2']);
    expect(Object.values(p.walls).some((w) => w.levelId === 'L1')).toBe(false);
    expect(Object.values(p.furniture).some((f) => f.levelId === 'L1')).toBe(false);
    expect(Object.values(p.openings).every((o) => p.walls[o.wallId])).toBe(true);
    expect(p.levels.L2.elevation).toBeCloseTo(p0.levels.L1.elevation, 9);
    expect(validateProjectShape(p)).toEqual([]);
    expect(p.levels[p.view.activeLevelId]).toBeTruthy();
  });
  it('never removes the last level', () => {
    let p = produce(p0, (d) => void removeLevel(d, 'L0'));
    p = produce(p, (d) => void removeLevel(d, 'L1'));
    expect(produce(p, (d) => void expect(removeLevel(d, 'L2')).toBe(false)).levelOrder).toEqual(['L2']);
  });
  it('reorders and restacks from the same base', () => {
    const p = produce(p0, (d) => void moveLevel(d, 'L2', -1));
    expect(p.levelOrder).toEqual(['L0', 'L2', 'L1']);
    expect(elev(p)[0]).toBe(elev(p0)[0]);
    expect(p.levels.L2.elevation).toBeCloseTo(p0.levels.L1.elevation, 9);
  });
  it('floor to floor moves the levels above', () => {
    const p = produce(p0, (d) => setFloorToFloor(d, 'L0', floorToFloor(p0, 'L0') + 0.3));
    expect(p.levels.L1.elevation).toBeCloseTo(p0.levels.L1.elevation + 0.3, 9);
    expect(p.levels.L2.elevation).toBeCloseTo(p0.levels.L2.elevation + 0.3, 9);
  });
});

import { rectUnion, stairBoxes, stairHoles } from '../src/model/stairs';
import type { Stair } from '../src/model/types';

describe('stairs', () => {
  const p0 = createStarterProject();
  const mk = (type: Stair['type']): Stair => ({ id: 's', type, levelIds: ['L1', 'L2'], origin: { x: 0, z: 0 }, dir: { x: 1, z: 0 }, side: { x: 0, z: 1 }, laneWidth: 0.9, gap: 0.15, treadDepth: 0.28, landingDepth: 0.9, risersPerFlight: 8, materialId: 'oak-smoked', autoHole: true });
  it('every layout climbs exactly to the next floor', () => {
    for (const t of ['straight', 'L', 'U', 'switchback'] as const) {
      const b = stairBoxes(mk(t), p0.levels);
      const top = Math.max(...b.map((x) => x.top));
      const rise = (p0.levels.L2.elevation - p0.levels.L1.elevation) / 16;
      expect(top).toBeCloseTo(p0.levels.L2.elevation - rise, 9);
      expect(b.filter((x) => x.kind === 'tread')).toHaveLength(t === 'straight' ? 15 : 14);
    }
  });
  it('rectangle union traces an L as one six-corner loop', () => {
    const loops = rectUnion([[0, 0, 4, 1], [3, 0, 4, 3]]);
    expect(loops).toHaveLength(1);
    expect(loops[0]).toHaveLength(6);
  });
  it('auto hole opens the upper floor where headroom runs out', () => {
    const holes = stairHoles([mk('straight')], p0.levels);
    expect(holes.L2).toHaveLength(1);
    const xs = holes.L2[0].map((q) => q.x);
    // the lowest treads keep the floor above (plenty of headroom); the top of the run is open
    expect(Math.min(...xs)).toBeGreaterThan(0.5);
    expect(Math.max(...xs)).toBeCloseTo(15 * 0.28, 6);
  });
});
