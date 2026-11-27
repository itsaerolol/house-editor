import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildWall } from '../src/render/builders';
import type { Level, Opening, Wall } from '../src/model/types';

const level: Level = { id: 'L', name: 'L', elevation: 0, ceilingHeight: 3, slabThickness: 0.3 };
const levels = { L: level };
const W = (o: Partial<Wall> = {}): Wall => ({
  id: 'w', levelId: 'L', start: { x: 0, z: 0 }, end: { x: 4, z: 0 }, thickness: 0.2, height: null, kind: 'interior',
  finishA: 'fa', finishB: 'fb', capMaterialId: 'cap', ...o,
});

/** area per material id, and per material for faces whose normal points along +/- the wall normal */
function areas(wall: Wall, ops: Opening[] = []) {
  const b = buildWall(wall, ops, level, levels, [true, true])!;
  const g = b.geometry;
  const pos = g.getAttribute('position');
  const idx = g.getIndex()!;
  const out: Record<string, number> = {};
  const v = (i: number) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
  for (const grp of g.groups) {
    const id = b.materialIds[grp.materialIndex!];
    for (let k = grp.start; k < grp.start + grp.count; k += 3) {
      const [p, q, r] = [v(idx.getX(k)), v(idx.getX(k + 1)), v(idx.getX(k + 2))];
      out[id] = (out[id] ?? 0) + q.clone().sub(p).cross(r.clone().sub(p)).length() / 2;
    }
  }
  return out;
}

describe('column wall builder', () => {
  it('flat wall: each face is length x height', () => {
    const a = areas(W());
    expect(a.fa).toBeCloseTo(12, 5);
    expect(a.fb).toBeCloseTo(12, 5);
  });
  it('gable profile: faces follow the peak', () => {
    const a = areas(W({ topProfile: [[0, 3], [2, 5], [4, 3]] }));
    expect(a.fa).toBeCloseTo(4 * 3 + 0.5 * 4 * 2, 5);
  });
  it('per-end heights make a raked wall', () => {
    const a = areas(W({ height: 1.2, heightEnd: 2.8 }));
    expect(a.fa).toBeCloseTo(4 * 2, 5);
  });
  it('window cuts both faces and adds jambs, sill and head', () => {
    const op: Opening = { id: 'o', kind: 'window', wallId: 'w', offset: 1, width: 1, height: 1.2, sill: 0.9, frameMaterialId: 'f', style: 'casement', muntinCols: 1, muntinRows: 1 };
    const a = areas(W(), [op]);
    expect(a.fa).toBeCloseTo(12 - 1.2, 5);
    // caps: top 4 x 0.2, two ends 3 x 0.2, two jambs 1.2 x 0.2, sill and head 1 x 0.2
    expect(a.cap).toBeCloseTo(0.8 + 1.2 + 0.48 + 0.4, 5);
  });
  it('a window under a gable peak still cuts cleanly', () => {
    const op: Opening = { id: 'o', kind: 'window', wallId: 'w', offset: 1.5, width: 1, height: 1, sill: 3.2, frameMaterialId: 'f', style: 'casement', muntinCols: 1, muntinRows: 1 };
    const a = areas(W({ topProfile: [[0, 3], [2, 5], [4, 3]] }), [op]);
    expect(a.fa).toBeCloseTo(16 - 1, 5);
  });
  it('cladding band splits one face by height', () => {
    const a = areas(W({ cladding: { side: 'A', zones: [{ z0: 0, z1: 1.2, materialId: 'brick' }] } }));
    expect(a.brick).toBeCloseTo(4 * 1.2, 5);
    expect(a.fa).toBeCloseTo(4 * 1.8, 5);
    expect(a.fb).toBeCloseTo(12, 5);
  });
  it('the plan cut flattens a gable at the cut height', () => {
    const b = buildWall(W({ topProfile: [[0, 3], [2, 5], [4, 3]] }), [], level, levels, [true, true], 1.2)!;
    b.geometry.computeBoundingBox();
    expect(b.geometry.boundingBox!.max.y).toBeCloseTo(1.2, 5);
  });
});

describe('arched openings', () => {
  it('a half-round head removes the rectangle plus the half disc from each face', () => {
    const w = 1;
    const op: Opening = { id: 'o', kind: 'window', wallId: 'w', offset: 1.5, width: w, height: 1.5, sill: 0.8, frameMaterialId: 'f', style: 'fixed', muntinCols: 1, muntinRows: 1, arch: 0.5 };
    const a = areas(W(), [op]);
    const removed = 12 - a.fa;
    // 16 straight slices under-cut a true circle very slightly
    expect(removed).toBeGreaterThan(w * 1.0 + Math.PI * 0.25 / 2 - 0.01);
    expect(removed).toBeLessThan(w * 1.0 + Math.PI * 0.25 / 2 + 1e-6);
  });
});
