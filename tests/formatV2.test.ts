import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createStarterProject } from '../src/model/starter';
import { parseProject, serializeProject } from '../src/model/serialize';
import type { Project } from '../src/model/types';

function close(a: unknown, b: unknown, path = ''): string[] {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)) ? [] : [`${path}: ${a} vs ${b}`];
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return JSON.stringify(a) === JSON.stringify(b) ? [] : [`${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`];
  const ka = Object.keys(a as object).sort();
  const kb = Object.keys(b as object).sort();
  if (ka.join() !== kb.join()) return [`${path}: keys ${ka.join()} vs ${kb.join()}`];
  return ka.flatMap((k) => close((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`));
}

describe('project file v2 (feet)', () => {
  it('stores feet on x east / y north, matching the starter design coordinates', () => {
    const p = createStarterProject();
    const file = JSON.parse(serializeProject(p));
    expect(file.version).toBe(2);
    expect(file.units).toBe('ft');
    expect(file.project.levels.L1.floor).toBeCloseTo(10, 9);
    const w = Object.values(p.walls)[0];
    const wv = file.project.walls[w.id];
    expect(wv.a[0]).toBeCloseTo(-w.start.x / 0.3048, 9);
    expect(wv.a[1]).toBeCloseTo(w.start.z / 0.3048, 9);
    // openings live inside their wall
    const withOps = Object.values(file.project.walls).find((x: any) => x.openings.length) as any;
    expect(withOps.openings[0].head).toBeGreaterThan(withOps.openings[0].sill);
  });

  it('round trips every feature', () => {
    const p0 = createStarterProject();
    const lv = 'L1';
    const p: Project = produce(p0, (d) => {
      const w = Object.values(d.walls).find((x) => x.levelId === lv && x.kind === 'exterior')!;
      w.topProfile = [[0, 2.7], [2, 4.1], [4, 2.7]];
      w.heightEnd = 3.1;
      w.cladding = { side: 'A', zones: [{ z0: 0, z1: 1.2, materialId: 'brick-red' }] };
      const d1 = Object.values(d.openings).find((o) => o.kind === 'door')!;
      Object.assign(d1, { arch: 0.3, transom: 0.35, panels: 3, swingFlip: true });
      const r = Object.values(d.rooms).find((x) => x.levelId === lv)!;
      r.ceiling = { kind: 'gableVault', base: 3, pitch: 0.5, ridgeAxis: Math.PI / 2, rise: 1.2, span: 4.5 };
      d.dimensions = { 'dim-001': { id: 'dim-001', levelId: lv, a: { x: 1, z: 2 }, b: { x: -3, z: 2.5 }, offset: -0.4 } };
      d.underlays = { [lv]: { levelId: lv, src: 'data:image/png;base64,AAAA', pxW: 800, pxH: 600, scale: 0.3048 / 40, center: { x: -5, z: 3 }, rotation: 12.5, opacity: 0.5, locked: true } };
      d.stairs['st-x'] = { id: 'st-x', type: 'L', autoHole: true, levelIds: ['L1', 'L2'], origin: { x: -2, z: 1 }, dir: { x: 0, z: 1 }, side: { x: 1, z: 0 }, laneWidth: 0.9, gap: 0.1, treadDepth: 0.28, landingDepth: 0.9, risersPerFlight: 9, materialId: 'oak-smoked' };
      d.roofs['roof-x'] = { ...Object.values(d.roofs)[0], id: 'roof-x', footprint: [{ x: 0, z: 0 }, { x: -6, z: 0 }, { x: -6, z: 4 }, { x: 0, z: 4 }], edgeSpecs: [{ type: 'eave', pitch: 0.5, overhang: 0.4 }, { type: 'gable', pitch: 0.5, overhang: 0.2 }, { type: 'eave', pitch: 0.5, overhang: 0.4 }, { type: 'gable', pitch: 0.5, overhang: 0.2 }], wallOffset: 0.15, dormerOf: Object.keys(d.roofs)[0], wallMaterialId: 'siding-black', ridgeAxis: 'z', shedHigh: -1 };
      const f = Object.values(d.furniture)[0];
      f.rotationY = 0.7;
    });
    const r = parseProject(serializeProject(p));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { view: _a, materials: _b, ...got } = r.project;
    const { view: _c, materials: _d, ...want } = p;
    expect(close(got, want)).toEqual([]);
  });

  it('still opens a v1 file (migration)', () => {
    const p = createStarterProject();
    const v1 = JSON.stringify({ format: 'farmhouse-editor.project', version: 1, savedAt: '', project: p });
    const r = parseProject(v1);
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.keys(r.project.walls)).toEqual(Object.keys(p.walls));
  });
});
