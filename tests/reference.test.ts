import { describe, expect, it } from 'vitest';
import scheduleCsv from './reference/walls.csv?raw';
import houseJson from './reference/house.json';
import { buildReference, P, PLATE, UPPER } from './reference/buildReference';
import { detectRooms } from '../src/geometry/rooms';
import { buildGraph, splitAtCrossings, wallOutlines } from '../src/geometry/wallGraph';
import { FT, IN, formatLength, parseLength } from '../src/model/units';
import { buildWalkWorld, pointInPoly, stepWalker, type WalkState } from '../src/model/physics';
import { ceilingAt } from '../src/model/ceilings';
import { effectiveProfiles } from '../src/model/wallFill';
import { baseProfile, profileMax } from '../src/model/wallProfile';
import { projectRoofSolids, buildRoofV2 } from '../src/render/roofBuilder';
import { unionHeight } from '../src/geometry/roofs';
import { serializeProject, parseProject } from '../src/model/serialize';
import { interiorRayCheck, outsideScan } from './sceneOf';
import type { Room, Vec2 } from '../src/model/types';

const built = buildReference();
const p = built.project;
const Q = 0.25 * IN; // the 1/4 in tolerance
const ft = (m: number) => formatLength(m, 'imperial', 16);
const room = (name: string): Room => Object.values(p.rooms).find((r) => r.name.split(' / ').includes(name))!;
const levelWalls = (lv: string) => Object.values(p.walls).filter((w) => w.levelId === lv);
const detected = Object.fromEntries(p.levelOrder.map((lv) => [lv, detectRooms(levelWalls(lv).map((w) => ({ id: w.id, a: w.start, b: w.end, t: w.thickness })))]));
const innerDims = (r: Room) => detected[r.levelId].find((d) => pointInPoly(d.labelAt.x, d.labelAt.z, r.outline))?.dims ?? { width: NaN, depth: NaN, angle: 0 };

/**
 * Face-to-face clear distances through a point along a pair of square axes (what a tape reads in the room):
 * east-west and north-south, then along each wall direction of the room around the point (angled rooms).
 */
function probe(lv: string, at: Vec2): { ew: number; ns: number }[] {
  const walls = levelWalls(lv);
  const pieces = splitAtCrossings(walls.map((w) => ({ id: w.id, a: w.start, b: w.end, t: w.thickness })));
  const segs = pieces.map((x) => ({ id: x.id, a: x.a, b: x.b, t: x.t }));
  const outlines = Object.values(wallOutlines(segs, buildGraph(segs)));
  const hit = (dx: number, dz: number) => {
    let best = Infinity;
    for (const poly of outlines)
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const ex = b.x - a.x;
        const ez = b.z - a.z;
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const t = ((a.x - at.x) * ez - (a.z - at.z) * ex) / den;
        const u = ((a.x - at.x) * dz - (a.z - at.z) * dx) / den;
        if (t > 1e-6 && u >= 0 && u <= 1 && t < best) best = t;
      }
    return best;
  };
  const room = detected[lv].find((d) => pointInPoly(at.x, at.z, d.inner));
  const dirs = [0, ...(room?.inner ?? []).map((q, i, a) => Math.atan2(a[(i + 1) % a.length].z - q.z, a[(i + 1) % a.length].x - q.x))];
  const seen = new Set<number>();
  const out: { ew: number; ns: number }[] = [];
  for (const ang of dirs) {
    const key = Math.round((((ang % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)) * 1e4);
    if (seen.has(key)) continue;
    seen.add(key);
    const c = Math.cos(ang), s = Math.sin(ang);
    out.push({ ew: hit(c, s) + hit(-c, -s), ns: hit(-s, c) + hit(s, -c) });
  }
  return out;
}

describe('reference house: build', () => {
  it('builds through the editor actions with no errors', () => {
    if (built.errors.length) console.log('BUILD ERRORS', JSON.stringify(built.errors));
    expect(built.errors).toEqual([]);
    expect(Object.keys(p.roofs).length).toBeGreaterThanOrEqual(20);
    expect(Object.keys(p.stairs)).toHaveLength(1);
  });
  it('every schedule wall is there at its scheduled length', () => {
    const rows = scheduleCsv.split(String.fromCharCode(10)).map((r: string) => r.trim()).slice(1).filter(Boolean);
    const worst: string[] = [];
    let n = 0;
    for (const row of rows) {
      const cells = row.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c: string) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
      const id = cells[0];
      const length = cells[5];
      if (id === 'U20' || id === 'U21') continue; // dormer cheek headers: the schedule says to skip them
      const want = parseLength(length, 'imperial')!;
      const got = Object.values(p.walls).filter((w) => w.name === id).reduce((s, w) => s + Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z), 0);
      n++;
      // the schedule rounds to the inch and measures some walls to the outside corner
      if (Math.abs(got - want) > 6 * IN) worst.push(`${id}: ${ft(got)} vs ${length}`);
    }
    expect(n).toBe(90);
    expect(worst).toEqual([]);
  });
  it('saves and reopens as a v2 file', async () => {
    const r = parseProject(serializeProject(p, true));
    expect(r.ok).toBe(true);
    // WRITE_REFERENCE=1 writes reference/brick-farmhouse.json, ready for Home > Import
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    if (env?.WRITE_REFERENCE) {
      const mod = 'node:fs';
      const fs = (await import(/* @vite-ignore */ mod)) as { writeFileSync: (path: URL, data: string) => void };
      fs.writeFileSync(new URL('../reference/brick-farmhouse.json', import.meta.url), serializeProject(p));
    }
  });
});

describe('reference house: rooms', () => {
  const labels = (houseJson as unknown as { rooms: { n: string; d: string; p: [number, number] }[] }).rooms.filter((r) => /x/.test(r.d) && !/PORCH|OUTDOOR/.test(r.n));
  const upper = [
    { n: 'BONUS ROOM', d: '15\'-0" x 33\'-0"', p: [73.3, 18] as [number, number], lv: 'L2' },
    { n: 'LOFT', d: '12\'-6" x 14\'-4"', p: [54.7, 12.9] as [number, number], lv: 'L2' },
  ];
  const all = [...labels.map((l) => ({ ...l, lv: 'L1' })), ...upper];
  const results = all.map((l) => {
    const [a, b] = l.d.split(' x ').map((s) => parseLength(s.trim(), 'imperial')!);
    // the garage label sits in its front bay; measure the main rectangle
    const at = l.n === '3 CAR GARAGE' ? P(78, 17) : P(l.p[0], l.p[1]);
    const r = Object.values(p.rooms).find((x) => x.levelId === l.lv && pointInPoly(at.x, at.z, x.outline));
    const d = r ? innerDims(r) : { width: NaN, depth: NaN };
    const pr = probe(l.lv, at);
    const off = (x: number, y: number) => Math.min(Math.max(Math.abs(x - a), Math.abs(y - b)), Math.max(Math.abs(x - b), Math.abs(y - a)));
    const best = pr.reduce((x, y) => (off(y.ew, y.ns) < off(x.ew, x.ns) ? y : x));
    const tape = off(best.ew, best.ns);
    const box = Number.isFinite(d.width) ? off(d.width, d.depth) : Infinity;
    const miss = Math.min(tape, box);
    const measured = tape <= box ? `${ft(best.ew)} x ${ft(best.ns)}` : `${ft(d.width)} x ${ft(d.depth)}`;
    return { name: l.n, label: l.d, ok: miss <= Q, measured, offIn: +(miss / IN).toFixed(2) };
  });
  it('report: plan label vs measured inside size', () => {
    console.log(results.map((r) => `${r.ok ? 'ok  ' : 'MISS'} ${r.name.padEnd(16)} plan ${r.label.padEnd(18)} measured ${r.measured.padEnd(26)} off ${r.offIn}"`).join('\n'));
    expect(results.length).toBeGreaterThan(15);
  });
  it('key rooms match the plan to 1/4 in', () => {
    for (const n of ['3 CAR GARAGE', 'BONUS ROOM', 'LOFT', 'GAME ROOM', 'FAMILY ROOM', 'PRIMARY SUITE', 'FOYER', 'OFFICE', 'BEDROOM 3', 'BEDROOM 4']) expect(results.find((r) => r.name === n), n).toMatchObject({ ok: true });
  });
  it('room dividers give the open plan its own rooms', () => {
    for (const n of ['Family Room', 'Kitchen', 'Dining', 'Family Foyer', 'Bedroom Hall', 'Back Hall', 'Stair']) expect(room(n)?.name, n).toBe(n);
    expect(Object.values(p.walls).filter((w) => w.levelId === 'L1' && w.kind === 'divider')).toHaveLength(7);
    expect(Object.values(p.rooms).filter((r) => /^Room \d/.test(r.name))).toEqual([]);
  });
  it('kitchen: 16\'-0" deep to 1/4 in, and the run of the pantry wall is 21\'-2" to 1/2 in', () => {
    // the run is from M54's corner on M56 to the face of M57; the source corners put it at 21'-1 11/16"
    const d = innerDims(room('Kitchen'));
    expect(Math.abs(d.depth - 16 * FT)).toBeLessThan(Q);
    expect(Math.abs(d.width - (21 + 2 / 12) * FT)).toBeLessThan(0.5 * IN);
  });
  it('family room: the room card reads 22 ft 9 in x 21 ft 0 in (its dividers carry on along the wall faces)', () => {
    const d = innerDims(room('Family Room'));
    expect(Math.abs(d.width - 22.75 * FT)).toBeLessThan(Q);
    expect(Math.abs(d.depth - 21 * FT)).toBeLessThan(Q);
  });
});

describe('reference house: heights', () => {
  const h = (name: string, X: number, Y: number) => {
    const r = room(name);
    const lv = p.levels[r.levelId];
    return (ceilingAt(r, lv, p.levels, P(X, Y)) - lv.elevation) / FT;
  };
  const feet = (f: number, i = 0) => f + i / 12;
  const quarter = 0.25 / 12;
  it('game room vault: 10 ft up to 13 ft 10 3/4 in at 6/12', () => {
    expect(Math.abs(h('Game Room', 7.979, 41.4) - feet(13, 10.75))).toBeLessThan(quarter);
    expect(h('Game Room', 0.17, 41.4)).toBeCloseTo(10, 2);
    expect((h('Game Room', 5, 41.4) - h('Game Room', 3, 41.4)) / 2).toBeCloseTo(0.5, 6);
  });
  it('primary suite vault: 10 ft up to 14 ft 3 1/2 in at 6/12', () => {
    expect(Math.abs(h('Primary Suite', 76.6875, 73.85) - feet(14, 3.5))).toBeLessThan(quarter);
    expect((h('Primary Suite', 72, 73.85) - h('Primary Suite', 70, 73.85)) / 2).toBeCloseTo(0.5, 6);
  });
  it('foyer vault: 14 ft up to 16 ft 9 in at 6/12', () => {
    expect(Math.abs(h('Foyer', 42.6875, 12.9) - 16.75)).toBeLessThan(quarter);
    expect(h('Foyer', 37.2, 12.9)).toBeCloseTo(14, 1);
  });
  it('bonus room: knee 4 ft 1 3/4 in, 12/12 up to a 9 ft flat', () => {
    expect(Math.abs(h('Bonus Room', 65.63 + 0.146, 18) - feet(4, 1.75))).toBeLessThan(quarter);
    expect(h('Bonus Room', 68, 18) - h('Bonus Room', 67, 18)).toBeCloseTo(1, 6);
    expect(h('Bonus Room', 73.275, 18)).toBeCloseTo(9, 6);
    expect(h('Bonus Room', 71.5, 18)).toBeCloseTo(9, 6);
  });
  it('loft: 5 ft 2 3/4 in rising at 11.3/12 to 9 ft', () => {
    expect(Math.abs(h('Loft', 54.7, 5.713) - feet(5, 2.75))).toBeLessThan(quarter);
    expect(h('Loft', 54.7, 8) - h('Loft', 54.7, 7)).toBeCloseTo(11.3 / 12, 3);
    expect(h('Loft', 54.7, 15)).toBeCloseTo(9, 6);
  });
  it('garage: 9 ft from a slab 4 in below the house floor', () => {
    const slab = Object.values(p.slabs).find((s) => s.name === 'Garage slab')!;
    expect(slab.topOffset / FT).toBeCloseTo(-4 / 12, 6);
    expect(h('3-Car Garage', 73.27, 17) - slab.topOffset / FT).toBeCloseTo(9, 6);
  });
  it('walls fill up to the vaults: gable ends peak where the schedule says', () => {
    const eff = effectiveProfiles(p);
    const peak = (name: string) => Math.max(...Object.values(p.walls).filter((w) => w.name === name).map((w) => (profileMax(eff[w.id] ?? baseProfile(w, p.levels[w.levelId], p.levels)) - p.levels[w.levelId].elevation) / FT));
    const want: [string, number][] = [['M02', feet(13, 10.75)], ['M33', feet(13, 10.75)], ['M09', feet(14, 3.5)], ['M65', feet(14, 3.5)], ['M21', 16.75], ['M71', 16.75], ['U01', 9], ['U02', 9], ['U18', 9], ['U14', 9]];
    for (const [name, v] of want) expect(Math.abs(peak(name) - v), name).toBeLessThan(0.3 / 12);
    // knee walls stay at the knee
    for (const name of ['U03', 'U04', 'U06']) expect(Math.abs(peak(name) - feet(4, 1.75)), name).toBeLessThan(0.3 / 12);
  });
});

describe('reference house: roof', () => {
  const set = projectRoofSolids(p);
  const names = Object.values(p.roofs).map((r) => r.name);
  it('has the main gable, garage cross gable, two front dormers, shed dormer, portico and porch roofs', () => {
    for (const n of ['Main block', 'Garage wing', 'Cross gable east', 'Front dormer west', 'Front dormer east', 'Shed dormer', 'Portico gable', 'Front porch west', 'Front porch east', 'Back porch roof']) expect(names, n).toContain(n);
  });
  it('ridges sit where the artifact has them', () => {
    const at = (X: number, Y: number) => unionHeight(set.solids, P(X, Y))! / FT;
    // main ridge about 30.4 ft above the floor; wing ridges are the plate plus half the wing
    expect(at(40, 20.2)).toBeCloseTo(17 - 0.67 + (20.2 - (5.567 - 0.1458)) * 0.942, 1);
    expect(at(73.28, 10)).toBeGreaterThan(PLATE + 12);
    expect(at(12.2, 30)).toBeGreaterThan(PLATE + 12);
  });
  it('every roof builds', () => {
    let n = 0;
    for (const r of Object.values(p.roofs)) {
      const k = set.ids.indexOf(r.id);
      if (buildRoofV2(r, k, set.solids, r.dormerOf ? set.solids[set.ids.indexOf(r.dormerOf)] : null)) n++;
    }
    expect(n).toBe(Object.keys(p.roofs).length);
  });
  it('closes every valley and gable: nothing from inside shows above the plate, from any side', () => {
    const bad = outsideScan(p, (PLATE + 0.6) * FT, 33 * FT, { x0: -93 * FT, x1: 4 * FT, z0: -6 * FT, z1: 84 * FT }, ['roof-shingle', 'roof-bronze', 'siding-white', 'brick-red', 'trim-black']);
    if (bad.length) console.log('OUTSIDE', JSON.stringify(bad.slice(0, 12)));
    expect(bad).toEqual([]);
  }, 60000);
});

describe('reference house: walk mode', () => {
  const world = buildWalkWorld(p);
  const run = (s: WalkState, mx: number, mz: number, seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) s = stepWalker(world, s, mx, mz, 1 / 60, false);
    return s;
  };
  it('climbs the stair to the upper floor and comes back down', () => {
    const start = P(47.6, 22.4);
    let s: WalkState = { x: start.x, z: start.z, y: 0, vy: 0, onGround: true };
    s = run(s, -1.4, 0, 3.4); // east is -x
    expect(s.y / FT).toBeGreaterThan(UPPER - 1.5);
    s = run(s, -1.0, 0, 1.0);
    expect(Math.abs(s.y / FT - UPPER)).toBeLessThan(0.1);
    s = run(s, 1.4, 0, 5);
    expect(s.y / FT).toBeLessThan(0.7);
  });
  it('stops at walls and at closed doors', () => {
    // bedroom 4, walking west into the outside wall
    const a = P(5.98, 17.85);
    const s1 = run({ x: a.x, z: a.z, y: 0, vy: 0, onGround: true }, 2.5, 0, 4);
    expect(-s1.x / FT).toBeGreaterThan(0.146);
    // bedroom 4, walking south into the closed bath door in M28
    const b = P(1.75, 14);
    const s2 = run({ x: b.x, z: b.z, y: 0, vy: 0, onGround: true }, 0, -2.5, 4);
    expect(s2.z / FT).toBeGreaterThan(11.25);
  });
});

describe('reference house: interior ray check', () => {
  it('no room sees roofing, siding, brick or sky except through glass', { timeout: 120000 }, () => {
    const bad = interiorRayCheck(p, 160, ['brick-red']);
    const summary: Record<string, number> = {};
    for (const b of bad) {
      const k = `${b.room} · ${b.why}${b.material ? ' · ' + b.material : ''}`;
      summary[k] = (summary[k] ?? 0) + 1;
    }
    if (bad.length) console.log(JSON.stringify(summary, null, 1), JSON.stringify(bad.slice(0, 10)));
    expect(bad).toEqual([]);
  });
});
