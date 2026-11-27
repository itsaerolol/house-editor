import { describe, expect, it } from 'vitest';
import { ceilingAt, ceilingFill, ceilingPieces } from '../src/model/ceilings';
import { FT, IN } from '../src/model/units';
import type { Level, Room, Wall } from '../src/model/types';
import { profileAt } from '../src/model/wallProfile';

const level: Level = { id: 'L', name: 'L', elevation: 0, ceilingHeight: 9 * FT, slabThickness: 0.3 };
const levels = { L: level };
const rect = (w: number, d: number) => [{ x: 0, z: 0 }, { x: w, z: 0 }, { x: w, z: d }, { x: 0, z: d }];
const room = (o: Partial<Room>): Room => ({ id: 'r', name: 'r', levelId: 'L', kind: 'room', outline: rect(6, 4), floorMaterialId: 'f', ceilingMaterialId: 'c', ceilingHeight: null, showCeiling: true, hasFloor: true, ...o });
const wall = (id: string, a: [number, number], b: [number, number]): Wall => ({ id, levelId: 'L', start: { x: a[0], z: a[1] }, end: { x: b[0], z: b[1] }, thickness: 0.15, height: null, kind: 'interior', finishA: 'a', finishB: 'b', capMaterialId: 'c' });

describe('shaped ceilings', () => {
  it('game room vault: 10 ft rising at 6/12 to 13 ft 10 3/4 in', () => {
    const span = 2 * (13 * FT + 10.75 * IN - 10 * FT) / 0.5;
    const r = room({ outline: rect(span, 8), ceiling: { kind: 'gableVault', base: 10 * FT, pitch: 0.5, ridgeAxis: 0 } });
    // ridge runs along x through the middle of z... ridgeAxis 0 means the ridge is along x, slopes across z
    const r2 = room({ outline: rect(8, span), ceiling: { kind: 'gableVault', base: 10 * FT, pitch: 0.5, ridgeAxis: 0 } });
    expect(ceilingAt(r2, level, levels, { x: 4, z: span / 2 })).toBeCloseTo(13 * FT + 10.75 * IN, 9);
    expect(ceilingAt(r2, level, levels, { x: 4, z: 0 })).toBeCloseTo(10 * FT, 9);
    void r;
  });
  it('bonus room: 12/12 from the knee up to a 9 ft flat, in three planes', () => {
    const base = 4 * FT + 1.75 * IN;
    const r = room({ outline: rect(10, 15 * FT), ceiling: { kind: 'gableVault', base, pitch: 1, rise: 9 * FT - base, ridgeAxis: 0 } });
    expect(ceilingAt(r, level, levels, { x: 5, z: 7.5 * FT })).toBeCloseTo(9 * FT, 9);
    expect(ceilingAt(r, level, levels, { x: 5, z: 0 })).toBeCloseTo(base, 9);
    expect(ceilingPieces(r, level, levels)).toHaveLength(3);
  });
  it('walls under a vault fill up to it: gable ends peak, side walls stay low', () => {
    const r = room({ ceiling: { kind: 'gableVault', base: 3, pitch: 0.5, ridgeAxis: 0 } });
    const end = wall('end', [0, 0], [0, 4]);
    const side = wall('side', [0, 0], [6, 0]);
    const fe = ceilingFill(end, [r], level, levels)!;
    expect(profileAt(fe, 2)).toBeCloseTo(3 + 0.5 * 2, 2);
    expect(profileAt(fe, 0.2)).toBeLessThan(3.2);
    const fs = ceilingFill(side, [r], level, levels)!;
    expect(Math.max(...fs.map((p) => p.y))).toBeLessThan(3.1);
  });
  it('shed ceiling rises from its low edge', () => {
    const r = room({ ceiling: { kind: 'shed', base: 2, pitch: 0.25, ridgeAxis: 0 } });
    expect(ceilingAt(r, level, levels, { x: 4, z: 1 })).toBeCloseTo(3, 9);
  });
});
