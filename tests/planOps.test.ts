import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createStarterProject } from '../src/model/starter';
import { offsetPolyline, splitChanged, syncRooms } from '../src/editor2d/planOps';
import { detectRooms } from '../src/geometry/rooms';
import type { Project, Wall } from '../src/model/types';

const wall = (id: string, levelId: string, a: [number, number], b: [number, number], t = 0.15): Wall => ({
  id,
  levelId,
  start: { x: a[0], z: a[1] },
  end: { x: b[0], z: b[1] },
  thickness: t,
  height: null,
  kind: 'interior',
  finishA: 'paint-warm-charcoal',
  finishB: 'paint-warm-charcoal',
  capMaterialId: 'paint-warm-charcoal',
});

describe('room sync on the starter house', () => {
  it('report: loops found per level vs hand-made rooms', () => {
    const p = createStarterProject();
    for (const lv of p.levelOrder) {
      const walls = Object.values(p.walls).filter((w) => w.levelId === lv && w.kind !== 'rail');
      const found = detectRooms(walls.map((w) => ({ id: w.id, a: w.start, b: w.end, t: w.thickness })));
      const hand = Object.values(p.rooms).filter((r) => r.levelId === lv);
      // eslint-disable-next-line no-console
      console.log(lv, 'loops', found.length, 'rooms', hand.length);
    }
  });
  it('never changes hand-made rooms', () => {
    const p = createStarterProject();
    const created: string[] = [];
    const next = produce(p, (d) => {
      for (const lv of d.levelOrder) created.push(...syncRooms(d, lv));
    });
    for (const r of Object.values(p.rooms)) expect(next.rooms[r.id]).toEqual(r);
    // every closed loop in the starter already has a hand-made room
    expect(created.map((id) => `${next.rooms[id].levelId} ${JSON.stringify(next.rooms[id].outline.map((q) => [+(q.x / -0.3048).toFixed(1), +(q.z / 0.3048).toFixed(1)]))}`)).toEqual([]);
  });
});

describe('plan ops', () => {
  it('splits only walls crossed by the new wall and moves openings to the right piece', () => {
    const base = createStarterProject();
    const p: Project = { ...base, walls: {}, openings: {}, rooms: {} };
    p.walls.a = wall('a', 'L1', [0, 0], [6, 0]);
    p.walls.old1 = wall('old1', 'L1', [0, 2], [6, 2]);
    p.walls.old2 = wall('old2', 'L1', [3, -1], [3, 1.5]); // crosses a, not touched by the edit
    p.openings.d = { id: 'd', kind: 'door', wallId: 'a', offset: 4, width: 0.9, height: 2, sill: 0, frameMaterialId: 'trim-black', style: 'single', hinge: 'start', open: false, leafMaterialId: 'door-int' };
    p.walls.n = wall('n', 'L1', [1, -1], [1, 3]);
    const next = produce(p, (d) => {
      splitChanged(d, 'L1', new Set(['n']));
    });
    // n crosses a and old1 -> both split once; n itself splits twice; old2 x a untouched
    const ids = Object.keys(next.walls).sort();
    expect(ids.length).toBe(4 + 1 + 1 + 2);
    expect(next.walls.old2).toEqual(p.walls.old2);
    const d = next.openings.d;
    const host = next.walls[d.wallId];
    expect(host.start.x).toBeCloseTo(1, 9);
    expect(d.offset).toBeCloseTo(3, 9);
  });

  it('auto rooms appear for a new loop and follow its walls', () => {
    const base = createStarterProject();
    let p: Project = { ...base, walls: {}, openings: {}, rooms: {} };
    p = produce(p, (d) => {
      d.walls.a = wall('a', 'L1', [0, 0], [5, 0]);
      d.walls.b = wall('b', 'L1', [5, 0], [5, 4]);
      d.walls.c = wall('c', 'L1', [5, 4], [0, 4]);
      d.walls.e = wall('e', 'L1', [0, 4], [0, 0]);
      syncRooms(d, 'L1');
    });
    const rooms = Object.values(p.rooms);
    expect(rooms).toHaveLength(1);
    expect(rooms[0].auto).toBe(true);
    const id = rooms[0].id;
    p = produce(p, (d) => {
      d.walls.b.start.x = 6;
      d.walls.b.end.x = 6;
      d.walls.a.end.x = 6;
      d.walls.c.start.x = 6;
      syncRooms(d, 'L1');
    });
    expect(Object.keys(p.rooms)).toEqual([id]);
    expect(Math.max(...p.rooms[id].outline.map((q) => q.x))).toBeCloseTo(6, 9);
    p = produce(p, (d) => {
      delete d.walls.b;
      syncRooms(d, 'L1');
    });
    expect(Object.keys(p.rooms)).toEqual([]);
  });

  it('offsets a drawn face line into a centre line with clean corners', () => {
    const pts = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }];
    // drawn line is the left face -> centre is 0.1 to the right
    const c = offsetPolyline(pts, 0.2, 1, false);
    expect(c[0]).toEqual({ x: 0, z: -0.1 });
    expect(c[1].x).toBeCloseTo(4.1, 9);
    expect(c[1].z).toBeCloseTo(-0.1, 9);
    expect(c[2].x).toBeCloseTo(4.1, 9);
  });
});

import { clearances, exteriorChains, wallStops } from '../src/editor2d/dims';
import { buildGraph, wallOutlines } from '../src/geometry/wallGraph';

describe('plan dimensions', () => {
  it('opening clearances measure to the faces of crossing walls', () => {
    const base = createStarterProject();
    const p: Project = { ...base, walls: {}, openings: {}, rooms: {} };
    p.walls.a = wall('a', 'L1', [0, 0], [6, 0], 0.2);
    p.walls.l = wall('l', 'L1', [0, 0], [0, 3], 0.2);
    p.walls.m = wall('m', 'L1', [4, 0], [4, 3], 0.1);
    const stops = wallStops(p, p.walls.a);
    expect(stops.map((s) => +s.toFixed(3))).toEqual([0, 0.1, 3.95, 4.05, 6]);
    const c = clearances(stops, 1, 1.9);
    expect(c.before).toBeCloseTo(0.9, 9);
    expect(c.after).toBeCloseTo(2.05, 9);
  });
  it('outside chains tick every facade jog', () => {
    const pts = [[0, 0], [6, 0], [6, 2], [9, 2], [9, 5], [0, 5]] as [number, number][];
    const segs = pts.map((q, i) => ({ id: `e${i}`, a: { x: q[0], z: q[1] }, b: { x: pts[(i + 1) % pts.length][0], z: pts[(i + 1) % pts.length][1] }, t: 0.2 }));
    const outlines = wallOutlines(segs, buildGraph(segs));
    const pieces = segs.map((s) => ({ ...s, parentId: s.id, t0: 0, t1: 1 }));
    const chains = exteriorChains(pieces, outlines);
    const zmin = chains.find((c) => c.side === 'zmin')!;
    // overall outside width 9.2; the front face steps at x = 6
    expect(zmin.ticks[0]).toBeCloseTo(-0.1, 9);
    expect(zmin.ticks[zmin.ticks.length - 1]).toBeCloseTo(9.1, 9);
    expect(zmin.ticks.some((t) => Math.abs(t - 6.1) < 1e-9 || Math.abs(t - 5.9) < 1e-9)).toBe(true);
  });
});

import { commit as histCommit, projectFingerprint, reviveEntries, undo as histUndo } from '../src/store/history';
import { parseProject, serializeProject } from '../src/model/serialize';

describe('undo history across reload', () => {
  it('fingerprint survives a save and load round trip, and revived history undoes the edit', () => {
    const p0 = createStarterProject();
    let h = { project: p0, past: [], future: [] } as Parameters<typeof histCommit>[0];
    h = histCommit(h, 'Move wall', (d) => {
      const w = Object.values(d.walls)[0];
      w.start.x += 0.5;
    }, { key: 'g:corner1' });
    const r = parseProject(serializeProject(h.project, true));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(projectFingerprint(r.project)).toBe(projectFingerprint(h.project));
    const revived = reviveEntries(JSON.parse(JSON.stringify(h.past)));
    expect(revived[0].key).toBeUndefined();
    const back = histUndo({ project: r.project, past: revived, future: [] });
    expect(projectFingerprint(back.project)).toBe(projectFingerprint(p0));
  });
});

import { calibrate } from '../src/editor2d/planUi';

describe('underlay calibration', () => {
  it('scales around the first point so a-b becomes the real length', () => {
    const u = { scale: 0.01, center: { x: 10, z: 0 } };
    const a = { x: 0, z: 0 };
    const b = { x: 26 * 0.3048, z: 0 };
    const r = calibrate(u, a, b, 20 * 0.3048)!;
    expect(r.scale).toBeCloseTo(0.01 * (20 / 26), 12);
    expect(r.center.x).toBeCloseTo(10 * (20 / 26), 12);
    expect(calibrate(u, a, a, 1)).toBeNull();
  });
});

describe('splitting a raked wall', () => {
  it('each piece keeps the heights the whole wall had there', () => {
    const base = createStarterProject();
    const p: Project = { ...base, walls: {}, openings: {}, rooms: {} };
    p.walls.r = { ...wall('r', 'L1', [0, 0], [6, 0]), height: 2, heightEnd: 5 };
    p.walls.g = { ...wall('g', 'L1', [0, 3], [6, 3]), topProfile: [[0, 3], [3, 5], [6, 3]] };
    p.walls.n = wall('n', 'L1', [2, -1], [2, 4]);
    const next = produce(p, (d) => void splitChanged(d, 'L1', new Set(['n'])));
    const pieces = Object.values(next.walls).filter((w) => w.id === 'r' || (w.start.z === 0 && w.end.z === 0));
    const first = pieces.find((w) => w.start.x === 0)!;
    const second = pieces.find((w) => w.start.x === 2)!;
    expect(first.height).toBeCloseTo(2, 9);
    expect(first.heightEnd).toBeCloseTo(3, 9);
    expect(second.height).toBeCloseTo(3, 9);
    expect(second.heightEnd).toBeCloseTo(5, 9);
    const g2 = Object.values(next.walls).find((w) => w.start.z === 3 && w.start.x === 2)!;
    expect(g2.topProfile![0][1]).toBeCloseTo(3 + (2 / 3) * 2, 9);
    expect(g2.topProfile!.map((q) => q[1])).toContain(5);
  });
});
