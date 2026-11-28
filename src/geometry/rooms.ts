import type { Vec2 } from '../model/types';
import { pointInPolygon, polygonCentroid } from '../model/geometry2d';
import { add, dist, dot, left, lineIntersect, norm, scale, signedArea, sub } from './vec';
import { buildGraph, splitAtCrossings, type SegWall } from './wallGraph';

/**
 * Rooms from closed wall loops. Walls are split at crossings first, dangling walls are pruned,
 * then every bounded face of the planar graph becomes a room.
 */

export interface DetectedRoom {
  /** centre-line loop, positive signed area */
  centreLine: Vec2[];
  /** inside face loop (each wall offset by half its thickness into the room) */
  inner: Vec2[];
  /** walls (piece parent ids) around the room, in loop order */
  wallIds: string[];
  /** inside area, m² */
  area: number;
  /** inside width and depth along the room's main axis, meters (width >= depth) */
  dims: { width: number; depth: number; angle: number };
  /** good spot for the name and area label (inside the room) */
  labelAt: Vec2;
}

/** Faces smaller than this are slivers between parallel walls, not rooms. */
const MIN_AREA = 0.4;

export function detectRooms(walls: SegWall[]): DetectedRoom[] {
  const pieces = splitAtCrossings(walls);
  const segs: SegWall[] = pieces.map((p) => ({ id: p.id, a: p.a, b: p.b, t: p.t }));
  const parentOf = new Map(pieces.map((p) => [p.id, p.parentId]));
  let g = buildGraph(segs);
  // prune dangling walls until every node has two or more walls
  let live = segs;
  for (;;) {
    const dead = new Set<string>();
    for (const n of g.nodes) if (n.edges.length === 1) dead.add(n.edges[0].wall);
    if (!dead.size) break;
    live = live.filter((s) => !dead.has(s.id));
    g = buildGraph(live);
  }
  const thick = new Map(live.map((s) => [s.id, s.t]));
  // half-edges: (node, edge index). next = at the far node, the edge just clockwise of the way back.
  const used = new Set<string>();
  const key = (n: number, k: number) => `${n}:${k}`;
  const rooms: DetectedRoom[] = [];
  for (const n0 of g.nodes) {
    for (let k0 = 0; k0 < n0.edges.length; k0++) {
      if (used.has(key(n0.id, k0))) continue;
      const loop: { node: number; edge: number }[] = [];
      let n = n0.id;
      let k = k0;
      let guard = 0;
      while (!used.has(key(n, k)) && guard++ < 10000) {
        used.add(key(n, k));
        loop.push({ node: n, edge: k });
        const e = g.nodes[n].edges[k];
        const ends = g.wallNodes[e.wall];
        const far = e.end === 0 ? ends[1] : ends[0];
        const fn = g.nodes[far];
        const back = fn.edges.findIndex((x) => x.wall === e.wall && x.end !== e.end);
        k = (back - 1 + fn.edges.length) % fn.edges.length;
        n = far;
      }
      if (n !== n0.id || k !== k0) continue;
      const centre = loop.map((h) => g.nodes[h.node].p);
      const sa = signedArea(centre);
      if (sa <= MIN_AREA) continue; // outer boundary (negative) or sliver
      // inside face: every directed edge has the room on its left
      const lines = loop.map((h) => {
        const e = g.nodes[h.node].edges[h.edge];
        const half = (thick.get(e.wall) ?? 0) / 2;
        return { p: add(g.nodes[h.node].p, scale(left(e.dir), half)), d: e.dir, wall: e.wall, n: g.nodes[h.node].p, half };
      });
      const inner: Vec2[] = [];
      for (let i = 0; i < lines.length; i++) {
        const prev = lines[(i - 1 + lines.length) % lines.length];
        const cur = lines[i];
        const x = lineIntersect(prev.p, prev.d, cur.p, cur.d);
        // a run that carries straight on (or nearly) into a thinner or thicker wall steps at the joint; intersecting
        // the two faces would throw the corner far down the room
        const straight = dot(prev.d, cur.d) > Math.cos((10 * Math.PI) / 180);
        if (straight && Math.abs(prev.half - cur.half) > 1e-9) inner.push(add(cur.n, scale(left(prev.d), prev.half)), cur.p);
        else if (x) inner.push(x);
        else inner.push(cur.p); // straight run: no corner here
      }
      const clean = dropCollinear(inner);
      const area = Math.abs(signedArea(clean));
      if (area <= MIN_AREA) continue;
      const wallIds: string[] = [];
      for (const l of lines) {
        const pid = parentOf.get(l.wall) ?? l.wall;
        if (wallIds[wallIds.length - 1] !== pid) wallIds.push(pid);
      }
      if (wallIds.length > 1 && wallIds[0] === wallIds[wallIds.length - 1]) wallIds.pop();
      rooms.push({ centreLine: dropCollinear(centre), inner: clean, wallIds, area, dims: orientedDims(clean), labelAt: labelPoint(clean) });
    }
  }
  return rooms;
}

export function dropCollinear(poly: Vec2[], eps = 1e-6): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[(i - 1 + poly.length) % poly.length];
    const b = poly[i];
    const c = poly[(i + 1) % poly.length];
    if (dist(a, b) < 1e-9) continue;
    const ab = norm(sub(b, a));
    const bc = norm(sub(c, b));
    if (Math.abs(ab.x * bc.z - ab.z * bc.x) < eps && dot(ab, bc) > 0) continue;
    out.push(b);
  }
  return out;
}

/** Width and depth of the tightest box aligned to one of the polygon's edges (the longest wins ties). */
export function orientedDims(poly: Vec2[]): { width: number; depth: number; angle: number } {
  let best = { width: 0, depth: 0, angle: 0, area: Infinity, edge: 0 };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const el = dist(a, b);
    if (el < 1e-6) continue;
    const u = norm(sub(b, a));
    const v = left(u);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of poly) {
      const pu = dot(p, u);
      const pv = dot(p, v);
      u0 = Math.min(u0, pu); u1 = Math.max(u1, pu);
      v0 = Math.min(v0, pv); v1 = Math.max(v1, pv);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area - 1e-9 || (Math.abs(area - best.area) <= 1e-9 && el > best.edge)) {
      const w = u1 - u0;
      const d = v1 - v0;
      best = { width: Math.max(w, d), depth: Math.min(w, d), angle: Math.atan2(u.z, u.x), area, edge: el };
    }
  }
  return { width: best.width, depth: best.depth, angle: best.angle };
}

/** Centroid when it is inside; otherwise the inside sample farthest from the edges. */
export function labelPoint(poly: Vec2[]): Vec2 {
  const c = polygonCentroid(poly);
  if (pointInPolygon(c, poly)) return c;
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  let best = c;
  let bestD = -1;
  const N = 24;
  for (let i = 1; i < N; i++) {
    for (let j = 1; j < N; j++) {
      const p = { x: minX + ((maxX - minX) * i) / N, z: minZ + ((maxZ - minZ) * j) / N };
      if (!pointInPolygon(p, poly)) continue;
      let d = Infinity;
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k];
        const b = poly[(k + 1) % poly.length];
        const ab = sub(b, a);
        const l2 = dot(ab, ab) || 1e-12;
        const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
        d = Math.min(d, dist(p, { x: a.x + ab.x * t, z: a.z + ab.z * t }));
      }
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  return best;
}

export interface RoomLike {
  id: string;
  outline: Vec2[];
}

/**
 * Keep room identity across edits. Each detected room takes the existing room whose outline
 * contains its label point (or that contains the existing room's centroid), best area match first.
 * Returns existing room id (or null for a new room) per detected room.
 */
export function matchRooms(existing: RoomLike[], detected: DetectedRoom[]): (string | null)[] {
  const pairs: { i: number; id: string; score: number }[] = [];
  detected.forEach((d, i) => {
    for (const r of existing) {
      if (r.outline.length < 3) continue;
      const rc = polygonCentroid(r.outline);
      const hit = pointInPolygon(d.labelAt, r.outline) || pointInPolygon(rc, d.inner) || pointInPolygon(rc, d.centreLine);
      if (!hit) continue;
      const ra = Math.abs(signedArea(r.outline));
      const score = Math.min(ra, d.area) / Math.max(ra, d.area, 1e-9);
      pairs.push({ i, id: r.id, score });
    }
  });
  pairs.sort((a, b) => b.score - a.score);
  const out: (string | null)[] = detected.map(() => null);
  const taken = new Set<string>();
  for (const p of pairs) {
    if (out[p.i] !== null || taken.has(p.id)) continue;
    out[p.i] = p.id;
    taken.add(p.id);
  }
  return out;
}
