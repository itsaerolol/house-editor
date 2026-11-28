import houseJson from './house.json';
import { useStore } from '../../src/store/store';
import { createStarterProject } from '../../src/model/starter';
import type { Door, Id, Opening, Project, Room, Vec2, Wall, Window } from '../../src/model/types';
import { FT } from '../../src/model/units';
import { pointInPoly } from '../../src/model/physics';
import { sliceTop } from '../../src/editor2d/planOps';
import { DIVIDER_THICKNESS } from '../../src/model/arch';

/**
 * Brick Farmhouse, rebuilt through the editor's own actions: wall chains (auto-split, auto rooms), openings,
 * ceiling shapes, slabs, stair and roofs. No geometry is written here; the editor generates all of it.
 * Plan numbers are feet, x east / y north, as in the owner's schedule and artifact. Heights are above the main floor.
 */

type XY = [number, number];
const F = FT;
export const P = (X: number, Y: number): Vec2 => ({ x: -X * F, z: Y * F });
const T = 0.2916666666666667;
/** wing plate, main block front plate and upper floor, above the main floor */
export const PLATE = 11.4 - 0.67;
export const PLATE_MAIN = 17.0 - 0.67;
export const UPPER = 10.667;
const WAINSCOT = 3.5;

interface Op {
  type: 'win' | 'door' | 'slider' | 'garage' | 'void' | 'open';
  s: number;
  w: number;
  sill?: number;
  head: number;
  style?: string;
  arch?: boolean | number;
  panels?: number;
  grid?: string;
  /** bare opening with no casing */
  bare?: boolean;
  /** head rises (or falls) by this much across the opening */
  rake?: number;
}

interface Spec {
  name: string;
  level: 'L1' | 'L2';
  a: XY;
  b: XY;
  /** where the schedule's start point sits, for opening offsets */
  a0: XY;
  t: number;
  kind: 'exterior' | 'interior';
  /** which way is outside (plan), for exterior walls */
  out?: XY;
  fin?: 'bnb' | 'bnbw' | 'brick' | null;
  h: number;
  hEnd?: number;
  profile?: XY[];
  ops: Op[];
  /** open divider: splits an open space into rooms without building anything */
  divider?: boolean;
}

const house = houseJson as unknown as { walls: { a: XY; b: XY; kind: 'ext' | 'int'; fin: Spec['fin']; out: XY | null; t: number; h: number; ops: Op[]; tag: string | null }[]; rooms: { n: string; d: string; p: XY; c?: string }[] };

function mainSpecs(): Spec[] {
  const out: Spec[] = house.walls.map((w, i) => {
    const name = `M${String(i + 1).padStart(2, '0')}`;
    if (w.kind === 'ext' && w.out) {
      // walls sit on the stud centre line at stud thickness, as in the artifact; cladding is a finish, so every
      // inside face lands exactly where the plan has it and interior walls meet the same lines
      const a: XY = [...w.a] as XY;
      const b: XY = [...w.b] as XY;
      const h = w.h > 10.5 ? PLATE_MAIN : w.tag === 'rear' ? 11.833 : w.tag === 'low' ? 10.271 : PLATE;
      return { name, level: 'L1', a, b, a0: a, t: T, kind: 'exterior', out: w.out, fin: w.fin, h, ops: w.ops };
    }
    const tall = name === 'M48' || name === 'M49';
    // the foyer side walls run on to the header wall M71 (3 in past the hall wall line)
    const b: XY = tall ? [w.b[0], 20.463] : ([...w.b] as XY);
    return { name, level: 'L1', a: [...w.a] as XY, b, a0: [...w.a] as XY, t: w.t, kind: 'interior', h: tall ? 14 : 10, ops: w.ops };
  });
  // M71: the header between the foyer and the family room, an 8 ft opening its whole length
  // (its south face is the foyer's north side at 20.38 ft, so the 2 in wall is centred at 20.463; the schedule rounds it)
  out.push({ name: 'M71', level: 'L1', a: [37.042, 20.463], b: [48.333, 20.463], a0: [37.042, 20.463], t: 0.167, kind: 'interior', h: 14, ops: [{ type: 'open', s: 0.02, w: 11.25, head: 8 }] });
  // entry portico: brick gable wall with the arch, and its two side walls with the porch passing through
  const px0 = 36.48, px1 = 48.9, py = -3.08, m = (px1 - px0) / 2;
  const zE = 21.6 - m - 0.35 - 0.67, zA = 21.6 - 0.45 - 0.67;
  out.push({ name: 'Portico', level: 'L1', a: [px0, py], b: [px1, py], a0: [px0, py], t: 0.96, kind: 'exterior', out: [0, -1], fin: 'brick', h: zE, profile: [[0, zE], [m, zA], [2 * m, zE]], ops: [{ type: 'open', s: m - 2.5, w: 5, head: 8.4 + 2.5 - 0.67, arch: 2.5 }] });
  for (const [n, x, o] of [['Portico west', px0 + 0.425, -1], ['Portico east', px1 - 0.425, 1]] as const)
    out.push({ name: n, level: 'L1', a: [x, py], b: [x, 5.567], a0: [x, py], t: 0.85, kind: 'exterior', out: [o, 0], fin: 'brick', h: zE - 0.1, ops: [{ type: 'open', s: 2.3, w: 5.9, head: 9.08 }] });
  return out;
}

function upperSpecs(): Spec[] {
  const kx0 = 65.63, kx1 = 80.92, y0 = 0.254, y1 = 33.546, knee = 4 + 1.75 / 12, loftKnee = 5 + 2.75 / 12, gx = 61.198;
  const W = (name: string, a: XY, b: XY, h: number, o: Partial<Spec> = {}): Spec => ({ name, level: 'L2', a, b, a0: a, t: T, kind: 'interior', h, ops: [], ...o });
  // dormer bay ceiling: 7 ft 3 1/2 in at the window wall's inside face, rising 2/12 to the west
  const bayTop = (x: number) => 7 + 3.5 / 12 + (83.417 - T / 2 - x) / 6;
  // it meets the bonus room's 12/12 slope (knee at the east knee wall's inside face) here
  const bayX = (knee + (kx1 - T / 2) - (7 + 3.5 / 12) - (83.417 - T / 2) / 6) / (1 - 1 / 6);
  // upper hall: 7 ft 3 3/4 in at its south wall, 12/12 up to 9 ft; it meets the bonus slope along these lines
  const hallLow = 7 + 3.75 / 12;
  const hallXa = kx0 + T / 2 + (hallLow - knee);
  const hallXb = kx0 + T / 2 + (9 - knee);
  const loftSide: XY[] = [[0, loftKnee], [0.146, loftKnee], [0.146 + (9 - loftKnee) / 0.9417, 9], [14.65, 9]];
  return [
    // the bonus room's end walls are the garage wing's gable ends
    W('U01', [kx0, y0], [kx1, y0], knee, { out: [0, -1] }),
    W('U02', [kx0, y1], [kx1, y1], knee, { out: [0, 1] }),
    W('U03', [kx0, y0], [kx0, 12.0], knee),
    W('U04', [kx0, 24.5], [kx0, y1], knee),
    W('U05', [kx1, y0], [kx1, 2.0], knee),
    W('U06', [kx1, 12.333], [kx1, y1], knee),
    // the bay side walls run on west as headers over the bonus room's sloped ceiling (schedule note), to where the
    // bay ceiling meets that slope; under the slope they are open, so the opening's head follows the slope
    W('U07', [kx1, 2.0], [83.417, 2.0], bayTop(kx1), { hEnd: bayTop(83.417), out: [0, -1] }),
    W('U08', [kx1, 12.333], [83.417, 12.333], bayTop(kx1), { hEnd: bayTop(83.417), out: [0, 1] }),
    W('U07 header', [bayX, 2.0], [kx1, 2.0], bayTop(bayX), { hEnd: bayTop(kx1), ops: [{ type: 'open', bare: true, s: 0.001, w: kx1 - T / 2 - bayX - 0.002, head: bayTop(bayX) - 0.01, rake: knee - bayTop(bayX) }] }),
    W('U08 header', [bayX, 12.333], [kx1, 12.333], bayTop(bayX), { hEnd: bayTop(kx1), ops: [{ type: 'open', bare: true, s: 0.001, w: kx1 - T / 2 - bayX - 0.002, head: bayTop(bayX) - 0.01, rake: knee - bayTop(bayX) }] }),
    W('U09', [83.417, 2.0], [83.417, 12.333], 7 + 3.5 / 12, { kind: 'exterior', out: [1, 0], fin: 'bnb', ops: [{ type: 'win', s: 7 / 12, w: 4, sill: 3, head: 6 + 5 / 12 }, { type: 'win', s: 5 + 8 / 12, w: 4, sill: 3, head: 6 + 5 / 12 }] }),
    W('U10', [kx0, 26.917], [75.917, 26.917], knee, { profile: [[0, knee], [9 - knee, 9], [10.287, 9]], ops: [{ type: 'door', s: 7.25, w: 2.5, head: 6 + 10 / 12 }] }),
    W('U11', [75.917, 26.917], [75.917, y1], 9),
    // the hall's south wall stands on the garage roof's west slope, in the open
    W('U12', [61.42, 11.854], [kx0, 11.854], 7 + 3.75 / 12, { out: [0, -1] }),
    W('U13', [61.42, 24.646], [kx0, 24.646], 9),
    W('U14', [gx, 5.567], [gx, 24.646], loftKnee, { t: 0.4375, profile: [...loftSide.slice(0, 3), [19.079, 9]], ops: [{ type: 'door', s: 9 + 2 / 12, w: 2 + 8 / 12, head: 6 + 11 / 12 }, { type: 'open', s: 14 + 8 / 12, w: 4, head: 8.99 }] }),
    W('U15', [48.333, 20.217], [gx, 20.217], 9, { t: 0.334 }),
    W('U16', [51.0, 24.5], [61.42, 24.5], 9),
    W('U17', [50.833, 20.417], [50.833, 24.333], 9),
    W('U18', [48.333, 5.567], [48.333, 20.217], loftKnee, { profile: loftSide }),
    W('U19', [48.333, 5.567], [gx, 5.567], loftKnee, { kind: 'exterior', out: [0, -1], fin: 'bnb', profile: [[0, loftKnee], [4.396, loftKnee], [4.397, 9], [8.396, 9], [8.397, loftKnee], [12.865, loftKnee]], ops: [{ type: 'win', s: 5.25, w: 2 + 4 / 12, sill: 3 + 8 / 12, head: 8 + 1 / 12 }] }),
    // open dividers: the dormer bay and the upper hall are their own rooms, with no wall built
    W('Bay opening', [bayX, 2.0], [bayX, 12.333], bayTop(bayX), { divider: true }),
    // the upper hall runs on east under the bonus room slope (schedule notes on U12 and U13): header walls open
    // under the slope, and an open divider where the hall ceiling meets it
    W('U12 header', [kx0, 11.854], [hallXa, 11.854], hallLow, { ops: [{ type: 'open', bare: true, s: T / 2 + 0.001, w: hallXa - kx0 - T / 2 - 0.002, head: knee - 0.01, rake: hallLow - knee }] }),
    W('U13 header', [kx0, 24.646], [hallXb, 24.646], 9, { ops: [{ type: 'open', bare: true, s: T / 2 + 0.001, w: hallXb - kx0 - T / 2 - 0.002, head: knee - 0.01, rake: 9 - knee }] }),
    W('Hall opening south', [hallXa, 11.854], [hallXb, 12.0 + (9 - hallLow)], hallLow, { hEnd: 9, divider: true }),
    W('Hall opening', [hallXb, 12.0 + (9 - hallLow)], [hallXb, 24.646], 9, { divider: true }),
  ];
}

/** Bring wall ends onto the centre line of the wall they run into (what snapping does when you draw). */
function heal(specs: Spec[]) {
  for (let pass = 0; pass < 2; pass++)
    for (const w of specs)
      for (const end of ['a', 'b'] as const) {
        const p = w[end];
        const o = w[end === 'a' ? 'b' : 'a'];
        const dl = Math.hypot(p[0] - o[0], p[1] - o[1]) || 1;
        const d: XY = [(p[0] - o[0]) / dl, (p[1] - o[1]) / dl];
        let best: { s: number; x: XY } | null = null;
        for (const q of specs) {
          if (q === w || q.level !== w.level) continue;
          const ql = Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1]) || 1;
          const qd: XY = [(q.b[0] - q.a[0]) / ql, (q.b[1] - q.a[1]) / ql];
          const cr = d[0] * qd[1] - d[1] * qd[0];
          if (Math.abs(cr) < 0.2) continue;
          const r: XY = [q.a[0] - p[0], q.a[1] - p[1]];
          const s = (r[0] * qd[1] - r[1] * qd[0]) / cr;
          const u = (r[0] * d[1] - r[1] * d[0]) / cr;
          if (Math.abs(s) > q.t / 2 + 0.3 || u < -(w.t / 2 + 0.3) || u > ql + w.t / 2 + 0.3) continue;
          if (!best || Math.abs(s) < Math.abs(best.s)) best = { s, x: [p[0] + d[0] * s, p[1] + d[1] * s] };
        }
        if (best && Math.abs(best.s) > 1e-6) w[end] = best.x;
      }
}

function blank(): Project {
  const s = createStarterProject();
  return {
    ...s,
    id: 'brick-farmhouse',
    name: 'Brick Farmhouse',
    levelOrder: ['L1', 'L2'],
    levels: {
      L1: { id: 'L1', name: 'Main level', elevation: 0, ceilingHeight: 10 * F, slabThickness: 0.667 * F },
      L2: { id: 'L2', name: 'Upper level', elevation: UPPER * F, ceilingHeight: 9 * F, slabThickness: 0.667 * F },
    },
    walls: {}, openings: {}, slabs: {}, rooms: {}, stairs: {}, roofs: {}, furniture: {},
    site: { ...s.site, minX: -42, maxX: 14, minZ: -18, maxZ: 40, frontLevelId: 'L1', rearLevelId: 'L1', frontDrop: 0.67 * F, rearDrop: 0.67 * F, rampStartZ: 0, rampEndZ: 1 },
    view: { ...s.view, activeLevelId: 'L1', levelFilter: 'all', mode: 'persp', cutaway: false, showRoof: true },
  };
}

const SIDING = 'siding-white';
const BRICK = 'brick-red';
const PAINT = 'paint-cream';

export interface Built {
  project: Project;
  errors: string[];
  specs: Spec[];
}

export function buildReference(): Built {
  const S = useStore;
  const st = () => S.getState();
  const errors: string[] = [];
  const note = (what: string, errs: string[] | void) => errs && errs.length && errors.push(`${what}: ${errs[0]}`);
  st().loadProject(blank());
  S.setState({ drawRef: 'centre' });

  const specs = [...mainSpecs(), ...upperSpecs()];
  heal(specs);

  for (const sp of specs) {
    const A = P(sp.a[0], sp.a[1]);
    const B = P(sp.b[0], sp.b[1]);
    const L = Math.hypot(sp.b[0] - sp.a[0], sp.b[1] - sp.a[1]);
    // open dividers are drawn with the wall tool's Divider option: they split rooms and build nothing
    S.setState({ drawThickness: sp.t * F, drawDivider: !!sp.divider });
    const ids = st().planAddWalls(sp.level, [A, B], false);
    S.setState({ drawDivider: false });
    if (!ids.length) errors.push(`${sp.name}: wall was not created`);
    if (sp.divider) {
      for (const id of ids) note(sp.name, st().updateWall(id, { name: sp.name }));
      continue;
    }
    // which face is outside: side A is the wall's (tz, -tx) normal
    const tx = (B.x - A.x) / (L * F);
    const tz = (B.z - A.z) / (L * F);
    const outW = sp.out ? { x: -sp.out[0], z: sp.out[1] } : null;
    const aOut = outW ? outW.x * tz + outW.z * -tx > 0 : false;
    const ext = sp.fin === 'brick' ? BRICK : SIDING;
    const full: Wall = { id: '', levelId: sp.level, start: A, end: B, thickness: sp.t * F, height: sp.h * F, kind: sp.kind, finishA: PAINT, finishB: PAINT, capMaterialId: 'painted-white' };
    if (sp.hEnd !== undefined) full.heightEnd = sp.hEnd * F;
    if (sp.profile) full.topProfile = sp.profile.map(([s, h]) => [s * F, h * F] as [number, number]);
    for (const id of ids) {
      const w = st().hist.project.walls[id];
      const s0 = Math.hypot(w.start.x - A.x, w.start.z - A.z);
      const s1 = Math.hypot(w.end.x - A.x, w.end.z - A.z);
      const patch: Partial<Wall> = { name: sp.name, kind: sp.kind, height: sp.h * F, ...sliceTop(full, Math.min(s0, s1), Math.max(s0, s1), L * F) };
      patch.finishA = patch.finishB = PAINT;
      patch.capMaterialId = 'painted-white';
      if (sp.kind !== 'exterior' && sp.out) {
        // an upper wall that stands above a roof: siding outside, paint inside
        patch.finishA = aOut ? SIDING : PAINT;
        patch.finishB = aOut ? PAINT : SIDING;
      }
      if (sp.kind === 'exterior') {
        patch.finishA = aOut ? ext : PAINT;
        patch.finishB = aOut ? PAINT : ext;
        patch.capMaterialId = 'trim-black';
        if (sp.fin === 'bnbw') patch.cladding = { side: aOut ? 'A' : 'B', zones: [{ z0: -0.667 * F, z1: WAINSCOT * F, materialId: BRICK }] };
        if (sp.name.startsWith('Portico')) patch.finishA = patch.finishB = BRICK;
      }
      note(sp.name, st().updateWall(id, patch));
    }
    // openings: offsets are from the schedule's start point
    const shift = (sp.a0[0] - sp.a[0]) * ((sp.b[0] - sp.a[0]) / L) + (sp.a0[1] - sp.a[1]) * ((sp.b[1] - sp.a[1]) / L);
    const ops: Op[] = sp.ops;
    for (const o of ops) {
      if (o.type === 'void') continue;
      const off = (o.s + (sp.divider ? 0 : shift)) * F;
      const width = o.w * F;
      const piece = Object.values(st().hist.project.walls).find((w) => {
        if (w.name !== sp.name || w.levelId !== sp.level) return false;
        const s0 = Math.min(Math.hypot(w.start.x - A.x, w.start.z - A.z), Math.hypot(w.end.x - A.x, w.end.z - A.z));
        const len = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
        return off >= s0 - 1e-6 && off + width <= s0 + len + 1e-6;
      });
      if (!piece) {
        errors.push(`${sp.name}: no room for a ${o.type} at ${o.s.toFixed(2)} ft`);
        continue;
      }
      const s0 = Math.hypot(piece.start.x - A.x, piece.start.z - A.z);
      const id = `${sp.name}-${o.type}-${Math.round(o.s * 100)}`;
      const sill = (o.type === 'garage' ? -4 / 12 : o.sill ?? 0) * F;
      const base = { id, name: `${sp.name} ${o.type}`, wallId: piece.id, offset: Math.max(0, off - s0), width, height: o.head * F - sill, sill, frameMaterialId: o.type === 'win' ? 'frame-black' : 'trim-black' };
      let op: Opening;
      if (o.type === 'win') {
        const [c, r] = (o.grid ?? '2x2').split('x').map(Number);
        op = { ...base, kind: 'window', style: 'casement', muntinCols: c || 2, muntinRows: r || 2 } as Window;
      } else {
        const style: Door['style'] = o.type === 'garage' ? 'garage' : o.type === 'slider' ? 'sliding' : o.bare ? 'open' : o.type === 'open' ? 'cased' : ['double', 'french', 'bifold', 'entry'].includes(o.style ?? '') ? 'double' : 'single';
        op = { ...base, kind: 'door', style, hinge: 'start', open: style === 'cased' || style === 'open', leafMaterialId: o.type === 'garage' ? 'garage-door' : o.style === 'entry' ? 'door-entry' : 'door-int' } as Door;
        if (o.type === 'slider') (op as Door).panels = o.panels ?? 3;
        if (o.type === 'garage') (op as Door).panels = o.w > 12 ? 2 : 1;
        if (o.arch) op.arch = typeof o.arch === 'number' ? o.arch * F : (o.w / 4) * F;
        if (o.rake) op.headRake = o.rake * F;
      }
      note(`${sp.name} ${o.type}`, st().addOpening(op));
    }
  }

  /* ---------------- room dividers (the wall tool's Divider option): the zones of the open plan */
  const DIV = DIVIDER_THICKNESS / F;
  /** the exact end of a scheduled wall near a schedule point, in plan feet */
  const node = (name: string, X: number, Y: number): XY => {
    let best: XY = [X, Y];
    let d = Infinity;
    for (const w of Object.values(st().hist.project.walls)) {
      if (w.name !== name || w.levelId !== 'L1') continue;
      for (const q of [w.start, w.end]) {
        const e = Math.hypot(-q.x / F - X, q.z / F - Y);
        if (e < d) (d = e), (best = [-q.x / F, q.z / F]);
      }
    }
    if (d > 0.2) errors.push(`${name} has no end near ${X}, ${Y}`);
    return best;
  };
  /** a divider that runs on from a wall takes that wall's thickness (`t`, feet), so the room edge carries on along its face */
  const divide = (name: string, a: XY, b: XY, t?: number) => {
    S.setState({ drawDivider: true });
    const ids = st().planAddWalls('L1', [P(a[0], a[1]), P(b[0], b[1])], false);
    S.setState({ drawDivider: false });
    if (!ids.length) errors.push(`${name}: divider was not created`);
    for (const id of ids) note(name, st().updateWall(id, { name, ...(t ? { thickness: t * F } : {}) }));
  };
  {
    // the halls: close the openings either side of the family room's media wall M38 (1 ft 1/4 in deep)
    const m38s = node('M38', 24.617, 23.95);
    const m38e = node('M38', 24.617, 37.45);
    const m44 = Object.values(st().hist.project.walls).find((w) => w.name === 'M44')!.start.z / F;
    const m38t = Object.values(st().hist.project.walls).find((w) => w.name === 'M38')!.thickness / F;
    divide('Bedroom hall divider', [m38s[0], m44], m38s, m38t);
    divide('Back hall divider', m38e, node('M39', 24.735, 41.0), m38t);
    // family room: 22'-9" from the media wall's face to its east divider (21'-0" between M44 and M04 is built)
    const xF = m38s[0] + m38t / 2 + 22.75 + DIV / 2;
    const corner04 = node('M05', 40.124, 41.527);
    const y71 = Object.values(st().hist.project.walls).find((w) => w.name === 'M71')!.start.z / F;
    divide('Family room divider', [xF, y71], [xF, corner04[1]]);
    divide('Family room divider north', corner04, [xF, corner04[1]], Object.values(st().hist.project.walls).find((w) => w.name === 'M04')!.thickness / F);
    // kitchen: square off the pantry wall M56 at its corner with M54, and close it from the end of M57 to the
    // corner of the window wall, so it runs the length of M56 and is 16'-0" deep
    const k0 = node('M54', 50, 28.35);
    const m56a = node('M56', 49.895, 28.245);
    const m56b = node('M56', 65.055, 43.405);
    const ux = m56b[0] - m56a[0], uy = m56b[1] - m56a[1];
    // perpendicular to M56, toward the window wall, until it meets the family room divider
    const t = (xF - k0[0]) / -uy;
    divide('Kitchen divider south', k0, [xF, k0[1] + ux * t]);
    divide('Kitchen divider north', node('M57', 64, 44.458), node('M05', 51.43, 52.833));
    // family foyer: the line of M58 and M62 across its opening
    divide('Family foyer divider', node('M58', 67.958, 40.5), node('M62', 67.958, 48.42));
  }

  // the loft's east wall faces the garage roof south of the upper hall
  for (const w of Object.values(st().hist.project.walls)) {
    if (w.name !== 'U14' || Math.max(w.start.z, w.end.z) > 11.9 * F) continue;
    // side A's normal is (tz, -tx): west when the wall runs north, so the east face is then side B
    note('U14 outside', st().updateWall(w.id, w.end.z > w.start.z ? { finishB: SIDING } : { finishA: SIDING }));
  }

  /* ---------------- rooms: names and ceilings (what the room card does) */
  const labels: { n: string; p: XY; level: 'L1' | 'L2' }[] = [
    ...house.rooms.filter((r) => !/PORCH|OUTDOOR/.test(r.n)).map((r) => ({ n: r.n.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace('3 Car', '3-Car'), p: r.p, level: 'L1' as const })),
    ...([['Game Room Closet', [4, 30]], ['Bedroom Hall', [22, 22.5]], ['Back Hall', [20.5, 39.5]], ['Bedroom 2 Closet', [33, 19]], ['Stair', [55, 22.4]], ['Linen', [66.8, 52.6]], ['WC', [74.6, 53.3]], ['Primary Hall', [69.8, 60.5]], ['Portico', [42.7, 1]], ['Under Stair', [51.2, 26]], ['Stair Nook', [48.9, 26.5]]] as [string, XY][]).map(([n, p]) => ({ n, p, level: 'L1' as const })),
    ...([['Bonus Room', [73.3, 18]], ['Dormer Bay', [82.2, 7]], ['Upper Hall', [63.5, 18]], ['Upper Bath', [70.8, 30.2]], ['Loft', [54.7, 12.9]], ['Stairwell', [56, 22.4]]] as [string, XY][]).map(([n, p]) => ({ n, p, level: 'L2' as const })),
  ];
  st().edit('Name rooms', (d) => {
    const names: Record<Id, string[]> = {};
    for (const l of labels) {
      const q = P(l.p[0], l.p[1]);
      const r = Object.values(d.rooms).find((x) => x.levelId === l.level && pointInPoly(q.x, q.z, x.outline));
      if (r) (names[r.id] ??= []).push(l.n);
      else errors.push(`room "${l.n}" has no closed loop around its label`);
    }
    for (const [id, list] of Object.entries(names)) {
      d.rooms[id].name = list.join(' / ');
      d.rooms[id].floorMaterialId = /bath|powder|wc|utility|pantry/i.test(list[0]) ? 'tile-cream' : 'oak-natural';
      d.rooms[id].ceilingMaterialId = 'painted-white';
    }
  });
  const room = (name: string): Room | undefined => Object.values(st().hist.project.rooms).find((r) => r.name.split(' / ').includes(name));
  const setRoom = (name: string, fn: (r: Room) => void) => {
    const r = room(name);
    if (!r) return void errors.push(`room "${name}" not found`);
    st().edit(`Ceiling: ${name}`, (d) => {
      fn(d.rooms[r.id]);
    });
  };
  const NS = Math.PI / 2; // ridge runs north-south (world z)
  setRoom('Game Room', (r) => void (r.ceiling = { kind: 'gableVault', base: 10 * F, pitch: 0.5, ridgeAxis: NS, span: 2 * ((13 + 10.75 / 12 - 10) / 0.5) * F }));
  setRoom('Primary Suite', (r) => void (r.ceiling = { kind: 'gableVault', base: 10 * F, pitch: 0.5, ridgeAxis: NS, span: 2 * ((14 + 3.5 / 12 - 10) / 0.5) * F }));
  setRoom('Foyer', (r) => void (r.ceiling = { kind: 'gableVault', base: 14 * F, pitch: 0.5, ridgeAxis: NS, span: 2 * ((16.75 - 14) / 0.5) * F }));
  // the garage slab sits 4 in below the house floor; its 9 ft ceiling is 8 ft 8 in above the house floor
  setRoom('3-Car Garage', (r) => ((r.ceiling = { kind: 'flat', base: (9 - 4 / 12) * F }), (r.hasFloor = false), (r.floorMaterialId = 'concrete-floor')));
  setRoom('Stair', (r) => ((r.showCeiling = false), (r.hasFloor = true)));
  setRoom('Portico', (r) => ((r.showCeiling = false), (r.hasFloor = false)));
  setRoom('Stairwell', (r) => void (r.hasFloor = false));
  const knee = 4 + 1.75 / 12;
  setRoom('Bonus Room', (r) => void (r.ceiling = { kind: 'gableVault', base: knee * F, pitch: 1, ridgeAxis: NS, rise: (9 - knee) * F, span: 15 * F }));
  // sheds rise from their low wall's inside face: the outline starts at that wall's centre line, so back the base off
  const shed = (name: string, dir: number, faceFt: number, baseFt: number, pitch: number, capFt: number) =>
    setRoom(name, (r) => {
      const u = { x: Math.cos(dir), z: Math.sin(dir) };
      const u0 = Math.min(...r.outline.map((q) => q.x * u.x + q.z * u.z));
      const base = baseFt * F - pitch * (faceFt * F - u0);
      r.ceiling = { kind: 'shed', base, pitch, ridgeAxis: dir, rise: capFt * F - base };
    });
  shed('Loft', NS, 5.713, 5 + 2.75 / 12, 0.9417, 9);
  // dormer bay: 7 ft 3 1/2 in at the window wall, rising 2/12 west (world +x) to 7 ft 8 in
  shed('Dormer Bay', 0, -(83.417 - T / 2), 7 + 3.5 / 12, 1 / 6, 9);
  // the upper bath sits under the same 12/12 slope as the bonus room, up to the 9 ft flat (east is world -x)
  shed('Upper Bath', Math.PI, 65.63 + T / 2, knee, 1, 9);
  // the hall ceiling rises 12/12 from 7 ft 3 3/4 in at its south wall to 9 ft
  shed('Upper Hall', NS, 12.0, 7 + 3.75 / 12, 1, 9);

  /* ---------------- slabs (the Floor tool) */
  const HF: XY[] = [[0, 0], [11.958, 0], [11.958, -1.958], [24.25, -1.958], [24.25, 5.567], [61.125, 5.567], [61.125, 29.15], [65.515, 33.54], [85.417, 33.54], [85.417, 42.83], [88.208, 42.83], [88.208, 64.32], [85.417, 64.32], [85.417, 81.5], [67.958, 81.5], [67.958, 66.208], [51.43, 66.208], [51.43, 52.833], [40.124, 41.527], [15.958, 41.527], [15.958, 51.53], [0, 51.53]];
  const GAR: XY[] = [[61.125, -1.958], [73.42, -1.958], [73.42, 0], [85.417, 0], [85.417, 33.54], [65.515, 33.54], [61.125, 29.15]];
  const slab = (level: 'L1' | 'L2', pts: XY[], name: string, drop = 0) => {
    const id = st().addSlab(level, pts.map(([x, y]) => P(x, y)));
    if (!id) return void errors.push(`slab ${name} was not created`);
    st().edit('Slab', (d) => {
      d.slabs[id].name = name;
      d.slabs[id].topOffset = -drop * F;
    });
  };
  slab('L1', HF, 'House floor');
  slab('L1', GAR, 'Garage slab', 4 / 12);
  slab('L2', [[48.333, 5.567], [61.3, 5.567], [61.3, 20.25], [48.333, 20.25]], 'Loft floor');
  slab('L2', [[61.0, 20.38], [61.3, 20.38], [61.3, 12.0], [65.63, 12.0], [65.63, 0.3], [80.92, 0.3], [80.92, 2.0], [83.4, 2.0], [83.4, 12.3], [80.92, 12.3], [80.92, 33.5], [65.63, 33.5], [65.63, 24.5], [61.3, 24.5], [61.3, 24.354], [61.0, 24.354]], 'Bonus floor');

  /* ---------------- stair (the Stair tool): straight run, 18 risers, climbing east */
  S.setState({ stairType: 'straight' });
  const stairId = st().addStair('L1', P(48.2, 20.47), { x: -1, z: 0 }, { x: 0, z: 1 });
  if (stairId) st().edit('Stair size', (d) => {
    Object.assign(d.stairs[stairId], { laneWidth: 3.86 * F, treadDepth: 0.8 * F, risersPerFlight: 9, name: 'Main stair' });
  });
  else errors.push('stair was not created');

  /* ---------------- roofs (the Roof tool, then the roof card) */
  type E = { t: 'eave' | 'gable'; p?: number; ov?: number; lift?: number };
  const eave = (ov = 0, p = 1, lift = 0): E => ({ t: 'eave', p, ov, lift });
  const gable = (ov = 0): E => ({ t: 'gable', ov });
  const roof = (name: string, pts: XY[], edges: E[], baseFt: number, o: { metal?: boolean; dormerOf?: string; gableMat?: string; thick?: number } = {}): string | null => {
    const id = st().addRoof('L1', pts.map(([x, y]) => P(x, y)));
    if (!id) {
      errors.push(`roof ${name} was not created`);
      return null;
    }
    st().edit('Roof', (d) => {
      const r = d.roofs[id];
      r.name = name;
      r.baseOffset = (baseFt - 10) * F;
      r.wallOffset = 0;
      r.thickness = (o.thick ?? 0.6) * F;
      r.materialId = o.metal ? 'roof-bronze' : 'roof-shingle';
      r.gableMaterialId = o.gableMat ?? SIDING;
      r.wallMaterialId = SIDING;
      r.edgeSpecs = edges.map((e) => ({ type: e.t, pitch: e.p ?? 1, overhang: (e.ov ?? 0) * F, ...(e.lift ? { lift: e.lift * F } : {}) }));
      if (o.dormerOf) r.dormerOf = o.dormerOf;
    });
    return id;
  };
  // rectangles list their edges south, east, north, west
  const rect = (x0: number, x1: number, y0: number, y1: number): XY[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const off = T / 2;
  const yFront = -off, yRearMain = 41.527 + off, yMainFront = 5.567 - off, yRidge = 20.2, gy1 = 33.54 + off;
  const frontPitch = 0.942;
  const ridgeMain = PLATE_MAIN + (yRidge - yMainFront) * frontPitch;
  const rearPlate = 12.5 - 0.67;
  const rearPitch = (ridgeMain - rearPlate) / (yRearMain - yRidge);
  const lx0 = -off, lx1 = 24.69, rx0 = 60.85, rx1 = 85.417 + off;
  roof('Bedroom wing', rect(lx0, lx1, yFront, yRearMain), [gable(0.75), eave(0.75), gable(0), eave(0.75)], PLATE);
  const garageWing = roof('Garage wing', rect(rx0, rx1, yFront, gy1), [gable(0.75), eave(0.75), gable(0.5), eave(0.75)], PLATE);
  const main = roof('Main block', rect(22.3, 61.86, yMainFront, yRearMain), [eave(1.0, frontPitch, PLATE_MAIN - rearPlate), gable(0), eave(0, rearPitch), gable(0)], rearPlate);
  // cross gables tying the wings into the main roof; their ridge sits at the main ridge line, 27.03 ft up
  const crossHalf = 27.7 - 11.4;
  roof('Cross gable east', rect(58, 76, yRidge - crossHalf, gy1), [eave(0), gable(0.4), eave(0, 1, 27.7 - 0.67 - (gy1 - yRidge) - PLATE), gable(0)], PLATE);
  roof('Cross gable west', rect(3.5, 27, yRidge - crossHalf, yRidge + crossHalf), [eave(0), gable(0), eave(0), gable(0.4)], PLATE);
  // brick bays: small street gables nested in the big ones
  const yBay = -1.958 - T / 2;
  roof('Bay gable west', rect(11.53, lx1, yBay, 2), [gable(0.75), eave(0.75), gable(0), eave(0.75)], PLATE, { gableMat: BRICK });
  roof('Bay gable east', rect(rx0, 73.85, yBay, 2), [gable(0.75), eave(0.75), gable(0), eave(0.75)], PLATE, { gableMat: BRICK });
  // rear gables: game room, primary suite, dining
  roof('Game room gable', rect(lx0, 15.958 + off, 38, 51.53 + off), [gable(0), eave(0), gable(0.75), eave(0.75)], PLATE);
  roof('Primary suite gable', rect(67.958, rx1, gy1, 81.5 + off), [gable(0), eave(0.75), gable(0.75), eave(0)], PLATE);
  roof('Dining gable', rect(51.43 - off, 67.958, gy1, 66.208 + off), [gable(0), eave(0), gable(0.6), eave(0)], PLATE);
  roof('Bath bay shed', rect(83.2, 89.05, 42.25, 64.9), [gable(0), eave(0, 0.38), gable(0), gable(0)], PLATE + (rx1 - 83.2) - (89.05 - 83.2) * 0.38, { metal: true, thick: 0.5 });
  // two front dormers on the main slope
  for (const xc of [30.65, 54.73]) roof(`Front dormer ${xc < 40 ? 'west' : 'east'}`, rect(xc - 2.2, xc + 2.2, yMainFront, 13), [gable(0.9), eave(1.6), gable(0), eave(1.6)], 23.9 - 2.2 - 0.67, { dormerOf: main ?? undefined, thick: 0.45 });
  // shed dormer over the driveway, on the garage wing's east slope
  // (its cheeks stand a hair proud of the bay's side walls, so the siding covers the wall faces behind)
  roof('Shed dormer', rect(76.2, 83.417 + off, 2.0 - off - 0.03, 12.333 + off + 0.03), [gable(0.7), eave(1.0, 1 / 6), gable(0.7), gable(0)], UPPER + 7 + 3.5 / 12 + 0.3, { dormerOf: garageWing ?? undefined, metal: true, thick: 0.4 });
  // entry portico gable dying into the main slope
  const pm = (36.48 + 48.9) / 2, ph = (48.9 - 36.48) / 2 + 0.62;
  roof('Portico gable', rect(pm - ph, pm + ph, -3.08 - 0.48 - 0.6, 12), [gable(0), eave(0), gable(0), eave(0)], 21.6 - 0.67 - ph, { gableMat: BRICK });
  // porch roofs: standing seam sheds at the front, a low-slope roof at the rear
  for (const [xa, xb] of [[24.82, 36.48], [48.9, 60.56]]) roof(`Front porch ${xa < 40 ? 'west' : 'east'}`, rect(xa, xb, -2.1, yMainFront), [eave(0, 2.8 / (yMainFront + 2.1)), gable(0), gable(0), gable(0)], 10.9 - 0.67, { metal: true, thick: 0.3 });
  const flat = (name: string, pts: XY[]) => roof(name, pts, pts.map(() => gable(0)), 11.3 - 0.67, { metal: true, thick: 0.4 });
  flat('Back porch roof', rect(16.25, 51.14, 41.886, 51.56));
  flat('Outdoor living roof corner', [[36.46, 51.56], [41.46, 51.56], [41.46, 56.56]]);
  flat('Outdoor living roof south', rect(41.46, 51.14, 51.56, 66.5));
  flat('Outdoor living roof north', rect(41.46, 67.67, 66.5, 81.9));

  st().select(null);
  return { project: st().hist.project, errors, specs };
}
