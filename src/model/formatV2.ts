import type { DimensionLine, Door, FurnitureInstance, Id, Level, MaterialDefinition, Opening, Project, Room, Roof, SiteSettings, Slab, Stair, Underlay, Vec2, ViewSettings, Wall, Window } from './types';
import { FT } from './units';

/**
 * Project file format v2: every length in feet, plan axes x east, y north, heights z up.
 * The editor keeps meters with plan (x, z) inside; this file converts at the boundary only.
 *  world x = -east * ft, world z = north * ft (the front of the house faces south / -y).
 * Walls nest their openings. Wall faces are named by side: left and right of a -> b as seen from above.
 * Angles in degrees, counter-clockwise from east. Pitches stay rise over run.
 */

type P = [number, number];
const L = (m: number) => m / FT;
const M = (f: number) => f * FT;
const P2 = (v: Vec2): P => [-v.x / FT, v.z / FT];
const P1 = (p: P): Vec2 => ({ x: -p[0] * FT, z: p[1] * FT });
const D2 = (v: Vec2): P => [-v.x, v.z];
const D1 = (p: P): Vec2 => ({ x: -p[0], z: p[1] });
const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
const Lopt = (m: number | undefined) => (m === undefined ? undefined : L(m));
const Mopt = (f: number | undefined) => (f === undefined ? undefined : M(f));
const Lnull = (m: number | null) => (m === null ? null : L(m));
const Mnull = (f: number | null) => (f === null ? null : M(f));

/** Drop undefined keys so files stay tidy and round trips compare equal. */
function clean<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/* ------------------------------------------------------------ v2 shapes (feet) */

export interface OpeningV2 {
  id: Id;
  name?: string;
  type: 'door' | 'window';
  /** feet from the wall start to the opening's near edge */
  s: number;
  width: number;
  sill: number;
  head: number;
  style: string;
  arch?: number;
  headRake?: number;
  frame: Id;
  hinge?: 'start' | 'end';
  swing?: 'default' | 'flipped';
  open?: boolean;
  leaf?: Id;
  transom?: number;
  panels?: number;
  muntins?: [number, number];
  locked?: boolean;
  hidden?: boolean;
}

export interface WallV2 {
  id: Id;
  name?: string;
  levelId: Id;
  a: P;
  b: P;
  thickness: number;
  /** null: up to the level ceiling */
  heightStart: number | null;
  heightEnd?: number | null;
  topLevelId?: Id;
  topProfile?: P[];
  cladding?: { side: 'left' | 'right'; zones: { z0: number; z1: number; material: Id }[] };
  kind: Wall['kind'];
  finishLeft: Id;
  finishRight: Id;
  cap: Id;
  baseOffset?: number;
  plinth?: { top: number; material: Id };
  locked?: boolean;
  hidden?: boolean;
  openings: OpeningV2[];
}

export interface ProjectV2 {
  id: Id;
  name: string;
  levelOrder: Id[];
  levels: Record<Id, { id: Id; name: string; floor: number; ceiling: number; slab: number }>;
  walls: Record<Id, WallV2>;
  slabs: Record<Id, unknown>;
  rooms: Record<Id, unknown>;
  stairs: Record<Id, unknown>;
  roofs: Record<Id, unknown>;
  furniture: Record<Id, unknown>;
  materials: Record<Id, unknown>;
  dimensions?: Record<Id, unknown>;
  underlays?: Record<Id, unknown>;
  site: unknown;
  view: unknown;
}

/* ------------------------------------------------------------ to v2 */

function openingTo(o: Opening): OpeningV2 {
  const base = { id: o.id, name: o.name, type: o.kind, s: L(o.offset), width: L(o.width), sill: L(o.sill), head: L(o.sill + o.height), style: o.style, arch: Lopt(o.arch), headRake: Lopt(o.headRake), frame: o.frameMaterialId, locked: o.locked, hidden: o.hidden };
  if (o.kind === 'door') return clean({ ...base, hinge: o.hinge, swing: o.swingFlip ? ('flipped' as const) : undefined, open: o.open, leaf: o.leafMaterialId, transom: Lopt(o.transom), panels: o.panels });
  return clean({ ...base, muntins: [o.muntinCols, o.muntinRows] as [number, number] });
}

function openingFrom(o: OpeningV2, wallId: Id): Opening {
  const base = { id: o.id, name: o.name, wallId, offset: M(o.s), width: M(o.width), height: M(o.head) - M(o.sill), sill: M(o.sill), frameMaterialId: o.frame, arch: Mopt(o.arch), headRake: Mopt(o.headRake), locked: o.locked, hidden: o.hidden };
  if (o.type === 'door') return clean({ ...base, kind: 'door', style: o.style as Door['style'], hinge: o.hinge ?? 'start', swingFlip: o.swing === 'flipped' ? true : undefined, open: !!o.open, leafMaterialId: o.leaf ?? 'door-int', transom: Mopt(o.transom), panels: o.panels }) as Door;
  return clean({ ...base, kind: 'window', style: o.style as Window['style'], muntinCols: o.muntins?.[0] ?? 1, muntinRows: o.muntins?.[1] ?? 1 }) as Window;
}

export function toV2(p: Project): ProjectV2 {
  const ops: Record<Id, Opening[]> = {};
  for (const o of Object.values(p.openings)) (ops[o.wallId] ??= []).push(o);
  const map = <T, U>(r: Record<Id, T>, f: (v: T) => U) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, f(v)]));
  return clean({
    id: p.id,
    name: p.name,
    levelOrder: [...p.levelOrder],
    levels: map(p.levels, (l: Level) => ({ id: l.id, name: l.name, floor: L(l.elevation), ceiling: L(l.ceilingHeight), slab: L(l.slabThickness) })),
    walls: map(p.walls, (w: Wall): WallV2 =>
      clean({
        id: w.id,
        name: w.name,
        levelId: w.levelId,
        a: P2(w.start),
        b: P2(w.end),
        thickness: L(w.thickness),
        heightStart: Lnull(w.height),
        heightEnd: w.heightEnd === undefined ? undefined : Lnull(w.heightEnd),
        topLevelId: w.topLevelId,
        topProfile: w.topProfile?.map(([s, h]) => [L(s), L(h)] as P),
        cladding: w.cladding && { side: w.cladding.side === 'A' ? ('left' as const) : ('right' as const), zones: w.cladding.zones.map((z) => ({ z0: L(z.z0), z1: L(z.z1), material: z.materialId })) },
        kind: w.kind,
        finishLeft: w.finishA,
        finishRight: w.finishB,
        cap: w.capMaterialId,
        baseOffset: Lopt(w.baseOffset),
        plinth: w.plinth && { top: L(w.plinth.top), material: w.plinth.materialId },
        locked: w.locked,
        hidden: w.hidden,
        openings: (ops[w.id] ?? []).map(openingTo),
      }),
    ),
    slabs: map(p.slabs, (s: Slab) => clean({ id: s.id, name: s.name, levelId: s.levelId, kind: s.kind, outline: s.outline.map(P2), holes: s.holes.map((h) => h.map(P2)), thickness: Lnull(s.thickness), top: L(s.topOffset), topMaterial: s.topMaterialId, sideMaterial: s.sideMaterialId, hidden: s.hidden })),
    rooms: map(p.rooms, (r: Room) =>
      clean({
        id: r.id,
        name: r.name,
        levelId: r.levelId,
        kind: r.kind,
        outline: r.outline.map(P2),
        floorMaterial: r.floorMaterialId,
        ceilingMaterial: r.ceilingMaterialId,
        ceilingHeight: Lnull(r.ceilingHeight),
        ceilingLevelId: r.ceilingLevelId,
        ceiling: r.ceiling && clean({ kind: r.ceiling.kind, base: L(r.ceiling.base), rise: Lopt(r.ceiling.rise), ridgeAxis: r.ceiling.ridgeAxis === undefined ? undefined : 180 - deg(r.ceiling.ridgeAxis), pitch: r.ceiling.pitch, inset: Lopt(r.ceiling.inset), span: Lopt(r.ceiling.span) }),
        showCeiling: r.showCeiling,
        hasFloor: r.hasFloor,
        auto: r.auto,
        hidden: r.hidden,
      }),
    ),
    stairs: map(p.stairs, (s: Stair) =>
      clean({ id: s.id, name: s.name, type: s.type, autoHole: s.autoHole, levelIds: [...s.levelIds], origin: P2(s.origin), dir: D2(s.dir), side: D2(s.side), laneWidth: L(s.laneWidth), gap: L(s.gap), treadDepth: L(s.treadDepth), landingDepth: L(s.landingDepth), risersPerFlight: s.risersPerFlight, material: s.materialId, hidden: s.hidden }),
    ),
    roofs: map(p.roofs, (r: Roof) =>
      clean({
        id: r.id,
        name: r.name,
        levelId: r.levelId,
        base: L(r.baseOffset),
        kind: r.kind,
        center: P2(r.center),
        size: [L(r.size.x), L(r.size.z)] as P,
        ridgeAxis: r.ridgeAxis === 'x' ? ('x' as const) : ('y' as const),
        pitch: r.pitch,
        eaveOverhang: L(r.eaveOverhang),
        rakeOverhang: L(r.rakeOverhang),
        thickness: L(r.thickness),
        // across a north-south ridge the high side flips with the east-west axis
        shedHigh: r.ridgeAxis === 'z' ? -r.shedHigh : r.shedHigh,
        material: r.materialId,
        gableMaterial: r.gableMaterialId,
        gableEnds: r.gableEnds,
        footprint: r.footprint?.map(P2),
        edges: r.edgeSpecs?.map((e) => clean({ type: e.type, pitch: e.pitch, overhang: L(e.overhang), lift: Lopt(e.lift) })),
        wallOffset: Lopt(r.wallOffset),
        dormerOf: r.dormerOf,
        wallMaterial: r.wallMaterialId,
        hidden: r.hidden,
      }),
    ),
    furniture: map(p.furniture, (f: FurnitureInstance) =>
      clean({ id: f.id, name: f.name, catalogId: f.catalogId, levelId: f.levelId, position: P2(f.position), elevation: L(f.elevation), rotation: deg(f.rotationY) + 180, size: [L(f.size.w), L(f.size.d), L(f.size.h)], materials: { ...f.materialOverrides }, locked: f.locked, hidden: f.hidden }),
    ),
    materials: map(p.materials, (m: MaterialDefinition) => ({ ...m, texScale: L(m.texScale) })),
    dimensions: p.dimensions && map(p.dimensions, (d: DimensionLine) => ({ id: d.id, levelId: d.levelId, a: P2(d.a), b: P2(d.b), offset: -L(d.offset) })),
    underlays: p.underlays && map(p.underlays, (u: Underlay) => clean({ levelId: u.levelId, src: u.src, pxW: u.pxW, pxH: u.pxH, feetPerPixel: L(u.scale), center: P2(u.center), rotation: u.rotation, opacity: u.opacity, locked: u.locked, hidden: u.hidden })),
    site: siteTo(p.site),
    view: p.view && clean({ ...p.view, gridSpacing: Lopt(p.view.gridSpacing) as number, cutHeight: Lopt(p.view.cutHeight) as number }),
  }) as ProjectV2;
}

function siteTo(s: SiteSettings) {
  return { west: -s.maxX / FT, east: -s.minX / FT, south: L(s.minZ), north: L(s.maxZ), groundMaterial: s.groundMaterialId, frontLevelId: s.frontLevelId, frontDrop: L(s.frontDrop), rearLevelId: s.rearLevelId, rearDrop: L(s.rearDrop), rampStartY: L(s.rampStartZ), rampEndY: L(s.rampEndZ) };
}

/* ------------------------------------------------------------ from v2 */

export function fromV2(v: ProjectV2): Project {
  const map = <T, U>(r: Record<Id, T> | undefined, f: (x: T) => U) => Object.fromEntries(Object.entries(r ?? {}).map(([k, x]) => [k, f(x)]));
  const openings: Record<Id, Opening> = {};
  const walls = map(v.walls, (w: WallV2): Wall => {
    for (const o of w.openings ?? []) openings[o.id] = openingFrom(o, w.id);
    return clean({
      id: w.id,
      name: w.name,
      levelId: w.levelId,
      start: P1(w.a),
      end: P1(w.b),
      thickness: M(w.thickness),
      height: Mnull(w.heightStart),
      heightEnd: w.heightEnd === undefined ? undefined : Mnull(w.heightEnd),
      topLevelId: w.topLevelId,
      topProfile: w.topProfile?.map(([s, h]) => [M(s), M(h)] as [number, number]),
      cladding: w.cladding && { side: w.cladding.side === 'left' ? ('A' as const) : ('B' as const), zones: w.cladding.zones.map((z) => ({ z0: M(z.z0), z1: M(z.z1), materialId: z.material })) },
      kind: w.kind,
      finishA: w.finishLeft,
      finishB: w.finishRight,
      capMaterialId: w.cap,
      baseOffset: Mopt(w.baseOffset),
      plinth: w.plinth && { top: M(w.plinth.top), materialId: w.plinth.material },
      locked: w.locked,
      hidden: w.hidden,
    });
  });
  type A = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const s = v.site as A;
  return clean({
    id: v.id,
    name: v.name,
    levelOrder: [...v.levelOrder],
    levels: map(v.levels, (l) => ({ id: l.id, name: l.name, elevation: M(l.floor), ceilingHeight: M(l.ceiling), slabThickness: M(l.slab) })),
    walls,
    openings,
    slabs: map(v.slabs as Record<Id, A>, (x: A): Slab => clean({ id: x.id, name: x.name, levelId: x.levelId, kind: x.kind, outline: x.outline.map(P1), holes: x.holes.map((h: P[]) => h.map(P1)), thickness: Mnull(x.thickness), topOffset: M(x.top), topMaterialId: x.topMaterial, sideMaterialId: x.sideMaterial, hidden: x.hidden })),
    rooms: map(v.rooms as Record<Id, A>, (x: A): Room =>
      clean({
        id: x.id,
        name: x.name,
        levelId: x.levelId,
        kind: x.kind,
        outline: x.outline.map(P1),
        floorMaterialId: x.floorMaterial,
        ceilingMaterialId: x.ceilingMaterial,
        ceilingHeight: Mnull(x.ceilingHeight),
        ceilingLevelId: x.ceilingLevelId,
        ceiling: x.ceiling && clean({ kind: x.ceiling.kind, base: M(x.ceiling.base), rise: Mopt(x.ceiling.rise), ridgeAxis: x.ceiling.ridgeAxis === undefined ? undefined : rad(180 - x.ceiling.ridgeAxis), pitch: x.ceiling.pitch, inset: Mopt(x.ceiling.inset), span: Mopt(x.ceiling.span) }),
        showCeiling: x.showCeiling,
        hasFloor: x.hasFloor,
        auto: x.auto,
        hidden: x.hidden,
      }),
    ),
    stairs: map(v.stairs as Record<Id, A>, (x: A): Stair =>
      clean({ id: x.id, name: x.name, type: x.type, autoHole: x.autoHole, levelIds: [...x.levelIds], origin: P1(x.origin), dir: D1(x.dir), side: D1(x.side), laneWidth: M(x.laneWidth), gap: M(x.gap), treadDepth: M(x.treadDepth), landingDepth: M(x.landingDepth), risersPerFlight: x.risersPerFlight, materialId: x.material, hidden: x.hidden }),
    ),
    roofs: map(v.roofs as Record<Id, A>, (x: A): Roof =>
      clean({
        id: x.id,
        name: x.name,
        levelId: x.levelId,
        baseOffset: M(x.base),
        kind: x.kind,
        center: P1(x.center),
        size: { x: M(x.size[0]), z: M(x.size[1]) },
        ridgeAxis: x.ridgeAxis === 'x' ? ('x' as const) : ('z' as const),
        pitch: x.pitch,
        eaveOverhang: M(x.eaveOverhang),
        rakeOverhang: M(x.rakeOverhang),
        thickness: M(x.thickness),
        shedHigh: x.ridgeAxis === 'y' ? -x.shedHigh : x.shedHigh,
        materialId: x.material,
        gableMaterialId: x.gableMaterial,
        gableEnds: x.gableEnds,
        footprint: x.footprint?.map(P1),
        edgeSpecs: x.edges?.map((e: A) => clean({ type: e.type, pitch: e.pitch, overhang: M(e.overhang), lift: Mopt(e.lift) })),
        wallOffset: Mopt(x.wallOffset),
        dormerOf: x.dormerOf,
        wallMaterialId: x.wallMaterial,
        hidden: x.hidden,
      }),
    ),
    furniture: map(v.furniture as Record<Id, A>, (x: A): FurnitureInstance =>
      clean({ id: x.id, name: x.name, catalogId: x.catalogId, levelId: x.levelId, position: P1(x.position), elevation: M(x.elevation), rotationY: rad(x.rotation - 180), size: { w: M(x.size[0]), d: M(x.size[1]), h: M(x.size[2]) }, materialOverrides: { ...(x.materials ?? {}) }, locked: x.locked, hidden: x.hidden }),
    ),
    materials: map(v.materials as Record<Id, A>, (m: A) => ({ ...m, texScale: M(m.texScale) })),
    dimensions: v.dimensions && map(v.dimensions as Record<Id, A>, (d: A): DimensionLine => ({ id: d.id, levelId: d.levelId, a: P1(d.a), b: P1(d.b), offset: -M(d.offset) })),
    underlays: v.underlays && map(v.underlays as Record<Id, A>, (u: A): Underlay => clean({ levelId: u.levelId, src: u.src, pxW: u.pxW, pxH: u.pxH, scale: M(u.feetPerPixel), center: P1(u.center), rotation: u.rotation, opacity: u.opacity, locked: u.locked, hidden: u.hidden })),
    site: { minX: -s.east * FT, maxX: -s.west * FT, minZ: M(s.south), maxZ: M(s.north), groundMaterialId: s.groundMaterial, frontLevelId: s.frontLevelId, frontDrop: M(s.frontDrop), rearLevelId: s.rearLevelId, rearDrop: M(s.rearDrop), rampStartZ: M(s.rampStartY), rampEndZ: M(s.rampEndY) },
    view: v.view && typeof v.view === 'object' ? clean({ ...(v.view as ViewSettings), gridSpacing: Mopt((v.view as ViewSettings).gridSpacing) as number, cutHeight: Mopt((v.view as ViewSettings).cutHeight) as number }) : undefined,
  }) as Project;
}
