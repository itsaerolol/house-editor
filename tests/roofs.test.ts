import { describe, expect, it } from 'vitest';
import { makeSolid, solidHeight, unionHeight, visibleFaces, type RoofEdgeSpec } from '../src/geometry/roofs';
import { signedArea } from '../src/geometry/vec';

const rect = (x0: number, z0: number, x1: number, z1: number) => [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
const E = (type: 'eave' | 'gable', pitch = 0.5, overhang = 0): RoofEdgeSpec => ({ type, pitch, overhang });
const area = (faces: ReturnType<typeof visibleFaces>) => faces.reduce((s, f) => s + f.pieces.reduce((t, p) => t + Math.abs(signedArea(p)), 0), 0);

describe('roof solids', () => {
  it('hip roof: four faces covering the footprint, peak at half the short side', () => {
    const s = makeSolid(rect(0, 0, 10, 6), [E('eave'), E('eave'), E('eave'), E('eave')], 3);
    const f = visibleFaces([s], 0);
    expect(f).toHaveLength(4);
    expect(area(f)).toBeCloseTo(60, 9);
    expect(solidHeight(s, { x: 5, z: 3 })).toBeCloseTo(3 + 0.5 * 3, 9);
  });
  it('gable roof: two faces, gable edges carry none', () => {
    const s = makeSolid(rect(0, 0, 10, 6), [E('eave'), E('gable'), E('eave'), E('gable')], 3);
    const f = visibleFaces([s], 0);
    expect(f).toHaveLength(2);
    for (const face of f) expect(area([face])).toBeCloseTo(30, 9);
  });
  it('a clockwise footprint keeps each edge spec on its own edge', () => {
    const cw = [...rect(0, 0, 10, 6)].reverse();
    // cw edges: (0,6)->(10,6) top, (10,6)->(10,0) right, (10,0)->(0,0) bottom, (0,0)->(0,6) left
    const s = makeSolid(cw, [E('eave'), E('gable'), E('eave'), E('gable')], 3);
    expect(solidHeight(s, { x: 5, z: 3 })).toBeCloseTo(4.5, 9);
    expect(solidHeight(s, { x: 0.5, z: 3 })).toBeCloseTo(4.5, 9);
  });
  it('overhang drops the eave below the wall top', () => {
    const s = makeSolid(rect(0, 0, 10, 6), [E('eave', 0.5, 0.6), E('gable', 0.5, 0.3), E('eave', 0.5, 0.6), E('gable', 0.5, 0.3)], 3);
    expect(solidHeight(s, { x: 5, z: -0.6 })).toBeCloseTo(3 - 0.3, 9);
    expect(solidHeight(s, { x: -0.3, z: 3 })).toBeCloseTo(4.5, 9);
  });
  it('cross gable: the main roof gives up the area under the higher cross roof (valleys)', () => {
    const main = makeSolid(rect(0, 0, 12, 6), [E('eave'), E('gable'), E('eave'), E('gable')], 3);
    // cross gable running along z, poking out past the front, ridge lower than the main ridge
    const cross = makeSolid(rect(4, -4, 8, 4), [E('gable'), E('eave'), E('gable'), E('eave')], 3);
    const solids = [main, cross];
    const mainVis = area(visibleFaces(solids, 0));
    expect(mainVis).toBeLessThan(72 - 1);
    expect(mainVis).toBeGreaterThan(72 - 4 * 4 - 1e-6);
    // the union is the higher of the two everywhere
    for (const p of [{ x: 6, z: 1 }, { x: 5, z: 2.5 }, { x: 2, z: 3 }]) {
      expect(unionHeight(solids, p)).toBeCloseTo(Math.max(main.planes.length ? (solidHeight(main, p) ?? -1) : -1, solidHeight(cross, p) ?? -1), 9);
    }
    // the visible cross faces stay where the cross roof is higher than the main one
    const crossVis = area(visibleFaces(solids, 1));
    expect(crossVis).toBeGreaterThan(4 * 4 - 1e-6);
    expect(crossVis).toBeLessThan(32);
  });
});

import { buildRoofV2, solidOf } from '../src/render/roofBuilder';
import type { Level, Roof } from '../src/model/types';
import * as THREE from 'three';

const lvl: Level = { id: 'L', name: 'L', elevation: 0, ceilingHeight: 3, slabThickness: 0.3 };
const roof = (id: string, fp: { x: number; z: number }[], edges: RoofEdgeSpec[], o: Partial<Roof> = {}): Roof => ({
  id, levelId: 'L', baseOffset: 0, kind: 'gable', center: { x: 0, z: 0 }, size: { x: 1, z: 1 }, ridgeAxis: 'x', pitch: 0.5, eaveOverhang: 0.4, rakeOverhang: 0.3,
  thickness: 0.16, shedHigh: 1, materialId: 'roofing', gableMaterialId: 'gable', gableEnds: true, footprint: fp, edgeSpecs: edges, ...o,
});
const groupArea = (b: NonNullable<ReturnType<typeof buildRoofV2>>, id: string) => {
  const g = b.geometry;
  const pos = g.getAttribute('position');
  const idx = g.getIndex()!;
  let a = 0;
  for (const grp of g.groups) {
    if (b.materialIds[grp.materialIndex!] !== id) continue;
    for (let k = grp.start; k < grp.start + grp.count; k += 3) {
      const v = (i: number) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
      const [p, q, r] = [v(idx.getX(k)), v(idx.getX(k + 1)), v(idx.getX(k + 2))];
      a += q.clone().sub(p).cross(r.clone().sub(p)).length() / 2;
    }
  }
  return a;
};

describe('dormers', () => {
  it('a dormer cuts its host and stands on cheek walls', () => {
    const host = roof('host', rect(0, 0, 12, 8), [E('eave', 0.5, 0.4), E('gable', 0.5, 0.3), E('eave', 0.5, 0.4), E('gable', 0.5, 0.3)]);
    // dormer on the front slope: ridge runs back into the host (front edge is a gable with the dormer face)
    const dormer = roof('d', rect(4, -0.15, 7, 2.5), [E('gable', 0.5, 0.15), E('eave', 0.5, 0.15), E('gable', 0.5, 0.15), E('eave', 0.5, 0.15)], { dormerOf: 'host', baseOffset: 0.5, wallMaterialId: 'cheek', wallOffset: 0 });
    const solids = [solidOf(host, lvl), solidOf(dormer, lvl)];
    const plain = buildRoofV2(host, 0, [solids[0]], null)!;
    const cut = buildRoofV2(host, 0, solids, null)!;
    expect(groupArea(cut, 'roofing')).toBeLessThan(groupArea(plain, 'roofing') - 0.5);
    const d = buildRoofV2(dormer, 1, solids, solids[0])!;
    expect(groupArea(d, 'cheek')).toBeGreaterThan(0.3);
    expect(groupArea(d, 'roofing')).toBeGreaterThan(3);
  });
});
