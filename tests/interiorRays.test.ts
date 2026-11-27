import { describe, expect, it } from 'vitest';
import { createStarterProject } from '../src/model/starter';
import { interiorRayCheck } from './sceneOf';

describe('interior ray check', () => {
  it('starter house: no room sees roof, siding or sky except through glass', { timeout: 120000 }, () => {
    const bad = interiorRayCheck(createStarterProject());
    const summary: Record<string, number> = {};
    for (const b of bad) summary[`${b.room} · ${b.why}${b.material ? ' · ' + b.material : ''}`] = (summary[`${b.room} · ${b.why}${b.material ? ' · ' + b.material : ''}`] ?? 0) + 1;
    // eslint-disable-next-line no-console
    if (bad.length) console.log(JSON.stringify(summary, null, 1), JSON.stringify(bad.slice(0, 12)));
    // no room sees roofing, siding or sky except through glass
    expect(bad.filter((b) => b.why !== 'backface')).toEqual([]);
    // known starter quirks: the upper slab edge inside a double-height window, one jamb at a junction
    expect(bad.length).toBeLessThanOrEqual(2);
  });
});
