import * as THREE from 'three';
import type { Id, Level, Project, Roof, Vec2 } from '../model/types';
import { insideConvex, makeSolid, planeAt, solidHeight, visibleFaces, type Plane, type RoofSolid } from '../geometry/roofs';
import { signedArea } from '../geometry/vec';
import { MeshBuilder } from './meshBuilder';
import type { Built } from './builders';

type V3 = [number, number, number];

/** Default distance from the drawn wall centre line to the outer wall face, where the roof bears. */
export const ROOF_WALL_OFFSET = 0.15;
const FASCIA = 0.16;

export const isRoofV2 = (r: Roof) => !!r.footprint && r.footprint.length >= 3;

/** The solid of one v2 roof: footprint grown to the outer wall face, planes starting at the wall top. */
export function solidOf(r: Roof, level: Level): RoofSolid {
  const fp = r.footprint!;
  const ccw = signedArea(fp) >= 0;
  const off = r.wallOffset ?? ROOF_WALL_OFFSET;
  // grow the centre-line footprint outward by `off` (mitred corners)
  const n = fp.length;
  const lines = fp.map((p, i) => {
    const q = fp[(i + 1) % n];
    const L = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    const d = { x: (q.x - p.x) / L, z: (q.z - p.z) / L };
    const out = ccw ? { x: d.z, z: -d.x } : { x: -d.z, z: d.x };
    return { p: { x: p.x + out.x * off, z: p.z + out.z * off }, d };
  });
  const grown: Vec2[] = fp.map((_, i) => {
    const A = lines[(i - 1 + n) % n];
    const B = lines[i];
    const den = A.d.x * B.d.z - A.d.z * B.d.x;
    if (Math.abs(den) < 1e-12) return B.p;
    const t = ((B.p.x - A.p.x) * B.d.z - (B.p.z - A.p.z) * B.d.x) / den;
    return { x: A.p.x + A.d.x * t, z: A.p.z + A.d.z * t };
  });
  const specs = fp.map((_, i) => r.edgeSpecs?.[i] ?? { type: 'eave' as const, pitch: r.pitch, overhang: r.eaveOverhang });
  const base = level.elevation + level.ceilingHeight + r.baseOffset;
  return makeSolid(grown, specs, base);
}

/** Solids of every v2 roof in the project, keyed by id, in a stable order. */
export function projectRoofSolids(p: Pick<Project, 'roofs' | 'levels'>): { ids: Id[]; solids: RoofSolid[] } {
  const ids: Id[] = [];
  const solids: RoofSolid[] = [];
  for (const r of Object.values(p.roofs)) {
    if (!isRoofV2(r) || r.hidden || !p.levels[r.levelId]) continue;
    ids.push(r.id);
    solids.push(solidOf(r, p.levels[r.levelId]));
  }
  return { ids, solids };
}

/** Roof underside above a plan point (for ceilings that follow the roof). */
export function roofUndersideFn(p: Pick<Project, 'roofs' | 'levels'>): (q: Vec2) => number | null {
  const { solids } = projectRoofSolids(p);
  return (q) => {
    let best: number | null = null;
    for (const s of solids) {
      const h = solidHeight(s, q);
      if (h !== null && (best === null || h > best)) best = h;
    }
    return best;
  };
}

function onOuter(s: RoofSolid, a: Vec2, b: Vec2): number {
  // index of the outer edge both points lie on, or -1
  for (let i = 0; i < s.outer.length; i++) {
    const p = s.outer[i];
    const q = s.outer[(i + 1) % s.outer.length];
    const L = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    const d = (v: Vec2) => Math.abs((q.x - p.x) * (v.z - p.z) - (q.z - p.z) * (v.x - p.x)) / L;
    if (d(a) < 1e-6 && d(b) < 1e-6) return i;
  }
  return -1;
}

/** Roof surface height along a straight plan segment, as exact breakpoints (lower envelope of the planes). */
function envelopeAlong(planes: Plane[], a: Vec2, b: Vec2): { t: number; y: number }[] {
  const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  const ts = new Set([0, 1]);
  for (let i = 0; i < planes.length; i++)
    for (let j = i + 1; j < planes.length; j++) {
      const fa = planeAt(planes[i], a) - planeAt(planes[j], a);
      const fb = planeAt(planes[i], b) - planeAt(planes[j], b);
      if (Math.abs(fa - fb) > 1e-12) {
        const t = fa / (fa - fb);
        if (t > 0 && t < 1) ts.add(t);
      }
    }
  return [...ts].sort((x, y) => x - y).map((t) => ({ t, y: Math.min(...planes.map((p) => planeAt(p, at(t)))) }));
}

/** Upright polygon on the vertical plane through a->b: (t along the segment, y), triangulated. */
function vertical(mb: MeshBuilder, m: number, a: Vec2, b: Vec2, loop: { t: number; y: number }[], outward: V3) {
  if (loop.length < 3) return;
  const L = Math.hypot(b.x - a.x, b.z - a.z);
  const contour = loop.map((p) => new THREE.Vector2(p.t * L, p.y));
  const W = (p: { t: number; y: number }): V3 => [a.x + (b.x - a.x) * p.t, p.y, a.z + (b.z - a.z) * p.t];
  for (const f of THREE.ShapeUtils.triangulateShape(contour, [])) mb.tri(m, [W(loop[f[0]]), W(loop[f[1]]), W(loop[f[2]])], outward);
}

/** True when another roof stands above this point (so this bit is buried inside it). */
function buried(solids: RoofSolid[], k: number, p: Vec2, y: number): boolean {
  return solids.some((s, j) => j !== k && insideConvex(s.outer, p) && (solidHeight(s, p) ?? -Infinity) > y + 1e-4);
}

/**
 * A v2 roof: visible faces with thickness, fascia and soffits on the eaves, rake edges, gable end panels flush with
 * the outer wall face, and (for dormers) the cheek and front walls standing on the host roof.
 */
export function buildRoofV2(roof: Roof, k: number, solids: RoofSolid[], host: RoofSolid | null): Built | null {
  const s = solids[k];
  if (!s) return null;
  const mb = new MeshBuilder();
  const ROOFING = 0, UNDER = 1, TRIM = 2, GABLE = 3, CHEEK = 4;
  const th = roof.thickness;

  for (const f of visibleFaces(solids, k)) {
    const slope = Math.hypot(f.plane.a, f.plane.b);
    const thV = th * Math.sqrt(1 + slope * slope);
    for (const piece of f.pieces) {
      const bot = piece.map((p) => [p.x, planeAt(f.plane, p), p.z] as V3);
      const top = bot.map((p) => [p[0], p[1] + thV, p[2]] as V3);
      // top and underside as fans (pieces are convex)
      for (let i = 1; i + 1 < piece.length; i++) {
        mb.tri(ROOFING, [top[0], top[i], top[i + 1]], [-f.plane.a, 1, -f.plane.b]);
        mb.tri(UNDER, [bot[0], bot[i], bot[i + 1]], [f.plane.a, -1, f.plane.b]);
      }
      // edges on the roof's outline get a fascia / rake board; inner edges (hips, ridges, valleys) stay open
      for (let i = 0; i < piece.length; i++) {
        const a = piece[i];
        const b = piece[(i + 1) % piece.length];
        const oe = onOuter(s, a, b);
        if (oe < 0) continue;
        const mx = (a.x + b.x) / 2;
        const mz = (a.z + b.z) / 2;
        const cx = piece.reduce((t, p) => t + p.x, 0) / piece.length;
        const cz = piece.reduce((t, p) => t + p.z, 0) / piece.length;
        const out: V3 = [mx - cx, 0, mz - cz];
        const eave = s.edges[oe]?.type === 'eave';
        const drop = eave ? FASCIA : 0;
        mb.quad(TRIM, [[a.x, bot[i][1] - drop, a.z], [b.x, bot[(i + 1) % piece.length][1] - drop, b.z], top[(i + 1) % piece.length], top[i]], out);
      }
    }
  }

  // soffits: boxed eaves from the wall face out to the fascia
  const n = s.line.length;
  for (let i = 0; i < n; i++) {
    const e = s.edges[i];
    if (!e || e.type !== 'eave' || e.overhang <= 1e-4) continue;
    const y = s.base - e.pitch * e.overhang - FASCIA * 0.5;
    const quad = [s.line[i], s.line[(i + 1) % n], s.outer[(i + 1) % n], s.outer[i]];
    const mid = { x: quad.reduce((t, p) => t + p.x, 0) / 4, z: quad.reduce((t, p) => t + p.z, 0) / 4 };
    if (buried(solids, k, mid, y)) continue;
    mb.quad(UNDER, quad.map((p) => [p.x, y, p.z] as V3) as [V3, V3, V3, V3], [0, -1, 0]);
  }

  const planes = s.planes.filter((p): p is Plane => !!p);
  // gable end panels: from the wall top up to the roof underside, flush with the outer wall face
  if (roof.gableEnds && planes.length) {
    const depth = 2 * (roof.wallOffset ?? ROOF_WALL_OFFSET);
    for (let i = 0; i < n; i++) {
      if (s.edges[i]?.type !== 'gable') continue;
      const a = s.line[i];
      const b = s.line[(i + 1) % n];
      const env = envelopeAlong(planes, a, b).filter((p) => p.y > s.base + 1e-4);
      if (env.length < 1) continue;
      const midT = 0.5;
      const mid = { x: a.x + (b.x - a.x) * midT, z: a.z + (b.z - a.z) * midT };
      if (buried(solids, k, mid, s.base + 0.05)) continue;
      const loop = [{ t: 0, y: s.base }, { t: 1, y: s.base }, ...[...envelopeAlong(planes, a, b)].reverse().map((p) => ({ t: p.t, y: Math.max(p.y, s.base) }))];
      const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const inward = { x: -(b.z - a.z) / L, z: (b.x - a.x) / L }; // left of a->b is inside (CCW line)
      vertical(mb, GABLE, a, b, loop, [-inward.x, 0, -inward.z]);
      const ai = { x: a.x + inward.x * depth, z: a.z + inward.z * depth };
      const bi = { x: b.x + inward.x * depth, z: b.z + inward.z * depth };
      vertical(mb, GABLE, ai, bi, loop.map((p) => ({ t: p.t, y: Math.min(p.y, Math.min(...planes.map((pl) => planeAt(pl, { x: ai.x + (bi.x - ai.x) * p.t, z: ai.z + (bi.z - ai.z) * p.t })))) })), [inward.x, 0, inward.z]);
    }
  }

  // dormer walls: every edge of the dormer from the host roof surface up to the dormer's underside
  if (host && planes.length) {
    const hostPlanes = host.planes.filter((p): p is Plane => !!p);
    for (let i = 0; i < n; i++) {
      const a = s.line[i];
      const b = s.line[(i + 1) % n];
      const all = [...planes, ...hostPlanes];
      const ts = envelopeAlong(all, a, b).map((p) => p.t);
      // breakpoints where the dormer top meets the host surface
      const topAt = (t: number) => Math.min(...planes.map((pl) => planeAt(pl, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })));
      const botAt = (t: number) => Math.min(...hostPlanes.map((pl) => planeAt(pl, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })));
      const tt = [...new Set([...ts, ...envelopeAlong(planes, a, b).map((p) => p.t), ...envelopeAlong(hostPlanes, a, b).map((p) => p.t)])].sort((x, y) => x - y);
      const pts: { t: number; top: number; bot: number }[] = [];
      for (let j = 0; j < tt.length; j++) {
        const t = tt[j];
        pts.push({ t, top: topAt(t), bot: botAt(t) });
        if (j + 1 < tt.length) {
          const u = tt[j + 1];
          const d0 = topAt(t) - botAt(t);
          const d1 = topAt(u) - botAt(u);
          if (d0 * d1 < 0) {
            const c = t + ((u - t) * d0) / (d0 - d1);
            pts.push({ t: c, top: topAt(c), bot: botAt(c) });
          }
        }
      }
      const keep = pts.filter((p) => p.top >= p.bot - 1e-9);
      if (keep.length < 2) continue;
      const loop = [...keep.map((p) => ({ t: p.t, y: p.bot })), ...[...keep].reverse().map((p) => ({ t: p.t, y: p.top }))];
      const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const outward: V3 = [(b.z - a.z) / L, 0, -(b.x - a.x) / L];
      vertical(mb, CHEEK, a, b, loop, outward);
    }
  }

  if (mb.isEmpty) return null;
  return { geometry: mb.build(), materialIds: [roof.materialId, 'trim-black', 'trim-black', roof.gableMaterialId, roof.wallMaterialId ?? roof.gableMaterialId] };
}
