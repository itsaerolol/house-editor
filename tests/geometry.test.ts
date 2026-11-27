import { describe, expect, it } from 'vitest';
import { buildGraph, drawnToCentre, moveCorner, splitAtCrossings, wallOutlines, type SegWall } from '../src/geometry/wallGraph';
import { detectRooms, matchRooms, orientedDims } from '../src/geometry/rooms';
import { snapPoint } from '../src/geometry/snap';
import { signedArea } from '../src/geometry/vec';
import { FT, IN, formatLength, parseLength } from '../src/model/units';
import type { Vec2 } from '../src/model/types';

const P = (x: number, z: number): Vec2 => ({ x, z });
const W = (id: string, a: Vec2, b: Vec2, t = 0.5 * FT): SegWall => ({ id, a, b, t });
/** feet helper */
const f = (x: number) => x * FT;

function box(x0: number, z0: number, x1: number, z1: number, t = 0.5 * FT, prefix = 'w'): SegWall[] {
  return [
    W(`${prefix}1`, P(x0, z0), P(x1, z0), t),
    W(`${prefix}2`, P(x1, z0), P(x1, z1), t),
    W(`${prefix}3`, P(x1, z1), P(x0, z1), t),
    W(`${prefix}4`, P(x0, z1), P(x0, z0), t),
  ];
}

describe('units', () => {
  it('formats to 1/16 inch and reduces fractions', () => {
    expect(formatLength(f(13) + 10.75 * IN, 'imperial', 16)).toBe(`13' 10 3/4"`);
    expect(formatLength(f(4) + 1.75 * IN, 'imperial', 16)).toBe(`4' 1 3/4"`);
    expect(formatLength(3 * IN + IN / 16, 'imperial', 16)).toBe(`3 1/16"`);
    expect(formatLength(f(12) + 6 * IN, 'imperial')).toBe(`12' 6"`);
  });
  it('parses plan-style input', () => {
    expect(parseLength(`12'6"`, 'imperial')).toBeCloseTo(f(12.5), 9);
    expect(parseLength(`12'-6"`, 'imperial')).toBeCloseTo(f(12.5), 9);
    expect(parseLength(`21' - 2"`, 'imperial')).toBeCloseTo(f(21) + 2 * IN, 9);
    expect(parseLength(`13' 10 3/4"`, 'imperial')).toBeCloseTo(f(13) + 10.75 * IN, 9);
    expect(parseLength(`350 cm`, 'imperial')).toBeCloseTo(3.5, 9);
  });
});

describe('wall graph and joins', () => {
  it('shares corner nodes', () => {
    const g = buildGraph(box(0, 0, 4, 3));
    expect(g.nodes).toHaveLength(4);
    for (const n of g.nodes) expect(n.edges).toHaveLength(2);
  });

  it('mitres an L corner exactly: outline areas sum to the true footprint', () => {
    const t = 0.2;
    const walls = [W('a', P(0, 0), P(4, 0), t), W('b', P(4, 0), P(4, 3), t)];
    const o = wallOutlines(walls);
    const total = Math.abs(signedArea(o.a)) + Math.abs(signedArea(o.b));
    // footprint of an L of two centre-line walls with square ends at the free ends
    const expected = 4 * t + 3 * t; // the mitre trades the corner square exactly
    expect(total).toBeCloseTo(expected, 9);
    // the outer corner is shared by both outlines
    const outer = P(4 + t / 2, -t / 2);
    const has = (poly: Vec2[], p: Vec2) => poly.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 1e-9);
    expect(has(o.a, outer)).toBe(true);
    expect(has(o.b, outer)).toBe(true);
  });

  it('closed box: outlines tile the ring with no overlap or gap', () => {
    const t = 0.15;
    const walls = box(0, 0, 5, 4, t);
    const o = wallOutlines(walls);
    const total = Object.values(o).reduce((s, p) => s + Math.abs(signedArea(p)), 0);
    const ring = (5 + t) * (4 + t) - (5 - t) * (4 - t);
    expect(total).toBeCloseTo(ring, 9);
  });

  it('T junction tiles without a hole', () => {
    const t = 0.2;
    const walls = splitAtCrossings([W('top', P(0, 0), P(6, 0), t), W('stem', P(3, 0), P(3, 4), t)]).map((p) => ({ id: p.id, a: p.a, b: p.b, t: p.t }));
    expect(walls).toHaveLength(3);
    const o = wallOutlines(walls);
    const total = Object.values(o).reduce((s, p) => s + Math.abs(signedArea(p)), 0);
    // straight wall 6 long + stem from the top wall face (4 - t/2)
    expect(total).toBeCloseTo(6 * t + (4 - t / 2) * t, 9);
  });

  it('splits an X crossing into four pieces and keeps parent ranges', () => {
    const pieces = splitAtCrossings([W('h', P(0, 2), P(4, 2)), W('v', P(2, 0), P(2, 4))]);
    expect(pieces).toHaveLength(4);
    const h = pieces.filter((p) => p.parentId === 'h');
    expect(h.map((p) => [p.t0, p.t1])).toEqual([
      [0, 0.5],
      [0.5, 1],
    ]);
    expect(h[0].id).toBe('h');
    expect(h[1].id).toBe('h~1');
  });

  it('moving a shared corner moves every attached wall', () => {
    const walls = box(0, 0, 4, 3);
    const moved = moveCorner(walls, P(4, 0), P(5, -1));
    expect(Object.keys(moved).sort()).toEqual(['w1', 'w2']);
    expect(moved.w1.b).toEqual(P(5, -1));
    expect(moved.w2.a).toEqual(P(5, -1));
  });

  it('turns a drawn face line into the centre line', () => {
    const t = 0.2;
    const c = drawnToCentre(P(0, 0), P(4, 0), t, 'left');
    // left of +x is +z, so the centre sits at -t/2
    expect(c.a.z).toBeCloseTo(-t / 2, 9);
    expect(drawnToCentre(P(0, 0), P(4, 0), t, 'right').a.z).toBeCloseTo(t / 2, 9);
  });
});

describe('room detection', () => {
  it('finds one room in a box with inside dimensions', () => {
    // kitchen 21'-2" x 16'-0" inside, 6" walls -> centre lines 21'-8" x 16'-6"
    const t = 0.5 * FT;
    const iw = f(21) + 2 * IN;
    const id = f(16);
    const rooms = detectRooms(box(0, 0, iw + t, id + t, t));
    expect(rooms).toHaveLength(1);
    const r = rooms[0];
    expect(Math.abs(r.dims.width - iw)).toBeLessThan(IN / 4);
    expect(Math.abs(r.dims.depth - id)).toBeLessThan(IN / 4);
    expect(r.area).toBeCloseTo(iw * id, 6);
    expect(r.wallIds.sort()).toEqual(['w1', 'w2', 'w3', 'w4']);
  });

  it('a dividing wall makes two rooms; a dangling wall makes none', () => {
    const walls = [...box(0, 0, 8, 4), W('mid', P(4, 0), P(4, 4))];
    expect(detectRooms(walls)).toHaveLength(2);
    const dangling = [...box(0, 0, 8, 4), W('stub', P(4, 0), P(4, 2))];
    const rooms = detectRooms(dangling);
    expect(rooms).toHaveLength(1);
  });

  it('detects an L shaped room with a label inside it', () => {
    const t = 0.1;
    const pts = [P(0, 0), P(6, 0), P(6, 2), P(2, 2), P(2, 5), P(0, 5)];
    const walls = pts.map((p, i) => W(`l${i}`, p, pts[(i + 1) % pts.length], t));
    const rooms = detectRooms(walls);
    expect(rooms).toHaveLength(1);
    expect(rooms[0].inner).toHaveLength(6);
    const lp = rooms[0].labelAt;
    const inArm = (lp.x > 0 && lp.x < 6 && lp.z > 0 && lp.z < 2) || (lp.x > 0 && lp.x < 2 && lp.z > 0 && lp.z < 5);
    expect(inArm).toBe(true);
  });

  it('works for walls drawn in either direction and crossing walls', () => {
    const walls = [W('a', P(0, 0), P(0, 4)), W('b', P(5, 4), P(-1, 4)), W('c', P(5, 0), P(5, 4)), W('d', P(5, 0), P(0, 0))];
    const rooms = detectRooms(walls);
    expect(rooms).toHaveLength(1);
  });

  it('keeps room identity after a wall moves', () => {
    const before = detectRooms(box(0, 0, 5, 4));
    const existing = [{ id: 'kitchen', outline: before[0].inner }];
    const after = detectRooms(box(0, 0, 6, 4));
    expect(matchRooms(existing, after)).toEqual(['kitchen']);
  });

  it('oriented dims follow a rotated room', () => {
    const a = Math.PI / 6;
    const rot = (x: number, z: number) => P(x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a));
    const d = orientedDims([rot(0, 0), rot(6, 0), rot(6, 3), rot(0, 3)]);
    expect(d.width).toBeCloseTo(6, 9);
    expect(d.depth).toBeCloseTo(3, 9);
  });
});

describe('snapping', () => {
  const segs = [{ id: 'a', a: P(0, 0), b: P(4, 0) }];
  it('prefers endpoints, then midpoints', () => {
    expect(snapPoint(P(4.05, 0.03), { segments: segs, grid: 0.1, angleStep: 15, radius: 0.2 }).kind).toBe('endpoint');
    expect(snapPoint(P(2.02, 0.05), { segments: segs, grid: 0.1, angleStep: 15, radius: 0.2 }).p).toEqual(P(2, 0));
  });
  it('snaps to 15 degree rays from the anchor with grid lengths', () => {
    const r = snapPoint(P(3.01, 3.05), { anchor: P(0, 0), segments: [], grid: 0.5, angleStep: 15, radius: 0.2 });
    expect(r.kind).toBe('angle');
    expect(Math.atan2(r.p.z, r.p.x)).toBeCloseTo(Math.PI / 4, 9);
  });
  it('finds extension-line crossings', () => {
    const s = [{ id: 'a', a: P(0, 0), b: P(1, 0) }, { id: 'b', a: P(3, 5), b: P(3, 6) }];
    const r = snapPoint(P(3.05, 0.07 + 2), { segments: s, grid: 0, angleStep: 0, radius: 0.2 });
    expect(r.kind).toBe('extension');
    const c = snapPoint(P(3.05, 0.07), { segments: s, grid: 0, angleStep: 0, radius: 0.2 });
    expect(['crossing', 'endpoint']).toContain(c.kind);
  });
  it('turns off with enabled=false', () => {
    expect(snapPoint(P(4.05, 0.03), { segments: segs, grid: 0.1, angleStep: 15, radius: 0.2, enabled: false }).kind).toBe('free');
  });
});
