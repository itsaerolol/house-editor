import type { Id, Level, Vec2, Wall } from '../model/types';
import { wallBase, wallEndsFree, wallTop } from '../model/arch';
import { buildGraph, cornerPoints, splitAtCrossings, type GraphNode } from './wallGraph';
import { dist, dot, signedArea, sub } from './vec';

/**
 * How each wall's ends meet other walls in 3D, from the same corner graph the 2D plan draws.
 * Offsets are meters along the wall from its start, per face: side A is wallVec's normal (the right of start->end),
 * side B the left. A mitred corner gives each face its own length, so faces meet exactly with no overlap.
 */
export interface WallJoint {
  startA: number;
  startB: number;
  endA: number;
  endB: number;
  /** end touches other walls (no plain square cap there) */
  joinedStart: boolean;
  joinedEnd: boolean;
  /** draw a closing cap on a joined end (this wall stands taller than everything it meets there) */
  capStart: boolean;
  capEnd: boolean;
  /** junction filler owned by this wall: a prism over `poly` from y0 to y1 (world) */
  core?: { poly: Vec2[]; y0: number; y1: number };
}

const EPS = 1e-6;

export function wallJoints(walls: Wall[], levels: Record<Id, Level>): Record<Id, WallJoint> {
  const out: Record<Id, WallJoint> = {};
  const byLevel: Record<Id, Wall[]> = {};
  for (const w of walls) (byLevel[w.levelId] ??= []).push(w);
  const buried = wallEndsFree(walls);
  for (const [levelId, list] of Object.entries(byLevel)) {
    const level = levels[levelId];
    if (!level) continue;
    const solid = list.filter((w) => w.kind !== 'rail' && w.kind !== 'divider');
    const byId = new Map(solid.map((w) => [w.id, w]));
    const pieces = splitAtCrossings(solid.map((w) => ({ id: w.id, a: w.start, b: w.end, t: w.thickness })));
    const g = buildGraph(pieces.map((x) => ({ id: x.id, a: x.a, b: x.b, t: x.t })));
    const pieceOf = new Map(pieces.map((x) => [x.id, x]));
    const span = (w: Wall) => [wallBase(w, level), wallTop(w, level, levels)] as const;
    /** the edge at node n is the real end of its parent wall (not a split point in the middle) */
    const isEnd = (n: GraphNode, k: number) => {
      const e = n.edges[k];
      const pc = pieceOf.get(e.wall)!;
      return e.end === 0 ? pc.t0 <= EPS : pc.t1 >= 1 - EPS;
    };
    for (const w of list) {
      const L = dist(w.start, w.end);
      const j: WallJoint = { startA: 0, startB: 0, endA: L, endB: L, joinedStart: false, joinedEnd: false, capStart: false, capEnd: false };
      out[w.id] = j;
      if (w.kind === 'rail' || w.kind === 'divider' || L < EPS) continue;
      const tx = (w.end.x - w.start.x) / L;
      const tz = (w.end.z - w.start.z) / L;
      const t = { x: tx, z: tz };
      const along = (p: Vec2) => dot(sub(p, w.start), t);
      for (const which of [0, 1] as const) {
        const piece = pieces.find((x) => x.parentId === w.id && (which === 0 ? x.t0 <= EPS : x.t1 >= 1 - EPS));
        const ni = piece && g.wallNodes[piece.id]?.[which];
        const node = ni !== undefined ? g.nodes[ni] : undefined;
        if (!node || node.edges.length < 2) {
          // not on another wall's centre line; it may still be buried in one: close the notch the old way
          if (!buried[w.id]?.[which]) {
            const h = w.thickness / 2;
            if (which === 0) Object.assign(j, { startA: -h, startB: -h, joinedStart: true });
            else Object.assign(j, { endA: L + h, endB: L + h, joinedEnd: true });
          }
          continue;
        }
        const k = node.edges.findIndex((e) => e.wall === piece!.id && e.end === which);
        const c = cornerPoints(node, k);
        // at the start the edge runs along t: its right side is face A. At the end it runs back: its left side is face A.
        const fa = which === 0 ? c.r : c.l;
        const fb = which === 0 ? c.l : c.r;
        const passThrough = node.edges.some((_, i) => !isEnd(node, i));
        const others = node.edges.filter((e, i) => i !== k && pieceOf.get(e.wall)!.parentId !== w.id).map((e) => byId.get(pieceOf.get(e.wall)!.parentId)!);
        const myTop = span(w)[1];
        const tallest = others.every((o) => span(o)[1] < myTop - 1e-4);
        if (which === 0) Object.assign(j, { startA: along(fa), startB: along(fb), joinedStart: true, capStart: tallest && !passThrough });
        else Object.assign(j, { endA: along(fa), endB: along(fb), joinedEnd: true, capEnd: tallest && !passThrough });
      }
    }
    // junction cores: where three or more walls end at one point (or a sharp corner bevels), fill the middle
    for (const n of g.nodes) {
      if (n.edges.length < 2) continue;
      if (n.edges.some((_, i) => !isEnd(n, i))) continue; // a wall runs straight through and covers it
      const ring: Vec2[] = [];
      let bevel = false;
      n.edges.forEach((_, k) => {
        const c = cornerPoints(n, k);
        bevel ||= c.bevel;
        ring.push(c.r, c.l);
      });
      if (n.edges.length < 3 && !bevel) continue;
      const poly: Vec2[] = [];
      for (const p of ring) if (!poly.length || dist(poly[poly.length - 1], p) > 1e-6) poly.push(p);
      if (poly.length > 2 && dist(poly[0], poly[poly.length - 1]) < 1e-6) poly.pop();
      if (poly.length < 3 || Math.abs(signedArea(poly)) < 1e-8) continue;
      const owners = n.edges.map((e) => byId.get(pieceOf.get(e.wall)!.parentId)!);
      const y0 = Math.min(...owners.map((o) => span(o)[0]));
      const y1 = Math.max(...owners.map((o) => span(o)[1]));
      const owner = owners.reduce((a, b) => (span(b)[1] > span(a)[1] ? b : a));
      if (!out[owner.id].core) out[owner.id].core = { poly, y0, y1 };
    }
  }
  return out;
}

/** Short stable text for memo keys: rebuild a wall only when its own joint changed. */
export function jointKey(j: WallJoint | undefined): string {
  if (!j) return '';
  const r = (v: number) => Math.round(v * 1e5);
  const core = j.core ? j.core.poly.map((p) => `${r(p.x)},${r(p.z)}`).join(';') + `|${r(j.core.y0)},${r(j.core.y1)}` : '';
  return [r(j.startA), r(j.startB), r(j.endA), r(j.endB), +j.joinedStart, +j.joinedEnd, +j.capStart, +j.capEnd, core].join(':');
}
