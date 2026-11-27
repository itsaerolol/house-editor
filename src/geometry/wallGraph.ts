import type { Vec2 } from '../model/types';
import { add, angleOf, dist, left, lineIntersect, norm, right, scale, segmentIntersect, sub } from './vec';

/**
 * Wall graph on one level. Walls are centre-line segments with a thickness.
 * Endpoints closer than `eps` share a node. Everything here is pure: callers map results back to the model.
 */

export interface SegWall {
  id: string;
  a: Vec2;
  b: Vec2;
  /** full thickness */
  t: number;
}

export interface GraphEdge {
  wall: string;
  /** which end of the wall sits at this node */
  end: 0 | 1;
  /** unit direction leaving the node along the wall */
  dir: Vec2;
  angle: number;
  t: number;
}

export interface GraphNode {
  id: number;
  p: Vec2;
  /** sorted by angle, increasing */
  edges: GraphEdge[];
}

export interface WallGraph {
  nodes: GraphNode[];
  /** node index at [start, end] for each wall id */
  wallNodes: Record<string, [number, number]>;
}

export const NODE_EPS = 1e-3;

export function buildGraph(walls: SegWall[], eps = NODE_EPS): WallGraph {
  const nodes: GraphNode[] = [];
  const find = (p: Vec2): number => {
    for (const n of nodes) if (dist(n.p, p) <= eps) return n.id;
    nodes.push({ id: nodes.length, p: { x: p.x, z: p.z }, edges: [] });
    return nodes.length - 1;
  };
  const wallNodes: Record<string, [number, number]> = {};
  for (const w of walls) {
    if (dist(w.a, w.b) <= eps) continue;
    const na = find(w.a);
    const nb = find(w.b);
    if (na === nb) continue;
    wallNodes[w.id] = [na, nb];
    const d = norm(sub(w.b, w.a));
    nodes[na].edges.push({ wall: w.id, end: 0, dir: d, angle: angleOf(d), t: w.t });
    const r = scale(d, -1);
    nodes[nb].edges.push({ wall: w.id, end: 1, dir: r, angle: angleOf(r), t: w.t });
  }
  for (const n of nodes) n.edges.sort((a, b) => a.angle - b.angle);
  return { nodes, wallNodes };
}

/** Longest a mitre may reach from its node, as a multiple of the thicker wall. Sharper corners fall back to a bevel. */
const MITRE_LIMIT = 4;

/**
 * Corner points of edge `e` at node `n`: [left face point, right face point], relative to e.dir.
 * Left faces meet the next edge counter-clockwise (higher angle); right faces meet the previous one.
 */
export function cornerPoints(n: GraphNode, k: number): { l: Vec2; r: Vec2; bevel: boolean } {
  const e = n.edges[k];
  const h = e.t / 2;
  const pl = add(n.p, scale(left(e.dir), h));
  const pr = add(n.p, scale(right(e.dir), h));
  if (n.edges.length < 2) return { l: pl, r: pr, bevel: false };
  const next = n.edges[(k + 1) % n.edges.length];
  const prev = n.edges[(k - 1 + n.edges.length) % n.edges.length];
  let bevel = false;
  const limit = MITRE_LIMIT * Math.max(e.t, next.t, prev.t);
  const meet = (own: Vec2, other: GraphEdge, otherSide: 'l' | 'r'): Vec2 => {
    const off = otherSide === 'r' ? right(other.dir) : left(other.dir);
    const q = add(n.p, scale(off, other.t / 2));
    const x = lineIntersect(own, e.dir, q, other.dir);
    if (!x || dist(x, n.p) > limit) {
      if (x) bevel = true;
      return own;
    }
    return x;
  };
  // left face of e meets the right face of the next edge counter-clockwise
  const l = n.edges.length === 2 && Math.abs(Math.abs(next.angle - e.angle) - Math.PI) < 1e-6 ? pl : meet(pl, next, 'r');
  const r = n.edges.length === 2 && Math.abs(Math.abs(prev.angle - e.angle) - Math.PI) < 1e-6 ? pr : meet(pr, prev, 'l');
  return { l, r, bevel };
}

/**
 * Mitred footprint polygon of every wall. At corners the faces meet exactly (no overlap, no gap).
 * At junctions of three or more walls, and at bevelled sharp corners, the node centre is added so the
 * pieces tile the junction without a hole.
 */
export interface WallFaces {
  /** right face of a->b, from the a end to the b end */
  right: [Vec2, Vec2];
  /** left face of a->b, from the a end to the b end */
  left: [Vec2, Vec2];
}

export function wallOutlines(walls: SegWall[], graph = buildGraph(walls), faces?: Record<string, WallFaces>): Record<string, Vec2[]> {
  const out: Record<string, Vec2[]> = {};
  for (const w of walls) {
    const ends = graph.wallNodes[w.id];
    if (!ends) continue;
    const [na, nb] = ends.map((i) => graph.nodes[i]);
    const ka = na.edges.findIndex((e) => e.wall === w.id && e.end === 0);
    const kb = nb.edges.findIndex((e) => e.wall === w.id && e.end === 1);
    const A = cornerPoints(na, ka);
    const B = cornerPoints(nb, kb);
    const poly: Vec2[] = [];
    // walk the right face of a->b first: at b the right face of a->b is the left face of b->a
    const centreA = na.edges.length >= 3 || A.bevel;
    const centreB = nb.edges.length >= 3 || B.bevel;
    poly.push(A.r, B.l);
    if (centreB) poly.push({ ...nb.p });
    poly.push(B.r, A.l);
    if (centreA) poly.push({ ...na.p });
    out[w.id] = poly;
    if (faces) faces[w.id] = { right: [A.r, B.l], left: [A.l, B.r] };
  }
  return out;
}

export interface SplitPiece {
  /** first piece keeps the original id; the rest get `${id}~${n}` until the caller assigns real ids */
  id: string;
  parentId: string;
  a: Vec2;
  b: Vec2;
  t: number;
  /** parameter range of the original wall this piece covers */
  t0: number;
  t1: number;
}

/**
 * Split walls where they cross (X) or where one wall's end touches another's middle (T).
 * Collinear overlaps are left alone. Returns the full piece list, in input order.
 * With `only`, just the pairs that involve one of those walls are considered.
 */
export function splitAtCrossings(walls: SegWall[], eps = NODE_EPS, only?: Set<string>): SplitPiece[] {
  // a cut stores its parameter and the exact point (the other wall's end when it is a T, so nodes match exactly)
  const cuts: Record<string, { t: number; p: Vec2 }[]> = {};
  for (const w of walls) cuts[w.id] = [];
  for (let i = 0; i < walls.length; i++) {
    for (let j = i + 1; j < walls.length; j++) {
      const a = walls[i];
      const b = walls[j];
      if (only && !only.has(a.id) && !only.has(b.id)) continue;
      const la = dist(a.a, a.b);
      const lb = dist(b.a, b.b);
      if (la <= eps || lb <= eps) continue;
      const x = segmentIntersect(a.a, a.b, b.a, b.b, eps / Math.min(la, lb));
      if (!x) continue;
      const interiorA = x.s * la > eps && (1 - x.s) * la > eps;
      const interiorB = x.t * lb > eps && (1 - x.t) * lb > eps;
      const endB = x.t * lb <= eps ? b.a : (1 - x.t) * lb <= eps ? b.b : null;
      const endA = x.s * la <= eps ? a.a : (1 - x.s) * la <= eps ? a.b : null;
      if (interiorA) cuts[a.id].push({ t: x.s, p: endB ? { ...endB } : x.p });
      if (interiorB) cuts[b.id].push({ t: x.t, p: endA ? { ...endA } : x.p });
    }
  }
  const out: SplitPiece[] = [];
  for (const w of walls) {
    const l = dist(w.a, w.b);
    const sorted = cuts[w.id].sort((p, q) => p.t - q.t);
    const stops: { t: number; p: Vec2 }[] = [{ t: 0, p: w.a }];
    for (const c of sorted) if ((c.t - stops[stops.length - 1].t) * l > eps && (1 - c.t) * l > eps) stops.push(c);
    stops.push({ t: 1, p: w.b });
    for (let k = 0; k < stops.length - 1; k++) {
      const s0 = stops[k];
      const s1 = stops[k + 1];
      out.push({ id: k === 0 ? w.id : `${w.id}~${k}`, parentId: w.id, a: { ...s0.p }, b: { ...s1.p }, t: w.t, t0: s0.t, t1: s1.t });
    }
  }
  return out;
}

/**
 * Move a shared corner: every wall end within `eps` of `from` moves to `to`.
 * Returns the new endpoints only for walls that changed.
 */
export function moveCorner(walls: SegWall[], from: Vec2, to: Vec2, eps = NODE_EPS): Record<string, { a: Vec2; b: Vec2 }> {
  const out: Record<string, { a: Vec2; b: Vec2 }> = {};
  for (const w of walls) {
    const ma = dist(w.a, from) <= eps;
    const mb = dist(w.b, from) <= eps;
    if (!ma && !mb) continue;
    out[w.id] = { a: ma ? { ...to } : { ...w.a }, b: mb ? { ...to } : { ...w.b } };
  }
  return out;
}

/** Drawn-line reference: the line the person drew is the wall's centre, inside face or outside face. */
export type DrawRef = 'centre' | 'left' | 'right';

/** Offset a drawn segment so it becomes the wall centre line. `left`/`right` mean the drawn line is that face. */
export function drawnToCentre(a: Vec2, b: Vec2, t: number, ref: DrawRef): { a: Vec2; b: Vec2 } {
  if (ref === 'centre') return { a: { ...a }, b: { ...b } };
  const d = norm(sub(b, a));
  // drawn line is the left face, so the centre sits half a thickness to the right (and vice versa)
  const off = scale(ref === 'left' ? right(d) : left(d), t / 2);
  return { a: add(a, off), b: add(b, off) };
}
