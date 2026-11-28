import { create } from 'zustand';
import { createStarterProject } from '../model/starter';
import { DEFAULT_VIEW, parseProject, serializeProject } from '../model/serialize';
import { newId, putHistory, putProject, readHistory } from './library';
import { thumbBus } from '../viewport/thumbBus';
import { CATALOG_BY_ID } from '../model/catalog';
import { validateOpening, validateWall } from '../model/validate';
import { DIVIDER_THICKNESS, wallLength } from '../model/arch';
import type { EntityKind, Id, Opening, Project, Selection, StairType, Underlay, Vec2, ViewSettings, Wall } from '../model/types';
import { commit, projectFingerprint, redo as histRedo, reviveEntries, undo as histUndo, type HistoryState } from './history';
import { formatLength } from '../model/units';
import { offsetPolyline, splitChanged, syncRooms, nextId } from '../editor2d/planOps';
import { moveCorner } from '../geometry/wallGraph';
import { signedArea } from '../geometry/vec';
import { isConvex } from '../geometry/roofs';

export const AUTOSAVE_KEY = 'farmhouse-editor.autosave.v1';

export type Tool = 'select' | 'wall' | 'place' | 'door' | 'window' | 'dimension' | 'calibrate' | 'stair' | 'roof' | 'slab';
/** tools that only exist on the 2D plan */
export const PLAN_TOOLS: Tool[] = ['dimension', 'calibrate', 'stair', 'roof', 'slab'];
export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export interface Toast {
  id: number;
  kind: 'info' | 'error' | 'success';
  text: string;
}

export interface Placing {
  catalogId: string;
  rotationY: number;
}

interface Store {
  hist: HistoryState;
  selection: Selection | null;
  /** multi-select: every selected item, primary last. Empty when one or nothing is selected. */
  group: Selection[];
  /** touch: taps add to the selection instead of replacing it */
  addMode: boolean;
  hover: Selection | null;
  tool: Tool;
  placing: Placing | null;
  doorStyle: 'single' | 'double' | 'sliding' | 'garage' | 'cased';
  windowStyle: 'fixed' | 'casement' | 'transom' | 'vent';
  save: { status: SaveStatus; at: number | null; message?: string };
  toasts: Toast[];
  dialog: null | 'reset' | 'import-error' | 'help' | 'export';
  importErrors: string[];
  /** bumps when a viewport should reset its camera */
  resetViewNonce: number;
  /** image export request */
  exportRequest: { nonce: number; scale: number } | null;
  /** hint text shown in the status bar */
  hint: string;
  /** walkthrough position reset nonce */
  walkResetNonce: number;
  walkLocked: boolean;
  /** walk mode finish picker is open (mouse released) */
  walkPalette: boolean;
  walkInfo: { floor: string; x: number; z: number; y: number; door?: { name: string; open: boolean } | null } | null;
  /** pointer position in plan, for status display */
  cursor: Vec2 | null;
  wallDraft: { start: Vec2 } | null;
  leftTab: 'levels' | 'hierarchy' | 'catalog';
  /** the 2D plan editor covers the 3D view (the 3D camera keeps its own mode underneath) */
  planOpen: boolean;
  /** which line of the wall the person draws: its centre, inside face or outside face */
  drawRef: 'centre' | 'inside' | 'outside';
  /** thickness for newly drawn walls, meters */
  drawThickness: number;
  /** the wall tool draws room dividers (no wall is built) */
  drawDivider: boolean;
  /** layout for the stair tool */
  stairType: StairType;

  // derived
  project: () => Project;

  // actions
  edit: (label: string, recipe: (d: Project) => void, key?: string) => void;
  undo: () => void;
  redo: () => void;
  setView: (patch: Partial<ViewSettings>) => void;
  select: (s: Selection | null) => void;
  toggleInGroup: (s: Selection) => void;
  selectMany: (list: Selection[]) => void;
  setHover: (s: Selection | null) => void;
  setTool: (t: Tool) => void;
  startPlacing: (catalogId: string) => void;
  cancel: () => void;
  toast: (kind: Toast['kind'], text: string) => void;
  dismissToast: (id: number) => void;
  setDialog: (d: Store['dialog']) => void;
  loadText: (text: string) => boolean;
  loadProject: (p: Project, label?: string) => void;
  renameProject: (name: string) => void;
  resetToStarter: () => void;
  markSaved: (at: number) => void;
  setHint: (t: string) => void;
  setCursor: (c: Vec2 | null) => void;
  setWallDraft: (d: Store['wallDraft']) => void;
  setLeftTab: (t: Store['leftTab']) => void;
  requestExport: (scale: number) => void;
  resetView: () => void;
  resetWalk: () => void;

  // entity commands
  moveFurniture: (id: Id, pos: Vec2, key?: string) => void;
  rotateFurniture: (id: Id, rotationY: number, key?: string) => void;
  resizeFurniture: (id: Id, size: { w?: number; d?: number; h?: number }, key?: string) => void;
  addFurniture: (catalogId: string, levelId: Id, pos: Vec2, rotationY: number) => Id | null;
  addWall: (levelId: Id, a: Vec2, b: Vec2) => Id | null;
  addOpening: (op: Opening) => string[];
  updateOpening: (id: Id, patch: Partial<Opening>, key?: string) => string[];
  duplicateSelected: () => void;
  deleteSelected: () => void;
  toggleLock: () => void;
  toggleHidden: () => void;
  updateWall: (id: Id, patch: Partial<Wall>, key?: string) => string[];
  setPlanOpen: (open: boolean) => void;
  /** draw a chain of walls through `pts` (closed joins the last point to the first). One undo step. */
  planAddWalls: (levelId: Id, pts: Vec2[], closed: boolean) => Id[];
  /** drag a shared corner: every wall end at `from` on the level moves to `to` */
  planMoveCorner: (levelId: Id, from: Vec2, to: Vec2, key: string) => string[];
  /** move several corners at once (dragging a whole wall moves both of its ends) */
  planMoveCorners: (levelId: Id, moves: { from: Vec2; to: Vec2 }[], key: string, label?: string) => string[];
  addDimension: (levelId: Id, a: Vec2, b: Vec2, offset: number) => Id | null;
  /** a stair from `levelId` up to the next level, starting at `origin`, climbing along `dir`, turning or widening toward `side` */
  addStair: (levelId: Id, origin: Vec2, dir: Vec2, side: Vec2) => Id | null;
  /** a roof over a convex outline drawn on the wall centre lines; rectangles get a gable, other shapes a hip */
  addRoof: (levelId: Id, footprint: Vec2[]) => Id | null;
  /** a floor slab (or deck, patio) over an outline drawn on the plan */
  addSlab: (levelId: Id, outline: Vec2[]) => Id | null;
  /** create, change or (null) remove the underlay of a level */
  setUnderlay: (levelId: Id, patch: Partial<Underlay> | null, key?: string, label?: string) => void;
}

/** First visit on a phone or tablet starts at Medium with a perspective camera; the settings are the person's after that. */
export function deviceDefaults(project: Project): Project {
  if (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) return { ...project, view: { ...project.view, quality: 'medium', mode: 'persp', showGrid: false } };
  return project;
}

/** True when this device already had a working copy before this launch. */
export let hadWorkingCopy = false;

function loadInitial(): { project: Project; message?: string } {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AUTOSAVE_KEY) : null;
    if (raw) {
      const r = parseProject(raw);
      if (r.ok) {
        hadWorkingCopy = true;
        return { project: r.project };
      }
      return { project: createStarterProject(), message: `Saved project could not be restored (${r.errors[0]}). Loaded the starter house.` };
    }
  } catch {
    /* storage unavailable */
  }
  return { project: deviceDefaults({ ...createStarterProject(), id: newId(), name: 'My Farmhouse' }) };
}

const initial = loadInitial();
// ?q=low|medium|high forces the render tier at startup (slow GPUs, automated captures)
{
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('q') : null;
  if (q === 'low' || q === 'medium' || q === 'high') initial.project = { ...initial.project, view: { ...initial.project.view, quality: q } };
}
let toastId = 1;
let lastCursor: Vec2 | null = null;
export const getCursor = () => lastCursor;

const kindMap: Record<EntityKind, keyof Project | null> = {
  level: 'levels',
  wall: 'walls',
  opening: 'openings',
  slab: 'slabs',
  room: 'rooms',
  stair: 'stairs',
  roof: 'roofs',
  furniture: 'furniture',
  dimension: 'dimensions',
};

function uid(prefix: string, existing: Record<string, unknown>): Id {
  let n = Object.keys(existing).length + 1;
  let id = `${prefix}-${String(n).padStart(3, '0')}`;
  while (existing[id]) id = `${prefix}-${String(++n).padStart(3, '0')}`;
  return id;
}

export const useStore = create<Store>((set, get) => ({
  hist: { project: initial.project, past: [], future: [] },
  selection: null,
  group: [],
  addMode: false,
  hover: null,
  tool: 'select',
  placing: null,
  doorStyle: 'single',
  windowStyle: 'casement',
  save: { status: 'saved', at: null },
  toasts: initial.message ? [{ id: toastId++, kind: 'error', text: initial.message }] : [],
  dialog: null,
  importErrors: [],
  resetViewNonce: 0,
  exportRequest: null,
  hint: '',
  walkResetNonce: 0,
  walkLocked: false,
  walkPalette: false,
  walkInfo: null,
  cursor: null,
  wallDraft: null,
  leftTab: 'levels',
  planOpen: false,
  drawRef: 'centre',
  drawThickness: 0.125,
  drawDivider: false,
  stairType: 'straight',

  project: () => get().hist.project,

  edit: (label, recipe, key) => {
    const next = commit(get().hist, label, recipe, { key });
    if (next !== get().hist) set({ hist: next, save: { ...get().save, status: 'unsaved' } });
  },
  undo: () => {
    const s = get();
    const next = histUndo(s.hist);
    if (next === s.hist) return;
    const sel = s.selection;
    const stillThere = sel ? !!(next.project as any)[kindMap[sel.kind]!]?.[sel.id] : true;
    const group = s.group.filter((g) => !!(next.project as any)[kindMap[g.kind]!]?.[g.id]);
    set({ hist: next, selection: stillThere ? sel : null, group: group.length > 1 ? group : [], save: { ...s.save, status: 'unsaved' } });
  },
  redo: () => {
    const s = get();
    const next = histRedo(s.hist);
    if (next === s.hist) return;
    const sel = s.selection;
    const stillThere = sel ? !!(next.project as any)[kindMap[sel.kind]!]?.[sel.id] : true;
    const group = s.group.filter((g) => !!(next.project as any)[kindMap[g.kind]!]?.[g.id]);
    set({ hist: next, selection: stillThere ? sel : null, group: group.length > 1 ? group : [], save: { ...s.save, status: 'unsaved' } });
  },
  setView: (patch) => {
    const s = get();
    const view = { ...s.hist.project.view, ...patch };
    // picking any 3D camera (or walk) leaves the 2D plan
    const leave2d = patch.mode !== undefined && s.planOpen ? { planOpen: false } : {};
    set({ hist: { ...s.hist, project: { ...s.hist.project, view } }, save: { ...s.save, status: 'unsaved' }, ...leave2d });
  },
  select: (selection) => set({ selection, group: [], ...(selection ? {} : { addMode: false }) }),
  toggleInGroup: (it) => {
    const s = get();
    const base = s.group.length ? s.group : s.selection ? [s.selection] : [];
    const has = base.some((g) => g.kind === it.kind && g.id === it.id);
    const list = has ? base.filter((g) => !(g.kind === it.kind && g.id === it.id)) : [...base, it];
    set({ group: list.length > 1 ? list : [], selection: list.length ? list[list.length - 1] : null });
  },
  selectMany: (list) => set({ group: list.length > 1 ? list : [], selection: list.length ? list[list.length - 1] : null }),
  setHover: (hover) => {
    const h = get().hover;
    if (h?.id === hover?.id && h?.kind === hover?.kind) return;
    set({ hover });
  },
  setTool: (tool) => set({ tool, placing: tool === 'place' ? get().placing : null, wallDraft: null }),
  startPlacing: (catalogId) => set({ tool: 'place', placing: { catalogId, rotationY: 0 }, selection: null, group: [], wallDraft: null }),
  cancel: () => {
    const s = get();
    if (s.dialog) return set({ dialog: null });
    if (s.wallDraft) return set({ wallDraft: null });
    if (s.tool !== 'select' || s.placing) return set({ tool: 'select', placing: null, hint: '' });
    set({ selection: null, group: [] });
  },
  toast: (kind, text) => {
    const id = toastId++;
    set({ toasts: [...get().toasts.slice(-3), { id, kind, text }] });
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 7000 : 3500);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  setDialog: (dialog) => set({ dialog }),

  loadText: (text) => {
    const r = parseProject(text);
    if (!r.ok) {
      set({ importErrors: r.errors, dialog: 'import-error' });
      return false;
    }
    get().loadProject(r.project, 'Imported project');
    return true;
  },
  loadProject: (project, label) => {
    set({
      hist: { project, past: [], future: [] },
      selection: null,
      group: [],
      tool: 'select',
      placing: null,
      wallDraft: null,
      save: { status: 'unsaved', at: null },
      resetViewNonce: get().resetViewNonce + 1,
    });
    if (label) get().toast('success', label);
    void restoreHistory(project);
  },
  resetToStarter: () => {
    const cur = get().hist.project;
    get().loadProject({ ...createStarterProject(), id: cur.id, name: cur.name }, 'Reset to the starter house');
    try {
      localStorage.removeItem(AUTOSAVE_KEY);
    } catch {
      /* ignore */
    }
  },
  markSaved: (at) => set({ save: { status: 'saved', at } }),
  renameProject: (name) => set((st) => ({ hist: { ...st.hist, project: { ...st.hist.project, name: name.trim() || st.hist.project.name } } })),
  setHint: (hint) => set({ hint }),
  // nothing on screen reads the cursor any more; keep it out of the reactive store so pointer moves never re-render the HUD
  setCursor: (cursor) => void (lastCursor = cursor),
  setWallDraft: (wallDraft) => set({ wallDraft }),
  setLeftTab: (leftTab) => set({ leftTab }),
  requestExport: (scale) => set({ exportRequest: { nonce: (get().exportRequest?.nonce ?? 0) + 1, scale } }),
  resetView: () => set({ resetViewNonce: get().resetViewNonce + 1 }),
  resetWalk: () => set({ walkResetNonce: get().walkResetNonce + 1 }),

  moveFurniture: (id, pos, key = 'move') => {
    const f = get().hist.project.furniture[id];
    if (!f || f.locked) return;
    get().edit('Move ' + f.name, (d) => {
      d.furniture[id].position = { x: pos.x, z: pos.z };
    }, key + id);
  },
  rotateFurniture: (id, rotationY, key = 'rotate') => {
    const f = get().hist.project.furniture[id];
    if (!f || f.locked) return;
    get().edit('Rotate ' + f.name, (d) => {
      d.furniture[id].rotationY = rotationY;
    }, key + id);
  },
  resizeFurniture: (id, size, key = 'resize') => {
    const f = get().hist.project.furniture[id];
    if (!f || f.locked) return;
    get().edit('Resize ' + f.name, (d) => {
      const s = d.furniture[id].size;
      if (size.w !== undefined) s.w = Math.max(0.05, size.w);
      if (size.d !== undefined) s.d = Math.max(0.05, size.d);
      if (size.h !== undefined) s.h = Math.max(0.02, size.h);
    }, key + id);
  },
  addFurniture: (catalogId, levelId, pos, rotationY) => {
    const item = CATALOG_BY_ID[catalogId];
    if (!item) return null;
    const p = get().hist.project;
    const id = uid('f', p.furniture);
    get().edit('Add ' + item.name, (d) => {
      d.furniture[id] = {
        id,
        name: item.name,
        catalogId,
        levelId,
        position: { x: pos.x, z: pos.z },
        elevation: item.defaultElevation ?? 0,
        rotationY,
        size: { ...item.size },
        materialOverrides: {},
      };
    });
    set({ selection: { kind: 'furniture', id } });
    return id;
  },
  addWall: (levelId, a, b) => {
    const p = get().hist.project;
    const id = uid('w', p.walls);
    const wall: Wall = {
      id,
      levelId,
      start: { x: a.x, z: a.z },
      end: { x: b.x, z: b.z },
      thickness: 0.125,
      height: null,
      kind: 'interior',
      finishA: 'paint-warm-charcoal',
      finishB: 'paint-warm-charcoal',
      capMaterialId: 'paint-warm-charcoal',
    };
    const errs = validateWall(wall);
    if (errs.length) {
      get().toast('error', errs[0]);
      return null;
    }
    get().edit('Add wall', (d) => {
      d.walls[id] = wall;
      syncRooms(d, levelId);
    });
    return id;
  },
  addOpening: (op) => {
    const p = get().hist.project;
    const wall = p.walls[op.wallId];
    if (!wall) return ['The host wall no longer exists.'];
    const errs = validateOpening(op, wall, p.levels[wall.levelId], p.levels, Object.values(p.openings), (m) => formatLength(m, p.view.units));
    if (errs.length) return errs;
    get().edit('Add ' + op.kind, (d) => {
      d.openings[op.id] = op;
    });
    set({ selection: { kind: 'opening', id: op.id } });
    return [];
  },
  updateOpening: (id, patch, key) => {
    const p = get().hist.project;
    const op = p.openings[id];
    if (!op) return ['Opening not found.'];
    const next = { ...op, ...patch } as Opening;
    const wall = p.walls[next.wallId];
    const errs = validateOpening(next, wall, p.levels[wall.levelId], p.levels, Object.values(p.openings), (m) => formatLength(m, p.view.units));
    if (errs.length) return errs;
    get().edit('Edit ' + op.kind, (d) => {
      Object.assign(d.openings[id], patch);
    }, key ? key + id : undefined);
    return [];
  },
  updateWall: (id, patch, key) => {
    const p = get().hist.project;
    const w = p.walls[id];
    if (!w) return ['Wall not found.'];
    const next = { ...w, ...patch };
    // a finish or height edit never fails on length: splitting can leave very short pieces, and they still need finishes
    const movesEnds = 'start' in patch || 'end' in patch;
    const errs = validateWall(next).filter((e) => movesEnds || !/length/i.test(e));
    // moving/shortening a wall must not strand its openings
    const ops = Object.values(p.openings).filter((o) => o.wallId === id);
    const L = wallLength(next);
    for (const o of ops) if (o.offset + o.width > L + 1e-6) errs.push(`The wall would be shorter than its ${o.kind} (${o.name ?? o.id}). Move or delete the ${o.kind} first.`);
    if (errs.length) return errs;
    const geo = 'start' in patch || 'end' in patch || 'thickness' in patch || 'kind' in patch || 'levelId' in patch;
    get().edit('Edit wall', (d) => {
      Object.assign(d.walls[id], patch);
      if (geo) {
        syncRooms(d, w.levelId);
        if (next.levelId !== w.levelId) syncRooms(d, next.levelId);
      }
    }, key ? key + id : undefined);
    return [];
  },
  setPlanOpen: (planOpen) => set({ planOpen, wallDraft: null, hover: null, ...(!planOpen && PLAN_TOOLS.includes(get().tool) ? { tool: 'select' as Tool } : {}) }),
  addStair: (levelId, origin, dir, side) => {
    const s = get();
    const p = s.hist.project;
    const i = p.levelOrder.indexOf(levelId);
    if (i < 0 || i + 1 >= p.levelOrder.length) {
      s.toast('error', 'A stair needs a level above this one. Add a level first.');
      return null;
    }
    const lo = p.levels[levelId];
    const hi = p.levels[p.levelOrder[i + 1]];
    const rise = hi.elevation - lo.elevation;
    const total = Math.max(4, Math.ceil(rise / 0.1905));
    const n = Math.ceil(total / 2);
    const id = nextId('st', p.stairs);
    s.edit('Add stair', (d) => {
      d.stairs[id] = {
        id,
        name: s.stairType === 'straight' ? 'Straight stair' : s.stairType === 'L' ? 'L stair' : 'U stair',
        type: s.stairType,
        levelIds: [levelId, hi.id],
        origin: { ...origin },
        dir: { ...dir },
        side: { ...side },
        laneWidth: 0.914,
        gap: 0.15,
        treadDepth: 0.2794,
        landingDepth: 0.914,
        risersPerFlight: n,
        materialId: 'oak-smoked',
        autoHole: true,
      };
    });
    set({ selection: { kind: 'stair', id }, group: [] });
    return id;
  },
  addSlab: (levelId, outline) => {
    const s = get();
    const p = s.hist.project;
    if (outline.length < 3 || !p.levels[levelId] || Math.abs(signedArea(outline)) < 0.05) return null;
    const id = nextId('slab', p.slabs);
    s.edit('Add floor slab', (d) => {
      d.slabs[id] = { id, name: 'Floor slab', levelId, kind: 'floor', outline: outline.map((q) => ({ x: q.x, z: q.z })), holes: [], thickness: null, topOffset: 0, topMaterialId: 'concrete-floor', sideMaterialId: 'slab-edge' };
    });
    set({ selection: { kind: 'slab', id }, group: [] });
    return id;
  },
  addRoof: (levelId, footprint) => {
    const s = get();
    const p = s.hist.project;
    if (footprint.length < 3 || !p.levels[levelId]) return null;
    if (!isConvex(footprint)) {
      s.toast('error', 'Draw each roof as a convex shape. For an L-shaped house, draw two roofs that overlap; they meet in a valley.');
      return null;
    }
    const n = footprint.length;
    const lens = footprint.map((q, i) => Math.hypot(footprint[(i + 1) % n].x - q.x, footprint[(i + 1) % n].z - q.z));
    // a rectangle gets a gable roof along its long sides; anything else a hip
    const rect = n === 4 && footprint.every((q, i) => {
      const a = footprint[(i + n - 1) % n];
      const b = footprint[(i + 1) % n];
      return Math.abs((q.x - a.x) * (b.x - q.x) + (q.z - a.z) * (b.z - q.z)) < 1e-3 * lens[i] * lens[(i + n - 1) % n] + 1e-9;
    });
    const longSides = rect && lens[0] >= lens[1] ? [0, 2] : [1, 3];
    const pitch = 8 / 12;
    const edgeSpecs = footprint.map((_, i) => (rect && !longSides.includes(i) ? { type: 'gable' as const, pitch, overhang: 0.45 } : { type: 'eave' as const, pitch, overhang: 0.5 }));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const q of footprint) {
      minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
      minZ = Math.min(minZ, q.z); maxZ = Math.max(maxZ, q.z);
    }
    const id = nextId('roof', p.roofs);
    s.edit('Add roof', (d) => {
      d.roofs[id] = {
        id,
        name: rect ? 'Gable roof' : 'Hip roof',
        levelId,
        baseOffset: 0,
        kind: 'gable',
        center: { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 },
        size: { x: Math.max(0.1, maxX - minX), z: Math.max(0.1, maxZ - minZ) },
        ridgeAxis: maxX - minX >= maxZ - minZ ? 'x' : 'z',
        pitch,
        eaveOverhang: 0.5,
        rakeOverhang: 0.45,
        thickness: 0.16,
        shedHigh: 1,
        materialId: 'roof-shingle',
        gableMaterialId: 'siding-black',
        gableEnds: true,
        footprint: footprint.map((q) => ({ x: q.x, z: q.z })),
        edgeSpecs,
      };
    });
    set({ selection: { kind: 'roof', id }, group: [] });
    return id;
  },
  addDimension: (levelId, a, b, offset) => {
    if (Math.hypot(b.x - a.x, b.z - a.z) < 0.01) return null;
    const p = get().hist.project;
    const id = nextId('dim', p.dimensions ?? {});
    get().edit('Add dimension', (d) => {
      d.dimensions ??= {};
      d.dimensions[id] = { id, levelId, a: { ...a }, b: { ...b }, offset };
    });
    set({ selection: { kind: 'dimension', id }, group: [] });
    return id;
  },
  setUnderlay: (levelId, patch, key, label) => {
    get().edit(label ?? (patch ? 'Edit underlay' : 'Remove underlay'), (d) => {
      if (!patch) {
        if (d.underlays) delete d.underlays[levelId];
        return;
      }
      d.underlays ??= {};
      const cur = d.underlays[levelId];
      if (cur) Object.assign(cur, patch);
      else if (patch.src && patch.pxW && patch.pxH && patch.scale && patch.center)
        d.underlays[levelId] = { levelId, src: patch.src, pxW: patch.pxW, pxH: patch.pxH, scale: patch.scale, center: patch.center, rotation: patch.rotation ?? 0, opacity: patch.opacity ?? 0.5, locked: patch.locked ?? false };
    }, key ? key + levelId : undefined);
  },
  planAddWalls: (levelId, pts, closed) => {
    const s = get();
    const p = s.hist.project;
    if (pts.length < 2 || !p.levels[levelId]) return [];
    const divider = s.drawDivider;
    const t = divider ? DIVIDER_THICKNESS : s.drawThickness;
    // inside is the side the chain turns toward (left when it turns counter-clockwise in plan angle terms)
    const turnsLeft = signedArea(pts) >= 0;
    const side: 1 | -1 | 0 = divider || s.drawRef === 'centre' ? 0 : (s.drawRef === 'inside') === turnsLeft ? 1 : -1;
    const c = offsetPolyline(pts, t, side, closed);
    const n = closed ? c.length : c.length - 1;
    const ids: Id[] = [];
    const errs: string[] = [];
    const what = divider ? 'divider' : 'wall';
    s.edit(n > 1 ? `Draw ${n} ${what}s` : `Draw ${what}`, (d) => {
      for (let i = 0; i < n; i++) {
        const a = c[i];
        const b = c[(i + 1) % c.length];
        if (Math.hypot(b.x - a.x, b.z - a.z) < 0.05) continue;
        const id = nextId('w', d.walls);
        const wall: Wall = {
          id,
          levelId,
          start: { x: a.x, z: a.z },
          end: { x: b.x, z: b.z },
          thickness: t,
          height: null,
          kind: divider ? 'divider' : 'interior',
          finishA: 'paint-warm-charcoal',
          finishB: 'paint-warm-charcoal',
          capMaterialId: 'paint-warm-charcoal',
        };
        const e = validateWall(wall);
        if (e.length) {
          errs.push(e[0]);
          continue;
        }
        d.walls[id] = wall;
        ids.push(id);
      }
      const split = splitChanged(d, levelId, new Set(ids));
      for (const [old, pieces] of Object.entries(split)) {
        const k = ids.indexOf(old);
        if (k >= 0) ids.splice(k, 1, ...pieces);
      }
      syncRooms(d, levelId);
    });
    if (errs.length) s.toast('error', errs[0]);
    if (ids.length) set({ selection: { kind: 'wall', id: ids[ids.length - 1] }, group: [] });
    return ids;
  },
  planMoveCorner: (levelId, from, to, key) => get().planMoveCorners(levelId, [{ from, to }], key),
  planMoveCorners: (levelId, moves, key, label) => {
    const s = get();
    const p = s.hist.project;
    const walls = Object.values(p.walls).filter((w) => w.levelId === levelId);
    // apply every corner move to the same starting walls
    const moved: Record<Id, { a: Vec2; b: Vec2 }> = {};
    for (const m of moves) {
      const segs = walls.map((w) => ({ id: w.id, a: moved[w.id]?.a ?? w.start, b: moved[w.id]?.b ?? w.end, t: w.thickness }));
      const ends = walls.map((w) => ({ id: w.id, a: w.start, b: w.end, t: w.thickness }));
      const r = moveCorner(ends, m.from, m.to);
      for (const [id, e] of Object.entries(r)) {
        const cur = segs.find((x) => x.id === id)!;
        const w = p.walls[id];
        moved[id] = {
          a: Math.hypot(e.a.x - w.start.x, e.a.z - w.start.z) > 1e-9 ? e.a : cur.a,
          b: Math.hypot(e.b.x - w.end.x, e.b.z - w.end.z) > 1e-9 ? e.b : cur.b,
        };
      }
    }
    const errs: string[] = [];
    for (const [id, m] of Object.entries(moved)) {
      const w = p.walls[id];
      if (w.locked) errs.push('A locked wall meets this corner. Unlock it first.');
      const L = Math.hypot(m.b.x - m.a.x, m.b.z - m.a.z);
      if (L < 0.05) errs.push('That would collapse a wall.');
      // an opening keeps its distance from the end that did not move
      const startMoved = Math.hypot(m.a.x - w.start.x, m.a.z - w.start.z) > 1e-9;
      const endMoved = Math.hypot(m.b.x - w.end.x, m.b.z - w.end.z) > 1e-9;
      for (const o of Object.values(p.openings)) {
        if (o.wallId !== id) continue;
        const off = startMoved && !endMoved ? o.offset + (L - wallLength(w)) : o.offset;
        if (off < -1e-6 || off + o.width > L + 1e-6) errs.push(`The ${o.kind} on that wall would no longer fit.`);
      }
    }
    if (errs.length) return errs;
    s.edit(label ?? 'Move corner', (d) => {
      for (const [id, m] of Object.entries(moved)) {
        const w = d.walls[id];
        const oldL = wallLength(w);
        const startMoved = Math.hypot(m.a.x - w.start.x, m.a.z - w.start.z) > 1e-9;
        const endMoved = Math.hypot(m.b.x - w.end.x, m.b.z - w.end.z) > 1e-9;
        w.start = m.a;
        w.end = m.b;
        if (startMoved && !endMoved) {
          const dL = wallLength(w) - oldL;
          for (const o of Object.values(d.openings)) if (o.wallId === id) o.offset += dL;
        }
      }
      syncRooms(d, levelId);
    }, key);
    return [];
  },

  duplicateSelected: () => {
    const s = get();
    const sel = s.selection;
    if (!sel) return;
    const p = s.hist.project;
    if (sel.kind === 'furniture') {
      const f = p.furniture[sel.id];
      if (!f) return;
      const id = uid('f', p.furniture);
      s.edit('Duplicate ' + f.name, (d) => {
        d.furniture[id] = JSON.parse(JSON.stringify({ ...f, id, locked: false, position: { x: f.position.x - 0.3, z: f.position.z + 0.3 } }));
      });
      set({ selection: { kind: 'furniture', id } });
    } else if (sel.kind === 'wall') {
      const w = p.walls[sel.id];
      if (!w) return;
      const id = uid('w', p.walls);
      s.edit('Duplicate wall', (d) => {
        d.walls[id] = JSON.parse(JSON.stringify({ ...w, id, locked: false, start: { x: w.start.x - 0.5, z: w.start.z + 0.5 }, end: { x: w.end.x - 0.5, z: w.end.z + 0.5 } }));
      });
      set({ selection: { kind: 'wall', id } });
    } else {
      s.toast('info', 'Only furniture and walls can be duplicated.');
    }
  },
  deleteSelected: () => {
    const s = get();
    if (s.group.length > 1) {
      const p = s.hist.project;
      const list = s.group.filter((g) => {
        const coll = kindMap[g.kind];
        const ent = coll && (p as any)[coll][g.id];
        return ent && !ent.locked && !['level', 'room', 'roof', 'stair', 'slab'].includes(g.kind);
      });
      const skipped = s.group.length - list.length;
      if (!list.length) return s.toast('info', 'Nothing in the selection can be deleted.');
      const lv = new Set(list.filter((g) => g.kind === 'wall').map((g) => p.walls[g.id].levelId));
      s.edit(`Delete ${list.length} items`, (d) => {
        for (const g of list) {
          delete (d as any)[kindMap[g.kind]!][g.id];
          if (g.kind === 'wall') for (const o of Object.values(d.openings)) if (o.wallId === g.id) delete d.openings[o.id];
        }
        for (const l of lv) syncRooms(d, l);
      });
      set({ selection: null, group: [] });
      if (skipped) s.toast('info', `${skipped} locked or fixed item${skipped > 1 ? 's were' : ' was'} kept.`);
      return;
    }
    const sel = s.selection;
    if (!sel) return;
    const p = s.hist.project;
    const coll = kindMap[sel.kind];
    if (!coll || sel.kind === 'level') {
      s.toast('info', 'Levels cannot be deleted from here.');
      return;
    }
    const ent = (p as any)[coll][sel.id];
    if (!ent) return;
    if (ent.locked) {
      s.toast('error', 'That item is locked. Unlock it first.');
      return;
    }
    s.edit('Delete ' + (ent.name ?? sel.kind), (d) => {
      delete (d as any)[coll][sel.id];
      if (sel.kind === 'wall') {
        for (const o of Object.values(d.openings)) if (o.wallId === sel.id) delete d.openings[o.id];
        syncRooms(d, ent.levelId);
      }
    });
    set({ selection: null, group: [] });
  },
  toggleLock: () => {
    const s = get();
    const sel = s.selection;
    if (!sel) return;
    const coll = kindMap[sel.kind];
    if (!coll || !['wall', 'opening', 'furniture'].includes(sel.kind)) return s.toast('info', 'Only walls, openings and furniture can be locked.');
    s.edit('Toggle lock', (d) => {
      const e = (d as any)[coll][sel.id];
      e.locked = !e.locked;
    });
  },
  toggleHidden: () => {
    const s = get();
    const sel = s.selection;
    if (!sel) return;
    const coll = kindMap[sel.kind];
    if (!coll || sel.kind === 'level') return;
    s.edit('Toggle visibility', (d) => {
      const e = (d as any)[coll][sel.id];
      e.hidden = !e.hidden;
    });
  },
}));

export { DEFAULT_VIEW, serializeProject };

let pristine: Project | null = null;
/** The next project object put into the store was just loaded, not edited: do not count it as a change. */
export function markPristine(p: Project) {
  pristine = p;
}
/** Write the open house to the library right now (used before switching houses or going Home). */
export async function saveNow(withThumb = false): Promise<void> {
  const p = useStore.getState().hist.project;
  const thumb = withThumb ? thumbBus.grab?.() : undefined;
  try {
    localStorage.setItem(AUTOSAVE_KEY, serializeProject(p, true));
  } catch {
    /* quota: the library copy below is the one that counts */
  }
  await putProject(p, thumb ? { thumb } : {});
  const h = useStore.getState().hist;
  if (h.project === p) {
    // undo history survives a reload; it is only put back onto this exact project
    try {
      await putHistory({ id: p.id, fp: projectFingerprint(p), past: h.past, future: h.future });
    } catch {
      /* history is a convenience: never fail the save over it */
    }
  }
  useStore.getState().markSaved(Date.now());
}

/** Put back the saved undo history for `project`, if nothing was edited since it loaded and it matches. */
export async function restoreHistory(project: Project): Promise<boolean> {
  try {
    const saved = await readHistory(project.id);
    if (!saved) return false;
    const s = useStore.getState();
    if (s.hist.project !== project || s.hist.past.length || s.hist.future.length) return false;
    if (saved.fp !== projectFingerprint(project)) return false;
    const past = reviveEntries(saved.past);
    const future = reviveEntries(saved.future);
    if (!past.length && !future.length) return false;
    useStore.setState({ hist: { project, past, future } });
    return true;
  } catch {
    return false;
  }
}

/** Autosave: debounced write of the open house to the library (and a quick local copy for the next launch). */
export function startAutosave(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = useStore.getState().hist.project;
  void restoreHistory(last);
  const write = async () => {
    try {
      await saveNow();
    } catch (e) {
      useStore.setState({ save: { status: 'error', at: null, message: e instanceof Error ? e.message : 'Storage unavailable' } });
    }
  };
  const unsub = useStore.subscribe((s) => {
    if (s.hist.project === last) return;
    last = s.hist.project;
    if (pristine === last) {
      pristine = null;
      clearTimeout(timer);
      return;
    }
    useStore.setState({ save: { ...s.save, status: 'saving' } });
    clearTimeout(timer);
    timer = setTimeout(write, 600);
  });
  // phones kill background tabs without warning: save as the page is hidden
  const hide = () => {
    if (document.visibilityState === 'hidden') void write();
  };
  document.addEventListener('visibilitychange', hide);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', hide);
    unsub();
  };
}
