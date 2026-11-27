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
