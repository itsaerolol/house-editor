import { describe, expect, it } from 'vitest';
import { createStarterProject } from '../src/model/starter';
import { buildOpeningLocal } from '../src/render/openings';
import { buildWall, buildRoomCeiling, buildRoomFloor, buildSlab, buildRoof } from '../src/render/builders';
import { wallJoints } from '../src/geometry/wallJoints';
import { effectiveProfiles } from '../src/model/wallFill';

describe('every starter element builds', () => {
  it('walls, slabs, rooms, roofs and openings (with arches, transoms, panels, vents)', { timeout: 60000 }, () => {
    const p = createStarterProject();
    const joints = wallJoints(Object.values(p.walls), p.levels);
    const prof = effectiveProfiles(p);
    const ops = Object.values(p.openings);
    let n = 0;
    for (const w of Object.values(p.walls)) {
      const b = buildWall(w, ops.filter((o) => o.wallId === w.id), p.levels[w.levelId], p.levels, joints[w.id], undefined, prof[w.id]);
      if (b) n++;
    }
    expect(n).toBeGreaterThan(60);
    for (const s of Object.values(p.slabs)) buildSlab(s, p.levels[s.levelId]);
    for (const r of Object.values(p.rooms)) {
      buildRoomFloor(r, p.levels[r.levelId]);
      buildRoomCeiling(r, p.levels[r.levelId], p.levels);
    }
    for (const r of Object.values(p.roofs)) buildRoof(r, p.levels[r.levelId], p.levels, Object.values(p.walls));
    for (const o of ops) {
      const variants = o.kind === 'door' ? [o, { ...o, arch: 0.3 }, { ...o, transom: 0.35 }, { ...o, panels: 3 }] : [o, { ...o, arch: o.width / 2 }, { ...o, style: 'vent' as const }, { ...o, style: 'vent' as const, arch: o.width / 2 }];
      for (const v of variants) expect(() => buildOpeningLocal(v as typeof o, 0.3, 0)).not.toThrow();
    }
  });
});
