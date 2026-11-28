import { describe, expect, it } from 'vitest';
import { useStore } from '../src/store/store';
import { createStarterProject } from '../src/model/starter';
import type { Project } from '../src/model/types';
import { buildWall } from '../src/render/builders';
import { computeWallBoxes, DIVIDER_THICKNESS } from '../src/model/arch';
import { wallJoints } from '../src/geometry/wallJoints';
import { wallSchedule } from '../src/io/schedule';
import { planSvg } from '../src/io/planSvg';
import { buildWalkWorld, stepWalker, type WalkState } from '../src/model/physics';
import { detectRooms } from '../src/geometry/rooms';

const st = () => useStore.getState();

/** A 6 m x 4 m box of walls on one level, nothing else. */
function box(): Project {
  const s = createStarterProject();
  const p: Project = {
    ...s,
    levelOrder: ['L'],
    levels: { L: { id: 'L', name: 'Main', elevation: 0, ceilingHeight: 2.7, slabThickness: 0.2 } },
    walls: {}, openings: {}, slabs: {}, rooms: {}, stairs: {}, roofs: {}, furniture: {},
    view: { ...s.view, activeLevelId: 'L', levelFilter: 'all' },
  };
  useStore.setState({ drawRef: 'centre', drawThickness: 0.12, drawDivider: false });
  st().loadProject(p);
  st().planAddWalls('L', [{ x: 0, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 4 }, { x: 0, z: 4 }], true);
  return st().hist.project;
}

describe('room dividers', () => {
  it('the wall tool draws a divider that splits one room into two', () => {
    box();
    expect(Object.keys(st().hist.project.rooms)).toHaveLength(1);
    useStore.setState({ drawDivider: true });
    const ids = st().planAddWalls('L', [{ x: 2.5, z: 0 }, { x: 2.5, z: 4 }], false);
    useStore.setState({ drawDivider: false });
    const p = st().hist.project;
    expect(ids).toHaveLength(1);
    const d = p.walls[ids[0]];
    expect(d.kind).toBe('divider');
    expect(d.thickness).toBe(DIVIDER_THICKNESS);
    const rooms = Object.values(p.rooms).map((r) => r.outline);
    expect(rooms).toHaveLength(2);
  });

  it('builds nothing, blocks nothing and leaves the walls it touches whole', () => {
    const p = st().hist.project;
    const d = Object.values(p.walls).find((w) => w.kind === 'divider')!;
    const lv = p.levels.L;
    expect(buildWall(d, [], lv, p.levels, [true, true])).toBeNull();
    expect(computeWallBoxes(d, [], lv, p.levels, { collision: true })).toEqual([]);
    // the south and north walls stay one piece each, and their joints ignore the divider
    expect(Object.values(p.walls).filter((w) => w.kind !== 'divider')).toHaveLength(4);
    const solo = wallJoints(Object.values(p.walls).filter((w) => w.kind !== 'divider'), p.levels);
    expect(wallJoints(Object.values(p.walls), p.levels)).toMatchObject(solo);
  });

  it('walk mode passes straight through it', () => {
    const world = buildWalkWorld(st().hist.project);
    let s: WalkState = { x: 1.2, z: 2, y: 0, vy: 0, onGround: true };
    for (let i = 0; i < 120; i++) s = stepWalker(world, s, 1.4, 0, 1 / 60, false);
    expect(s.x).toBeGreaterThan(3);
  });

  it('stays out of the wall schedule and prints as a dashed line', () => {
    const p = st().hist.project;
    expect(wallSchedule(p).some((r) => r.kind === 'divider')).toBe(false);
    expect(planSvg(p, 'L').svg).toMatch(/stroke-dasharray/);
  });

  it('turning a divider into a wall gives it a real thickness', () => {
    const p = st().hist.project;
    const d = Object.values(p.walls).find((w) => w.kind === 'divider')!;
    st().edit('Wall kind', (x) => {
      x.walls[d.id].kind = 'interior';
    });
    expect(buildWall(st().hist.project.walls[d.id], [], p.levels.L, p.levels, [true, true])).not.toBeNull();
  });

  it('a thin divider running on from a thick wall steps the room outline instead of throwing a corner away', () => {
    const W = (id: string, a: [number, number], b: [number, number], t: number) => ({ id, a: { x: a[0], z: a[1] }, b: { x: b[0], z: b[1] }, t });
    for (const lean of [0, 0.03]) {
      const rooms = detectRooms([
        W('s', [0, 0], [6, 0], 0.12),
        W('e', [6, 0], [6, 4], 0.12),
        W('n', [6, 4], [0, 4], 0.12),
        W('thick', [0, 0], [0, 2], 0.5),
        W('div', [0, 2], [lean, 4], DIVIDER_THICKNESS),
      ]);
      expect(rooms).toHaveLength(1);
      for (const q of rooms[0].inner) {
        expect(q.x).toBeGreaterThan(-0.01);
        expect(q.x).toBeLessThan(6);
        expect(q.z).toBeGreaterThan(0);
        expect(q.z).toBeLessThan(4);
      }
      expect(rooms[0].dims.depth).toBeCloseTo(4 - 0.12, 2);
    }
  });
});
