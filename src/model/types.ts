/**
 * Canonical, serializable project model.
 * Meters internally. Y-up. Plan coordinates are world (x, z).
 * No Three.js objects live here.
 */

export type Id = string;
export interface Vec2 {
  x: number;
  z: number;
}

export type MaterialKind =
  | 'paint'
  | 'wood'
  | 'tile'
  | 'stone'
  | 'metal'
  | 'glass'
  | 'fabric'
  | 'roof'
  | 'siding'
  | 'ground'
  | 'foliage'
  | 'concrete'
  | 'light';

export type TextureKey =
  | 'none'
  | 'siding'
  | 'oak'
  | 'walnut'
  | 'tile'
  | 'stone'
  | 'shingle'
  | 'seam'
  | 'grass'
  | 'concrete'
  | 'pavers'
  | 'carpet'
  | 'persian'
  | 'horizon'
  | 'boucle'
  | 'linen'
  | 'leather'
  | 'burl'
  | 'vein'
  | 'brick'
  | 'limestone';

export interface MaterialDefinition {
  id: Id;
  name: string;
  kind: MaterialKind;
  color: string;
  roughness: number;
  metalness: number;
  texture: TextureKey;
  /** meters covered by one texture repeat */
  texScale: number;
  opacity?: number;
  emissive?: string;
  emissiveIntensity?: number;
}

export interface Level {
  id: Id;
  name: string;
  /** top of finished floor, meters */
  elevation: number;
  /** clear height, finished floor to ceiling */
  ceilingHeight: number;
  /** structural floor thickness (modeled separately from ceiling height) */
  slabThickness: number;
}

/** 'divider' is a room divider: it splits a room in two (names, sizes, floors) but builds nothing and blocks nothing. */
export type WallKind = 'exterior' | 'interior' | 'rail' | 'divider';

export interface Wall {
  id: Id;
  name?: string;
  levelId: Id;
  start: Vec2;
  end: Vec2;
  thickness: number;
  /** clear height above the level floor; null follows the level ceiling height */
  height: number | null;
  /** when set, the wall top follows that level's ceiling (double-height walls) */
  topLevelId?: Id;
  /** clear height at the end point (sloped top); omitted = same as the start */
  heightEnd?: number | null;
  /** top breakpoints [s, h]: s meters from the start along the wall, h meters above the level floor. Overrides the heights. */
  topProfile?: [number, number][];
  /** exterior cladding bands on one face; heights above the level floor (brick wainscot under board and batten) */
  cladding?: { side: 'A' | 'B'; zones: { z0: number; z1: number; materialId: Id }[] };
  kind: WallKind;
  /** material on the left of start->end ("side A") and right ("side B") */
  finishA: Id;
  finishB: Id;
  capMaterialId: Id;
  /** extends the wall below its default base (negative = deeper) */
  baseOffset?: number;
  /** stone band: everything below `top` (relative to level floor) uses this material */
  plinth?: { top: number; materialId: Id };
  locked?: boolean;
  hidden?: boolean;
}

export interface OpeningBase {
  id: Id;
  name?: string;
  wallId: Id;
  /** distance from wall start to the opening's start edge (meters) */
  offset: number;
  width: number;
  height: number;
  /** height of opening bottom above the wall's floor */
  sill: number;
  frameMaterialId: Id;
  /** arched head: the arc rises this far above the springline (width / 2 is a half round); the top of the arc is sill + height */
  arch?: number;
  /** raked head: the head is this much higher (or lower, negative) at the opening's far edge than at its near edge */
  headRake?: number;
  locked?: boolean;
  hidden?: boolean;
}

/** 'open' is a bare opening with no casing: a pass-through, or an open divider between two rooms */
export type DoorStyle = 'single' | 'double' | 'sliding' | 'garage' | 'cased' | 'open';

export interface Door extends OpeningBase {
  kind: 'door';
  style: DoorStyle;
  hinge: 'start' | 'end';
  /** fixed glass light over the leaf, this tall (part of the height) */
  transom?: number;
  /** sliding: number of panels (2 to 4); garage: number of bays across */
  panels?: number;
  /** mirror the swing to the other side of the wall (default opens toward the exterior side) */
  swingFlip?: boolean;
  open: boolean;
  leafMaterialId: Id;
}

export type WindowStyle = 'fixed' | 'casement' | 'transom' | 'vent';

export interface Window extends OpeningBase {
  kind: 'window';
  style: WindowStyle;
  muntinCols: number;
  muntinRows: number;
}

export type Opening = Door | Window;

export type SlabKind = 'floor' | 'deck' | 'patio' | 'drive' | 'path' | 'step';

export interface Slab {
  id: Id;
  name?: string;
  levelId: Id;
  kind: SlabKind;
  outline: Vec2[];
  holes: Vec2[][];
  /** null follows level.slabThickness */
  thickness: number | null;
  /** top surface relative to the level elevation */
  topOffset: number;
  topMaterialId: Id;
  sideMaterialId: Id;
  hidden?: boolean;
}

/** Ceiling shape of a room; heights in meters above the level floor. See model/ceilings.ts. */
export interface RoomCeiling {
  kind: 'flat' | 'gableVault' | 'shed' | 'tray' | 'followRoof';
  base: number;
  rise?: number;
  /** plan angle of the ridge (gable) or of the rise direction (shed), radians */
  ridgeAxis?: number;
  pitch?: number;
  /** tray border width */
  inset?: number;
  /** vault: inside width the slopes span (wall face to wall face); default is the room outline's width */
  span?: number;
}

export interface Room {
  id: Id;
  name: string;
  levelId: Id;
  kind: string;
  outline: Vec2[];
  floorMaterialId: Id;
  ceilingMaterialId: Id;
  /** null follows level ceiling height */
  ceilingHeight: number | null;
  /** ceiling follows that level's ceiling (double height rooms) */
  ceilingLevelId?: Id;
  /** shaped ceiling (vault, shed, tray, follow roof); overrides ceilingHeight */
  ceiling?: RoomCeiling;
  showCeiling: boolean;
  /** false = no floor finish mesh (stairwells, voids) */
  hasFloor: boolean;
  /** detected from a closed wall loop; its outline follows the walls after every edit */
  auto?: boolean;
  hidden?: boolean;
}

export type StairType = 'switchback' | 'straight' | 'L' | 'U';

export interface Stair {
  id: Id;
  name?: string;
  /** layout; older files are switchback (two flights, landing, stacked per level) */
  type?: StairType;
  /** cut the floor above automatically (stairs made in the editor) */
  autoHole?: boolean;
  /** consecutive levels (bottom to top) this stacked U-stair connects */
  levelIds: Id[];
  /** corner of lane A at the arrival edge, world plan coords */
  origin: Vec2;
  /** unit vector along the run (away from the arrival edge) */
  dir: Vec2;
  /** unit vector across the lanes (lane A at 0, lane B at laneWidth+gap) */
  side: Vec2;
  laneWidth: number;
  gap: number;
  treadDepth: number;
  landingDepth: number;
  risersPerFlight: number;
  materialId: Id;
  hidden?: boolean;
}

export type RoofKind = 'gable' | 'shed';

export interface Roof {
  id: Id;
  name?: string;
  /** roof base sits at the top of this level's walls */
  levelId: Id;
  /** adjustment from (level elevation + ceiling height) */
  baseOffset: number;
  kind: RoofKind;
  /** footprint covered (without overhang), world axes */
  center: Vec2;
  size: Vec2;
  /** direction of the ridge (gable) or of the eave line (shed) */
  ridgeAxis: 'x' | 'z';
  /** rise/run, e.g. 8/12 = 0.667 */
  pitch: number;
  eaveOverhang: number;
  rakeOverhang: number;
  thickness: number;
  /** shed only: which side across the ridge axis is high */
  shedHigh: 1 | -1;
  materialId: Id;
  gableMaterialId: Id;
  /** gable end infill (false for roofs that rest on a wall) */
  gableEnds: boolean;
  /** v2: convex footprint on the wall centre lines (overrides center, size, ridgeAxis and kind) */
  footprint?: Vec2[];
  /** v2: one per footprint edge (edge i runs footprint[i] -> footprint[i+1]) */
  edgeSpecs?: { type: 'eave' | 'gable'; pitch: number; overhang: number; lift?: number }[];
  /** v2: the roof bears this far outside the drawn line (the outer wall face); default 0.15 */
  wallOffset?: number;
  /** v2: a dormer standing on this roof; it cuts the host and gets cheek walls */
  dormerOf?: Id;
  /** v2 dormers: cheek and front wall material */
  wallMaterialId?: Id;
  hidden?: boolean;
}

/** A dimension line the person placed on a plan. `offset` moves the line off a->b, meters, positive to the left. */
export interface DimensionLine {
  id: Id;
  levelId: Id;
  a: Vec2;
  b: Vec2;
  offset: number;
}

/** A traced plan image under one level. Shown upright on screen when rotation is 0. */
export interface Underlay {
  levelId: Id;
  /** data URL (png or jpeg) */
  src: string;
  pxW: number;
  pxH: number;
  /** meters per image pixel */
  scale: number;
  /** world position of the image centre */
  center: Vec2;
  /** degrees, counter-clockwise on screen */
  rotation: number;
  opacity: number;
  locked: boolean;
  hidden?: boolean;
}

export interface MaterialOverrides {
  [slot: string]: Id;
}

export interface FurnitureInstance {
  id: Id;
  name: string;
  catalogId: string;
  levelId: Id;
  position: Vec2;
  /** height of the item base above the level floor */
  elevation: number;
  rotationY: number;
  size: { w: number; d: number; h: number };
  materialOverrides: MaterialOverrides;
  locked?: boolean;
  hidden?: boolean;
}

export type UnitSystem = 'imperial' | 'metric';
export type ViewMode =
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'iso'
  | 'persp'
  | 'plan'
  | 'walk';
export type IsoCorner = 'ne' | 'nw' | 'se' | 'sw';
export type Quality = 'high' | 'medium' | 'low';
export type TimeOfDay = 'dawn' | 'day' | 'dusk' | 'night';

export interface ViewSettings {
  units: UnitSystem;
  gridSpacing: number;
  rotationSnap: number;
  snapEnabled: boolean;
  showGrid: boolean;
  showAxes: boolean;
  showRoof: boolean;
  showCeilings: boolean;
  showFurniture: boolean;
  showLabels: boolean;
  showDimensions: boolean;
  showSite: boolean;
  /** 'all' or a level id */
  levelFilter: 'all' | Id;
  activeLevelId: Id;
  isolateActive: boolean;
  cutaway: boolean;
  cutHeight: number;
  ghostLower: boolean;
  quality: Quality;
  mode: ViewMode;
  isoCorner: IsoCorner;
  /** sky, sun and lighting preset */
  timeOfDay: TimeOfDay;
}

export interface SiteSettings {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  groundMaterialId: Id;
  /** front grade sits this far below the front level's floor */
  frontLevelId: Id;
  frontDrop: number;
  /** rear grade sits this far below the rear level's floor */
  rearLevelId: Id;
  rearDrop: number;
  /** terrain ramps between these world z values */
  rampStartZ: number;
  rampEndZ: number;
}

export interface Project {
  id: Id;
  name: string;
  levelOrder: Id[];
  levels: Record<Id, Level>;
  walls: Record<Id, Wall>;
  openings: Record<Id, Opening>;
  slabs: Record<Id, Slab>;
  rooms: Record<Id, Room>;
  stairs: Record<Id, Stair>;
  roofs: Record<Id, Roof>;
  furniture: Record<Id, FurnitureInstance>;
  materials: Record<Id, MaterialDefinition>;
  /** manual plan dimensions (optional: older files have none) */
  dimensions?: Record<Id, DimensionLine>;
  /** one underlay image per level, keyed by level id */
  underlays?: Record<Id, Underlay>;
  site: SiteSettings;
  view: ViewSettings;
}

export type EntityKind =
  | 'level'
  | 'wall'
  | 'opening'
  | 'slab'
  | 'room'
  | 'stair'
  | 'roof'
  | 'furniture'
  | 'dimension';

export interface Selection {
  kind: EntityKind;
  id: Id;
}
