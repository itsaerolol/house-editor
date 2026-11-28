import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../store/store';
import type { DimensionLine, Door, Id, Opening, Project, Underlay, Vec2, Wall } from '../model/types';
import { buildGraph, splitAtCrossings, wallOutlines, type SplitPiece, type WallFaces } from '../geometry/wallGraph';
import { detectRooms, labelPoint, orientedDims, type DetectedRoom } from '../geometry/rooms';
import { pointAtLength, snapPoint, type SnapResult, type SnapSegment } from '../geometry/snap';
import { dist, dot, left as leftOf, norm, projectToSegment, sub } from '../geometry/vec';
import { formatArea, formatLength, parseLength } from '../model/units';
import { openingOutside, swingDirection } from '../model/openingSide';
import { newOpening } from '../model/openingDefaults';
import { validateOpening } from '../model/validate';
import { sortedLevels } from '../model/arch';
import { pointInPolygon, polygonArea } from '../model/geometry2d';
import { clearances, exteriorChains, faceLengths, wallStops, type DimChain } from './dims';
import { nextId, roomWalls, segOf } from './planOps';
import { stairBoxes, stairToWorld } from '../model/stairs';
import { footprint, snapToWall, swingClashes, swingSectors } from './furnish';
import { CATALOG_BY_ID } from '../model/catalog';
import { isRoofV2, solidOf } from '../render/roofBuilder';
import { faceRegion, type RoofSolid } from '../geometry/roofs';
import { PlanBar } from './PlanBar';
import { planView, usePlanUi } from './planUi';

/**
 * Floorplanner-style 2D plan. Same project model as 3D and walk: every edit goes through the store.
 * Screen mapping matches the Top camera: screen right = -x, screen up = +z (front of the house at the bottom).
 */

type View = { cx: number; cz: number; k: number };
const KMIN = 3;
const KMAX = 800;
const TAP_SLOP = 7;

interface LevelGeo {
  pieces: SplitPiece[];
  outlines: Record<string, Vec2[]>;
  faces: Record<string, WallFaces>;
  piecesOf: Map<Id, Id[]>;
  detected: DetectedRoom[];
  /** room dividers: no outline, drawn as a dashed line */
  dividers: Wall[];
}

function levelGeometry(p: Pick<Project, 'walls'>, levelId: Id): LevelGeo {
  const all = Object.values(p.walls).filter((w) => w.levelId === levelId && !w.hidden);
  const walls = all.filter((w) => w.kind !== 'divider');
  const dividers = all.filter((w) => w.kind === 'divider');
  const pieces = splitAtCrossings(walls.map(segOf));
  const segs = pieces.map((x) => ({ id: x.id, a: x.a, b: x.b, t: x.t }));
  const faces: Record<string, WallFaces> = {};
  const outlines = wallOutlines(segs, buildGraph(segs), faces);
  const piecesOf = new Map<Id, Id[]>();
  for (const x of pieces) {
    const arr = piecesOf.get(x.parentId) ?? [];
    arr.push(x.id);
    piecesOf.set(x.parentId, arr);
  }
  const detected = detectRooms(roomWalls(p, levelId).map(segOf));
  return { pieces, outlines, faces, piecesOf, detected, dividers };
}

type Hit = { k: string; id: string; el: Element };
function hitOf(t: EventTarget | null): Hit | null {
  const el = (t as Element | null)?.closest?.('[data-k]');
  if (!el) return null;
  return { k: el.getAttribute('data-k')!, id: el.getAttribute('data-id') ?? '', el };
}

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; view0: View; moved: boolean; hit: Hit | null; touch: boolean; alt: boolean }
  | { kind: 'pinch'; d0: number; view0: View; mid: Vec2 }
  | { kind: 'corner'; last: Vec2; key: string; levelId: Id; exclude: Set<Id>; touch: boolean }
  | { kind: 'opening'; id: Id; key: string; grab: number }
  | { kind: 'furniture'; id: Id; key: string; grab: Vec2; sx: number; sy: number; moved: boolean }
  | { kind: 'wall'; id: Id; key: string; grab: Vec2; a0: Vec2; b0: Vec2; a: Vec2; b: Vec2; n: Vec2; levelId: Id }
  | { kind: 'underlay'; key: string; grab: Vec2; c0: Vec2 };

let gestureSeq = 0;

export function PlanEditor() {
  const p = useStore((s) => s.hist.project);
  const tool = useStore((s) => s.tool);
  const selection = useStore((s) => s.selection);
  const resetNonce = useStore((s) => s.resetViewNonce);
  const doorStyle = useStore((s) => s.doorStyle);
  const windowStyle = useStore((s) => s.windowStyle);
  const units = p.view.units;
  const levelId = p.view.activeLevelId;
  const levels = sortedLevels(p);
  const li = levels.findIndex((l) => l.id === levelId);
  const below = li > 0 ? levels[li - 1] : null;

  const svgRef = useRef<SVGSVGElement>(null);
  const lenRef = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setViewState] = useState<View | null>(null);
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;
  const setView = (v: View) => {
    viewRef.current = v;
    setViewState(v);
  };

  const geo = useMemo(() => levelGeometry(p, levelId), [p.walls, levelId]); // eslint-disable-line react-hooks/exhaustive-deps
  const ghost = useMemo(() => (below && p.view.ghostLower !== false ? levelGeometry(p, below.id) : null), [p.walls, below?.id, p.view.ghostLower]); // eslint-disable-line react-hooks/exhaustive-deps

  // drawing state
  const [pts, setPts] = useState<Vec2[]>([]);
  const ptsRef = useRef(pts);
  ptsRef.current = pts;
  const [snap, setSnap] = useState<SnapResult | null>(null);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const [lenText, setLenText] = useState('');
  const [hoverWall, setHoverWall] = useState<Id | null>(null);
  const [preview, setPreview] = useState<{ op: Opening; errors: string[] } | null>(null);
  const [dragging, setDragging] = useState<Id | null>(null);
  const [dimDraft, setDimDraft] = useState<{ a?: Vec2; b?: Vec2 }>({});
  const [stairFrom, setStairFrom] = useState<Vec2 | null>(null);
  const placing = useStore((s) => s.placing);
  const [placeAt, setPlaceAt] = useState<{ position: Vec2; rotationY: number } | null>(null);
  const [hoverW, setHoverW] = useState<Vec2 | null>(null);
  const calib = usePlanUi((u) => u.calib);
  const underlayMove = usePlanUi((u) => u.underlayMove);
  const underlay = p.underlays?.[levelId];
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef(0);

  /* ---------------- size and framing ---------------- */
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(1, r.width), h: Math.max(1, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = () => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const add = (q: Vec2) => {
      minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
      minZ = Math.min(minZ, q.z); maxZ = Math.max(maxZ, q.z);
    };
    for (const poly of Object.values(geo.outlines)) poly.forEach(add);
    if (!Number.isFinite(minX)) for (const r of Object.values(p.rooms)) if (r.levelId === levelId) r.outline.forEach(add);
    // an empty level frames the level below it (what you will trace over), then the whole house
    if (!Number.isFinite(minX) && ghost) for (const poly of Object.values(ghost.outlines)) poly.forEach(add);
    if (!Number.isFinite(minX)) for (const w of Object.values(p.walls)) [w.start, w.end].forEach(add);
    if (!Number.isFinite(minX)) {
      minX = -6; maxX = 6; minZ = -5; maxZ = 5;
    }
    const pad = 70;
    const k = Math.max(KMIN, Math.min(KMAX, Math.min((size.w - pad * 2) / Math.max(1, maxX - minX), (size.h - pad * 2 - 120) / Math.max(1, maxZ - minZ))));
    setView({ cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, k });
  };
  useEffect(() => {
    if (size.w > 1) fit();
  }, [levelId, resetNonce, size.w > 1]); // eslint-disable-line react-hooks/exhaustive-deps

  // leaving the wall tool or the level drops the draft
  useEffect(() => {
    setPts([]);
    setSnap(null);
    setLenText('');
    setPreview(null);
    setDimDraft({});
    setStairFrom(null);
    if (tool !== 'calibrate') usePlanUi.setState({ calib: {} });
  }, [tool, levelId]);

  const v = view ?? { cx: 0, cz: 0, k: 40 };
  planView.center = { x: v.cx, z: v.cz };
  const W = size.w;
  const H = size.h;
  const toS = (q: Vec2) => ({ x: W / 2 - (q.x - v.cx) * v.k, y: H / 2 - (q.z - v.cz) * v.k });
  const toW = (sx: number, sy: number, vv: View = viewRef.current ?? v): Vec2 => ({ x: vv.cx - (sx - W / 2) / vv.k, z: vv.cz - (sy - H / 2) / vv.k });
  const path = (poly: Vec2[], close = true) =>
    poly.length ? 'M' + poly.map((q) => { const s = toS(q); return `${s.x.toFixed(1)} ${s.y.toFixed(1)}`; }).join('L') + (close ? 'Z' : '') : '';
  const fmt = (m: number) => formatLength(m, units, 16);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /* ---------------- snapping ---------------- */
  const allSegs = useMemo<SnapSegment[]>(() => [...geo.pieces.map((x) => ({ id: x.parentId, a: x.a, b: x.b })), ...geo.dividers.map((w) => ({ id: w.id, a: w.start, b: w.end }))], [geo]);
  const gridStep = p.view.snapEnabled ? p.view.gridSpacing : 0;
  const snapAt = (raw: Vec2, touch: boolean, alt: boolean, anchor: Vec2 | null, segs = allSegs) =>
    snapPoint(raw, { anchor, segments: segs, grid: gridStep, angleStep: 15, radius: (touch ? 22 : 11) / (viewRef.current ?? v).k, enabled: !alt && p.view.snapEnabled !== false });

  /* ---------------- drawing ---------------- */
  const commitChain = (list: Vec2[], closed: boolean) => {
    const st = useStore.getState();
    if (tool === 'roof' || tool === 'slab') {
      // roofs and slabs only make sense as closed outlines
      if (closed && list.length >= 3) {
        if (tool === 'roof' ? st.addRoof(levelId, list) : st.addSlab(levelId, list)) st.setTool('select');
        else return;
      }
      setPts([]);
      setLenText('');
      return;
    }
    if (list.length >= 2 && (!closed || list.length >= 3)) st.planAddWalls(levelId, list, closed);
    setPts([]);
    setLenText('');
  };
  const placePoint = (q: Vec2) => {
    const list = ptsRef.current;
    if (list.length >= 3 && dist(q, list[0]) < 1e-3) return commitChain(list, true);
    if (list.length >= 1 && dist(q, list[list.length - 1]) < 1e-3) return commitChain(list, false);
    setPts([...list, q]);
    setLenText('');
  };
  const placeTyped = () => {
    const list = ptsRef.current;
    const L = parseLength(lenText, units);
    if (!list.length || L === null || L <= 0) return false;
    const last = list[list.length - 1];
    const toward = snapRef.current?.p ?? { x: last.x - 1, z: last.z };
    placePoint(pointAtLength(last, toward, L));
    return true;
  };

  /* ---------------- keyboard ---------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tl = useStore.getState().tool;
      if (tl !== 'wall' && tl !== 'roof' && tl !== 'slab') return;
      const list = ptsRef.current;
      const inLen = e.target === lenRef.current;
      const inOther = !inLen && (e.target as HTMLElement)?.closest?.('input,select,textarea');
      if (inOther) return;
      if (!list.length) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        commitChain(list, false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (!placeTyped()) commitChain(list, false);
      } else if (e.key === 'Backspace' && !inLen) {
        e.preventDefault();
        e.stopPropagation();
        setPts(list.slice(0, -1));
      } else if (!inLen && /^[0-9.'"\-/ ]$/.test(e.key) && !e.ctrlKey && !e.metaKey) {
        // typing a length: route it to the length field instead of the view shortcuts
        e.stopPropagation();
        lenRef.current?.focus();
      } else if (inLen) e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }); // re-bind each render so handlers see current state

  /* ---------------- wheel zoom ---------------- */
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const vv = viewRef.current;
      if (!vv) return;
      const r = el.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const w = toW(sx, sy, vv);
      const k = Math.max(KMIN, Math.min(KMAX, vv.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
      setView({ k, cx: w.x + (sx - r.width / 2) / k, cz: w.z + (sy - r.height / 2) / k });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- door / window preview ---------------- */
  const openingAt = (wallId: Id, q: Vec2): { op: Opening; errors: string[] } | null => {
    const w = p.walls[wallId];
    const lv = w && p.levels[w.levelId];
    if (!w || !lv || w.kind === 'rail' || w.kind === 'divider' || (tool !== 'door' && tool !== 'window')) return null;
    const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
    const s = projectToSegment(q, w.start, w.end).t * L;
    const op = newOpening(tool, w.id, tool === 'door' ? doorStyle : windowStyle, '__preview');
    let off = s - op.width / 2;
    if (p.view.snapEnabled) off = Math.round(off / 0.0762) * 0.0762;
    op.offset = Math.max(0, Math.min(off, L - op.width));
    return { op, errors: validateOpening(op, w, lv, p.levels, Object.values(p.openings), (m) => formatLength(m, units)) };
  };

  /* ---------------- pointer handling ---------------- */
  const onDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    svgRef.current?.setPointerCapture(e.pointerId);
    const s = local(e);
    pointers.current.set(e.pointerId, s);
    const vv = viewRef.current ?? v;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      gesture.current = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), view0: vv, mid: toW(mid.x, mid.y, vv) };
      return;
    }
    if (pointers.current.size > 2) return;
    const hit = hitOf(e.target);
    const st = useStore.getState();
    const touch = e.pointerType === 'touch';
    const wpt = toW(s.x, s.y, vv);
    if (tool === 'select' && underlayMove && underlay && !underlay.locked) {
      gesture.current = { kind: 'underlay', key: `g:ul${++gestureSeq}`, grab: wpt, c0: { ...underlay.center } };
      return;
    }
    if (tool === 'select' && hit?.k === 'wall' && st.selection?.kind === 'wall' && st.selection.id === hit.id) {
      const w = p.walls[hit.id];
      if (w && !w.locked) {
        const n = leftOf(norm(sub(w.end, w.start)));
        gesture.current = { kind: 'wall', id: w.id, key: `g:wall${++gestureSeq}`, grab: wpt, a0: { ...w.start }, b0: { ...w.end }, a: { ...w.start }, b: { ...w.end }, n, levelId };
        return;
      }
    }
    if (tool === 'select' && hit) {
      if (hit.k === 'corner') {
        const at = { x: +hit.el.getAttribute('data-x')!, z: +hit.el.getAttribute('data-z')! };
        const exclude = new Set(Object.values(p.walls).filter((w) => w.levelId === levelId && (dist(w.start, at) < 1e-3 || dist(w.end, at) < 1e-3)).map((w) => w.id));
        gesture.current = { kind: 'corner', last: at, key: `g:corner${++gestureSeq}`, levelId, exclude, touch };
        return;
      }
      if (hit.k === 'opening') {
        const op = p.openings[hit.id];
        const w = op && p.walls[op.wallId];
        if (op && w && !op.locked) {
          st.select({ kind: 'opening', id: op.id });
          const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
          const s0 = projectToSegment(wpt, w.start, w.end).t * L;
          gesture.current = { kind: 'opening', id: op.id, key: `g:op${++gestureSeq}`, grab: s0 - op.offset };
          setDragging(op.id);
          return;
        }
      }
      if (hit.k === 'furniture') {
        const f = p.furniture[hit.id];
        if (f && !f.locked) {
          st.select({ kind: 'furniture', id: f.id });
          gesture.current = { kind: 'furniture', id: f.id, key: `g:f${++gestureSeq}`, grab: { x: wpt.x - f.position.x, z: wpt.z - f.position.z }, sx: s.x, sy: s.y, moved: false };
          return;
        }
      }
    }
    gesture.current = { kind: 'pan', sx: s.x, sy: s.y, view0: vv, moved: false, hit, touch, alt: e.altKey };
  };

  const onMove = (e: React.PointerEvent) => {
    const s = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, s);
    const g = gesture.current;
    const st = useStore.getState();
    const touch = e.pointerType === 'touch';
    if (g?.kind === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const k = Math.max(KMIN, Math.min(KMAX, (g.view0.k * d) / Math.max(1, g.d0)));
      setView({ k, cx: g.mid.x + (mid.x - W / 2) / k, cz: g.mid.z + (mid.y - H / 2) / k });
      return;
    }
    const vv = viewRef.current ?? v;
    const wpt = toW(s.x, s.y, vv);
    if (g?.kind === 'pan') {
      if (!g.moved && Math.hypot(s.x - g.sx, s.y - g.sy) > TAP_SLOP) g.moved = true;
      if (g.moved) setView({ ...g.view0, cx: g.view0.cx + (s.x - g.sx) / g.view0.k, cz: g.view0.cz + (s.y - g.sy) / g.view0.k });
      return;
    }
    if (g?.kind === 'corner') {
      const segs = allSegs.filter((x) => !g.exclude.has(x.id));
      const r = snapAt(wpt, g.touch, e.altKey, null, segs);
      setSnap(r);
      if (dist(r.p, g.last) > 1e-6) {
        const errs = st.planMoveCorner(g.levelId, g.last, r.p, g.key);
        if (!errs.length) g.last = r.p;
        else st.setHint(errs[0]);
      }
      return;
    }
    if (g?.kind === 'opening') {
      const op = p.openings[g.id];
      const w = op && p.walls[op.wallId];
      if (!op || !w) return;
      const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
      let off = projectToSegment(wpt, w.start, w.end).t * L - g.grab;
      if (p.view.snapEnabled && !e.altKey) off = Math.round(off / 0.0254) * 0.0254;
      off = Math.max(0, Math.min(off, L - op.width));
      st.updateOpening(op.id, { offset: off }, g.key);
      return;
    }
    if (g?.kind === 'wall') {
      let d = dot(sub(wpt, g.grab), g.n);
      if (p.view.snapEnabled && !e.altKey) d = Math.round(d / 0.0254) * 0.0254;
      const a = { x: g.a0.x + g.n.x * d, z: g.a0.z + g.n.z * d };
      const b = { x: g.b0.x + g.n.x * d, z: g.b0.z + g.n.z * d };
      if (dist(a, g.a) > 1e-6) {
        const errs = st.planMoveCorners(g.levelId, [{ from: g.a, to: a }, { from: g.b, to: b }], g.key, 'Move wall');
        if (!errs.length) {
          g.a = a;
          g.b = b;
        } else st.setHint(errs[0]);
      }
      return;
    }
    if (g?.kind === 'underlay') {
      st.setUnderlay(levelId, { center: { x: g.c0.x + wpt.x - g.grab.x, z: g.c0.z + wpt.z - g.grab.z } }, g.key, 'Move underlay');
      return;
    }
    if (g?.kind === 'furniture') {
      if (!g.moved && Math.hypot(s.x - g.sx, s.y - g.sy) > TAP_SLOP) g.moved = true;
      if (g.moved) {
        const f = p.furniture[g.id];
        const target = { x: wpt.x - g.grab.x, z: wpt.z - g.grab.z };
        const near = f && !e.altKey ? snapToWall(target, { w: f.size.w, d: f.size.d }, levelWalls) : null;
        st.moveFurniture(g.id, near ? near.position : target, g.key);
        if (near && f && Math.abs(near.rotationY - f.rotationY) > 1e-6) st.rotateFurniture(g.id, near.rotationY, g.key);
      }
      return;
    }
    // hover
    const hit = hitOf(e.target);
    setHoverWall(hit?.k === 'wall' ? hit.id : null);
    if (tool === 'wall' || tool === 'roof' || tool === 'slab') {
      const list = ptsRef.current;
      setSnap(snapAt(wpt, touch, e.altKey, list.length ? list[list.length - 1] : null));
    } else if (tool === 'door' || tool === 'window') {
      setPreview(hit?.k === 'wall' ? openingAt(hit.id, wpt) : null);
    } else if (tool === 'dimension') {
      setHoverW(wpt);
      if (!dimDraft.b) setSnap(snapAt(wpt, touch, e.altKey, dimDraft.a ?? null));
    } else if (tool === 'place' && placing) {
      const item = CATALOG_BY_ID[placing.catalogId];
      if (item) {
        const near = e.altKey ? null : snapToWall(wpt, { w: item.size.w, d: item.size.d }, levelWalls);
        setPlaceAt(near ? { position: near.position, rotationY: near.rotationY } : { position: wpt, rotationY: placing.rotationY });
      }
    } else if (tool === 'stair') {
      setSnap(snapAt(wpt, touch, e.altKey, stairFrom));
    } else if (tool === 'calibrate') {
      setSnap(snapPoint(wpt, { anchor: calib.a ?? null, segments: [], grid: 0, angleStep: e.shiftKey ? 15 : 0, radius: 0 }));
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (g?.kind === 'pinch') {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    gesture.current = null;
    setDragging(null);
    if (g && g.kind !== 'pan') useStore.getState().setHint('');
    if (g?.kind === 'corner') {
      setSnap(null);
      return;
    }
    if (g?.kind === 'wall' || g?.kind === 'underlay') return;
    if (g?.kind !== 'pan' || g.moved) return;
    const s = local(e);
    const wpt = toW(s.x, s.y);
    tap(g.hit, wpt, g.touch, g.alt);
  };

  const tap = (hit: Hit | null, wpt: Vec2, touch: boolean, alt: boolean) => {
    const st = useStore.getState();
    if (tool === 'wall' || tool === 'roof' || tool === 'slab') {
      const list = ptsRef.current;
      placePoint(snapAt(wpt, touch, alt, list.length ? list[list.length - 1] : null).p);
      return;
    }
    if (tool === 'dimension') {
      const q = snapAt(wpt, touch, alt, dimDraft.a ?? null).p;
      if (!dimDraft.a) setDimDraft({ a: q });
      else if (!dimDraft.b) {
        if (dist(q, dimDraft.a) > 0.01) setDimDraft({ a: dimDraft.a, b: q });
      } else {
        const u = norm(sub(dimDraft.b, dimDraft.a));
        st.addDimension(levelId, dimDraft.a, dimDraft.b, dot(sub(wpt, dimDraft.a), leftOf(u)));
        setDimDraft({});
      }
      return;
    }
    if (tool === 'place' && placing) {
      const item = CATALOG_BY_ID[placing.catalogId];
      if (!item) return;
      const near = alt ? null : snapToWall(wpt, { w: item.size.w, d: item.size.d }, levelWalls);
      const at = near ? { position: near.position, rotationY: near.rotationY } : { position: wpt, rotationY: placing.rotationY };
      const before = swingClashes(st.hist.project, levelId).length;
      st.addFurniture(placing.catalogId, levelId, at.position, at.rotationY);
      if (swingClashes(useStore.getState().hist.project, levelId).length > before) st.toast('info', 'That piece is in the way of a door swing.');
      setPlaceAt(null);
      st.setTool('select');
      return;
    }
    if (tool === 'stair') {
      const q = snapAt(wpt, touch, alt, stairFrom).p;
      if (!stairFrom) return setStairFrom(q);
      if (dist(q, stairFrom) < 0.1) return;
      const dir = norm(sub(q, stairFrom));
      // turns and the second lane go to the left of the climb as seen on the plan
      const side = { x: dir.z, z: -dir.x };
      st.addStair(levelId, stairFrom, dir, side);
      setStairFrom(null);
      st.setTool('select');
      return;
    }
    if (tool === 'calibrate') {
      if (!calib.a || calib.b) usePlanUi.setState({ calib: { a: wpt } });
      else if (dist(wpt, calib.a) > 0.01) usePlanUi.setState({ calib: { a: calib.a, b: snapRef.current?.p ?? wpt } });
      return;
    }
    if (tool === 'door' || tool === 'window') {
      const pr = hit?.k === 'wall' ? openingAt(hit.id, wpt) : null;
      if (!pr) return st.setHint(`Tap a wall to place a ${tool}.`);
      if (pr.errors.length) return st.toast('error', pr.errors[0]);
      const errs = st.addOpening({ ...pr.op, id: nextId(tool === 'door' ? 'd' : 'o', p.openings) });
      if (errs.length) st.toast('error', errs[0]);
      setPreview(null);
      return;
    }
    if (hit && ['wall', 'room', 'opening', 'furniture', 'dimension', 'stair', 'roof', 'slab'].includes(hit.k)) {
      st.select({ kind: hit.k as 'wall', id: hit.id });
      return;
    }
    const now = performance.now();
    if (now - lastTap.current < 320) fit();
    lastTap.current = now;
    st.select(null);
  };

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    if ((tool === 'wall' || tool === 'roof' || tool === 'slab') && ptsRef.current.length) commitChain(ptsRef.current, tool !== 'wall');
  };

  /* ---------------- derived drawing data ---------------- */
  const levelWalls = useMemo(() => Object.values(p.walls).filter((w) => w.levelId === levelId && !w.hidden), [p.walls, levelId]);
  const levelOpenings = useMemo(() => Object.values(p.openings).filter((o) => p.walls[o.wallId]?.levelId === levelId && !o.hidden), [p.openings, p.walls, levelId]);
  const levelRooms = useMemo(() => Object.values(p.rooms).filter((r) => r.levelId === levelId && !r.hidden), [p.rooms, levelId]);
  const roomOutlines = useMemo(() => levelRooms.map((r) => r.outline), [levelRooms]);
  const clashes = useMemo(() => swingClashes(p, levelId), [p.openings, p.walls, p.furniture, p.rooms, levelId]); // eslint-disable-line react-hooks/exhaustive-deps
  const chains = useMemo(() => {
    const ext = new Set(levelWalls.filter((w) => w.kind === 'exterior').map((w) => w.id));
    const use = ext.size ? geo.pieces.filter((x) => ext.has(x.parentId)) : geo.pieces.filter((x) => p.walls[x.parentId]?.kind !== 'rail');
    return exteriorChains(use, geo.outlines);
  }, [geo, levelWalls]); // eslint-disable-line react-hooks/exhaustive-deps

  const selWall = selection?.kind === 'wall' ? p.walls[selection.id] : null;
  const selOp = selection?.kind === 'opening' ? p.openings[selection.id] : null;

  /* ---------------- render ---------------- */
  const grid = gridLines(v, W, H, units, toS);
  const k = v.k;
  const drafting = (tool === 'wall' || tool === 'roof' || tool === 'slab') && pts.length > 0;
  const last = pts[pts.length - 1];
  const cursor = snap?.p;

  return (
    <div className={'plan2d tool-' + tool}>
      <svg
        ref={svgRef}
        className="plan-svg"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => {
          if (!gesture.current) setHoverWall(null);
        }}
        onContextMenu={onContext}
        role="application"
        aria-label="2D floor plan"
      >
        <defs>
          <marker id="plan-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10Z" fill="currentColor" />
          </marker>
        </defs>
        <g className="grid">
          {grid.minor && <path d={grid.minor} className="minor" />}
          <path d={grid.major} className="major" />
        </g>

        {underlay && !underlay.hidden && <UnderlayImage u={underlay} toS={toS} k={v.k} />}

        {ghost && (
          <g className="ghost">
            {ghost.pieces.map((x) => (
              <path key={x.id} d={path(ghost.outlines[x.id] ?? [])} />
            ))}
          </g>
        )}

        <g className="slabs">
          {Object.values(p.slabs)
            .filter((sl) => sl.levelId === levelId && !sl.hidden)
            .map((sl) => (
              <path key={sl.id} d={path(sl.outline)} data-k="slab" data-id={sl.id} className={'slab ' + sl.kind + (selection?.kind === 'slab' && selection.id === sl.id ? ' sel' : '')} />
            ))}
        </g>

        <g className="rooms">
          {levelRooms.map((r) => (
            <path key={r.id} d={path(r.outline)} data-k="room" data-id={r.id} className={'room' + (selection?.kind === 'room' && selection.id === r.id ? ' sel' : '') + (r.hasFloor ? '' : ' void')} />
          ))}
        </g>

        <g className="furniture">
          {Object.values(p.furniture)
            .filter((f) => f.levelId === levelId && !f.hidden)
            .map((f) => (
              <path key={f.id} d={path(furnitureRect(f))} data-k="furniture" data-id={f.id} className={'furn' + (selection?.kind === 'furniture' && selection.id === f.id ? ' sel' : '')} />
            ))}
        </g>

        {(() => {
          if (!clashes.length) return null;
          const rooms = roomOutlines;
          const doors = [...new Set(clashes.map((c) => c.doorId))];
          const furn = [...new Set(clashes.map((c) => c.furnitureId))];
          return (
            <g className="clash">
              {doors.flatMap((id) => {
                const o = p.openings[id];
                const w = o && p.walls[o.wallId];
                return o && w && o.kind === 'door' ? swingSectors(o, w, rooms).map((sec, i) => <path key={id + i} d={path(sec)} className="swing-bad" />) : [];
              })}
              {furn.map((id) => {
                const f = p.furniture[id];
                return f ? <path key={id} d={path(footprint(f.position, f.rotationY, f.size.w, f.size.d))} className="furn-bad" /> : null;
              })}
            </g>
          );
        })()}
        {tool === 'place' && placing && placeAt && CATALOG_BY_ID[placing.catalogId] && (
          <path d={path(footprint(placeAt.position, placeAt.rotationY, CATALOG_BY_ID[placing.catalogId].size.w, CATALOG_BY_ID[placing.catalogId].size.d))} className="place-ghost" />
        )}

        <g className="stairs">
          {Object.values(p.stairs)
            .filter((stp) => !stp.hidden && stp.levelIds.includes(levelId))
            .map((stp) => {
              const pair = stp.levelIds.indexOf(levelId);
              const boxes = stairBoxes(stp, p.levels);
              const mine = boxes.filter((b) => b.pair === pair);
              const below = boxes.filter((b) => b.pair === pair - 1);
              const rect = (b: (typeof boxes)[number]) => path([stairToWorld(stp, b.a0, b.c0), stairToWorld(stp, b.a1, b.c0), stairToWorld(stp, b.a1, b.c1), stairToWorld(stp, b.a0, b.c1)]);
              const sel = selection?.kind === 'stair' && selection.id === stp.id;
              // walking line through the tread centres, in climbing order
              const walk = mine.map((b) => stairToWorld(stp, (b.a0 + b.a1) / 2, (b.c0 + b.c1) / 2));
              return (
                <g key={stp.id} data-k="stair" data-id={stp.id} className={'stair' + (sel ? ' sel' : '')}>
                  {below.map((b, i) => <path key={'b' + i} d={rect(b)} className="above" />)}
                  {mine.map((b, i) => <path key={i} d={rect(b)} className={b.kind} />)}
                  {walk.length > 1 && <path d={path(walk, false)} className="walkline" markerEnd="url(#plan-arrow)" />}
                </g>
              );
            })}
          {tool === 'stair' && stairFrom && cursor && <path d={path([stairFrom, cursor], false)} className="stair-draft" markerEnd="url(#plan-arrow)" />}
        </g>

        <g className="walls">
          {geo.pieces.map((x) => {
            const w = p.walls[x.parentId];
            const sel = selection?.kind === 'wall' && selection.id === x.parentId;
            return (
              <path
                key={x.id}
                d={path(geo.outlines[x.id] ?? [])}
                data-k="wall"
                data-id={x.parentId}
                className={'wall ' + (w?.kind ?? '') + (sel ? ' sel' : '') + (hoverWall === x.parentId && !sel ? ' hover' : '')}
              />
            );
          })}
          {geo.dividers.map((w) => {
            const sel = selection?.kind === 'wall' && selection.id === w.id;
            const d = path([w.start, w.end], false);
            return (
              <g key={w.id} data-k="wall" data-id={w.id} className={'divider' + (sel ? ' sel' : '') + (hoverWall === w.id && !sel ? ' hover' : '')}>
                <path d={d} className="hit" />
                <path d={d} className="line" />
              </g>
            );
          })}
        </g>

        <g className="roofs">
          {Object.values(p.roofs)
            .filter((r) => r.levelId === levelId && !r.hidden && isRoofV2(r))
            .map((r) => {
              const sel = selection?.kind === 'roof' && selection.id === r.id;
              const sol = solidOf(r, p.levels[r.levelId]);
              const lines = sel ? roofLines(sol) : [];
              return (
                <g key={r.id} data-k="roof" data-id={r.id} className={'roof' + (sel ? ' sel' : '') + (r.dormerOf ? ' dormer' : '')}>
                  <path d={path(sol.outer)} className="outline" />
                  {lines.map((l, i) => (
                    <path key={i} d={path(l, false)} className="ridge" />
                  ))}
                </g>
              );
            })}
        </g>

        <g className="openings">
          {levelOpenings.map((o) => {
            const w = p.walls[o.wallId];
            return (
              <g key={o.id} data-k="opening" data-id={o.id} className={'opening' + (selOp?.id === o.id ? ' sel' : '')}>
                {openingSymbol(o, w, openingOutside(o, w, roomOutlines), toS, k)}
              </g>
            );
          })}
          {preview && p.walls[preview.op.wallId] && (
            <g className={'opening preview' + (preview.errors.length ? ' bad' : '')}>
              {openingSymbol(preview.op, p.walls[preview.op.wallId], openingOutside(preview.op, p.walls[preview.op.wallId], roomOutlines), toS, k)}
            </g>
          )}
        </g>

        <g className="labels">
          {levelRooms.map((r) => {
            const d = geo.detected.find((x) => pointInPolygon(x.labelAt, r.outline));
            const at = toS(d?.labelAt ?? labelPoint(r.outline));
            const area = d?.area ?? polygonArea(r.outline);
            const dims = d?.dims ?? orientedDims(r.outline);
            const big = Math.sqrt(area) * k;
            if (big < 46) return null;
            return (
              <text key={r.id} x={at.x} y={at.y} className="room-label">
                <tspan x={at.x} dy="-0.35em" className="name">{r.name}</tspan>
                <tspan x={at.x} dy="1.25em" className="area">{formatArea(area, units)}</tspan>
                {big > 110 && <tspan x={at.x} dy="1.2em" className="dims">{fmt(dims.width)} × {fmt(dims.depth)}</tspan>}
              </text>
            );
          })}
        </g>

        <g className="dims">
          {chains.map((c) => (
            <ChainDims key={c.side} c={c} toS={toS} k={k} fmt={fmt} />
          ))}
          {dimDraft.a && (dimDraft.b || cursor) && (
            <ManualDim
              d={{ id: '', levelId, a: dimDraft.a, b: dimDraft.b ?? cursor!, offset: dimDraft.b && hoverW ? dot(sub(hoverW, dimDraft.a), leftOf(norm(sub(dimDraft.b, dimDraft.a)))) : 0 }}
              toS={toS}
              k={k}
              fmt={fmt}
              draft
            />
          )}
          {tool === 'calibrate' && calib.a && (calib.b || cursor) && (
            <DimLine a={calib.a} b={calib.b ?? cursor!} label={`${fmt(dist(calib.a, calib.b ?? cursor!))} now`} toS={toS} strong />
          )}
          {hoverWall && hoverWall !== selWall?.id && p.walls[hoverWall] && <FaceDims wall={p.walls[hoverWall]} geo={geo} toS={toS} fmt={fmt} />}
          {selWall && selWall.levelId === levelId && <FaceDims wall={selWall} geo={geo} toS={toS} fmt={fmt} />}
          {selOp && p.walls[selOp.wallId]?.levelId === levelId && <OpeningDims op={selOp} wall={p.walls[selOp.wallId]} project={p} toS={toS} fmt={fmt} strong={dragging === selOp.id} />}
        </g>

        <g className="manual-dims">
          {Object.values(p.dimensions ?? {})
            .filter((d) => d.levelId === levelId)
            .map((d) => (
              <g key={d.id} data-k="dimension" data-id={d.id} className={selection?.kind === 'dimension' && selection.id === d.id ? 'sel' : ''}>
                <ManualDim d={d} toS={toS} k={k} fmt={fmt} />
              </g>
            ))}
        </g>

        {(drafting || ((tool === 'wall' || tool === 'roof' || tool === 'slab' || tool === 'dimension' || tool === 'calibrate' || tool === 'stair') && cursor) || gesture.current?.kind === 'corner') && snap && (
          <g className="snap">
            {snap.guides.map((gd, i) => {
              const a = toS(gd.a);
              const b = toS(gd.b);
              return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={'guide ' + gd.kind} />;
            })}
            {cursor && <SnapMark at={toS(cursor)} kind={snap.kind} />}
          </g>
        )}

        {drafting && (
          <g className="draft">
            <path d={path(cursor ? [...pts, cursor] : pts, false)} />
            {pts.map((q, i) => {
              const s = toS(q);
              return <circle key={i} cx={s.x} cy={s.y} r={i === 0 && pts.length >= 3 ? 7 : 4} className={i === 0 && pts.length >= 3 ? 'close' : ''} />;
            })}
            {cursor && last && <DraftReadout a={last} b={cursor} toS={toS} fmt={fmt} />}
          </g>
        )}

        {tool === 'select' && selWall && selWall.levelId === levelId && !selWall.locked && (
          <g className="handles">
            {[selWall.start, selWall.end].map((q, i) => {
              const s = toS(q);
              return (
                <g key={i} data-k="corner" data-x={q.x} data-z={q.z}>
                  <circle cx={s.x} cy={s.y} r={22} className="hit" />
                  <circle cx={s.x} cy={s.y} r={7} className="dot" />
                </g>
              );
            })}
          </g>
        )}
      </svg>

      <PlanBar />

      {(tool === 'wall' || tool === 'roof' || tool === 'slab') && (
        <div className="plan-draw" role="group" aria-label="Wall drawing">
          <label className="plan-len">
            <span>Length</span>
            <input
              ref={lenRef}
              value={lenText}
              placeholder={cursor && last ? fmt(dist(last, cursor)) : pts.length ? 'Type a length' : 'Tap to start'}
              disabled={!pts.length}
              inputMode="text"
              onChange={(e) => setLenText(e.target.value)}
              aria-label="Wall length"
            />
          </label>
          <button className="pill-btn" disabled={!pts.length} onClick={() => setPts(pts.slice(0, -1))}>
            Undo point
          </button>
          <button className="pill-btn primary" disabled={pts.length < (tool === 'wall' ? 2 : 3)} onClick={() => commitChain(pts, tool !== 'wall')}>
            Done
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ pieces */

function gridLines(v: View, W: number, H: number, units: 'imperial' | 'metric', toS: (q: Vec2) => { x: number; y: number }) {
  const minorStep = units === 'imperial' ? 0.3048 : 0.5;
  const majorStep = units === 'imperial' ? 0.3048 * 5 : 2.5;
  const a = { x: v.cx - (0 - W / 2) / v.k, z: v.cz - (0 - H / 2) / v.k };
  const b = { x: v.cx - (W - W / 2) / v.k, z: v.cz - (H - H / 2) / v.k };
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  const lines = (step: number) => {
    if (step * v.k < 7) return '';
    let d = '';
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
      const s = toS({ x, z: 0 }).x.toFixed(1);
      d += `M${s} 0V${H}`;
    }
    for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) {
      const s = toS({ x: 0, z }).y.toFixed(1);
      d += `M0 ${s}H${W}`;
    }
    return d;
  };
  let major = lines(majorStep);
  if (!major) major = lines(majorStep * 4);
  return { minor: lines(minorStep), major };
}

function furnitureRect(f: { position: Vec2; rotationY: number; size: { w: number; d: number } }): Vec2[] {
  const c = Math.cos(f.rotationY);
  const s = Math.sin(f.rotationY);
  // three.js rotateY: x' = x cos + z sin, z' = -x sin + z cos
  const at = (x: number, z: number) => ({ x: f.position.x + x * c + z * s, z: f.position.z - x * s + z * c });
  const w = f.size.w / 2;
  const d = f.size.d / 2;
  return [at(-w, -d), at(w, -d), at(w, d), at(-w, d)];
}

type ToS = (q: Vec2) => { x: number; y: number };

function openingSymbol(o: Opening, w: Wall, outside: 1 | -1, toS: ToS, k: number): ReactNode {
  const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z) || 1;
  const u = { x: (w.end.x - w.start.x) / L, z: (w.end.z - w.start.z) / L };
  const n = { x: -u.z, z: u.x };
  const t = w.thickness / 2 + 0.5 / k;
  const at = (s: number, across: number) => ({ x: w.start.x + u.x * s + n.x * across, z: w.start.z + u.z * s + n.z * across });
  const s0 = o.offset;
  const s1 = o.offset + o.width;
  const P = (q: Vec2) => { const s = toS(q); return `${s.x.toFixed(1)} ${s.y.toFixed(1)}`; };
  const gap = `M${P(at(s0, -t))}L${P(at(s1, -t))}L${P(at(s1, t))}L${P(at(s0, t))}Z`;
  const jambs = `M${P(at(s0, -t))}L${P(at(s0, t))}M${P(at(s1, -t))}L${P(at(s1, t))}`;
  const out: ReactNode[] = [<path key="gap" d={gap} className="gap" />, <path key="j" d={jambs} className="jamb" />];
  if (o.kind === 'window') {
    const h = w.thickness / 2;
    out.push(<path key="glass" d={`M${P(at(s0, -h * 0.35))}L${P(at(s1, -h * 0.35))}M${P(at(s0, h * 0.35))}L${P(at(s1, h * 0.35))}M${P(at(s0, 0))}L${P(at(s1, 0))}`} className="glass" />);
    return out;
  }
  const d = o as Door;
  const sw = swingDirection(w, outside);
  const face = w.thickness / 2;
  const leaf = (hingeS: number, width: number, dirAlong: 1 | -1, key: string) => {
    const pivot = { x: w.start.x + u.x * hingeS + sw.x * face, z: w.start.z + u.z * hingeS + sw.z * face };
    const open = { x: pivot.x + sw.x * width, z: pivot.z + sw.z * width };
    const shut = { x: pivot.x + u.x * width * dirAlong, z: pivot.z + u.z * width * dirAlong };
    const r = width * k;
    const ps = toS(open);
    const pe = toS(shut);
    const pv = toS(pivot);
    // sweep direction: cross of (open - pivot) and (shut - pivot) in screen space
    const cr = (ps.x - pv.x) * (pe.y - pv.y) - (ps.y - pv.y) * (pe.x - pv.x);
    return [
      <path key={key + 'l'} d={`M${P(pivot)}L${P(open)}`} className="leaf" />,
      <path key={key + 'a'} d={`M${ps.x.toFixed(1)} ${ps.y.toFixed(1)}A${r.toFixed(1)} ${r.toFixed(1)} 0 0 ${cr > 0 ? 1 : 0} ${pe.x.toFixed(1)} ${pe.y.toFixed(1)}`} className="swing" />,
    ];
  };
  if (d.style === 'single') out.push(...(d.hinge === 'start' ? leaf(s0, o.width, 1, 's') : leaf(s1, o.width, -1, 's')));
  else if (d.style === 'double') out.push(...leaf(s0, o.width / 2, 1, 'a'), ...leaf(s1, o.width / 2, -1, 'b'));
  else if (d.style === 'sliding') {
    const h = w.thickness / 4;
    const mid = (s0 + s1) / 2;
    out.push(<path key="sl" d={`M${P(at(s0, -h))}L${P(at(mid + 0.05, -h))}M${P(at(mid - 0.05, h))}L${P(at(s1, h))}`} className="leaf" />);
  } else if (d.style === 'garage') {
    out.push(<path key="g" d={`M${P(at(s0, 0))}L${P(at(s1, 0))}`} className="garage" />);
  }
  return out;
}

function SnapMark({ at, kind }: { at: { x: number; y: number }; kind: SnapResult['kind'] }) {
  if (kind === 'endpoint') return <rect x={at.x - 6} y={at.y - 6} width={12} height={12} className="mark" />;
  if (kind === 'midpoint') return <path d={`M${at.x} ${at.y - 7}L${at.x + 7} ${at.y + 5}L${at.x - 7} ${at.y + 5}Z`} className="mark" />;
  return <circle cx={at.x} cy={at.y} r={5} className="mark" />;
}

function DraftReadout({ a, b, toS, fmt }: { a: Vec2; b: Vec2; toS: ToS; fmt: (m: number) => string }) {
  const L = dist(a, b);
  if (L < 1e-3) return null;
  const sa = toS(a);
  const sb = toS(b);
  const ang = (Math.atan2(b.z - a.z, -(b.x - a.x)) * 180) / Math.PI;
  const mx = (sa.x + sb.x) / 2;
  const my = (sa.y + sb.y) / 2;
  const label = `${fmt(L)}  ${((ang + 360) % 360).toFixed(0)}°`;
  return (
    <g className="readout" transform={`translate(${mx.toFixed(1)} ${(my - 16).toFixed(1)})`}>
      <rect x={-label.length * 3.6 - 8} y={-12} width={label.length * 7.2 + 16} height={24} rx={12} />
      <text x={0} y={4}>{label}</text>
    </g>
  );
}

function DimLine({ a, b, label, toS, off = 0, strong }: { a: Vec2; b: Vec2; label: string; toS: ToS; off?: number; strong?: boolean }) {
  const sa = toS(a);
  const sb = toS(b);
  const len = Math.hypot(sb.x - sa.x, sb.y - sa.y);
  if (len < 4) return null;
  const ux = (sb.x - sa.x) / len;
  const uy = (sb.y - sa.y) / len;
  const nx = -uy * off;
  const ny = ux * off;
  const x1 = sa.x + nx, y1 = sa.y + ny, x2 = sb.x + nx, y2 = sb.y + ny;
  let ang = (Math.atan2(uy, ux) * 180) / Math.PI;
  if (ang > 90) ang -= 180;
  if (ang < -90) ang += 180;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const tick = (x: number, y: number) => `M${(x - (ux + uy) * 4).toFixed(1)} ${(y - (uy - ux) * 4).toFixed(1)}L${(x + (ux + uy) * 4).toFixed(1)} ${(y + (uy - ux) * 4).toFixed(1)}`;
  const fits = len > label.length * 6.4 + 10;
  return (
    <g className={'dim' + (strong ? ' strong' : '')}>
      <path d={`M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}${tick(x1, y1)}${tick(x2, y2)}`} />
      {fits && (
        <text transform={`translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${ang.toFixed(1)})`} y={-5}>
          {label}
        </text>
      )}
    </g>
  );
}

function ChainDims({ c, toS, k, fmt }: { c: DimChain; toS: ToS; k: number; fmt: (m: number) => string }) {
  const horiz = c.side === 'zmin' || c.side === 'zmax';
  const sign = c.side === 'zmin' || c.side === 'xmin' ? -1 : 1;
  const at = (along: number, offPx: number): Vec2 => {
    const across = c.edge + (sign * offPx) / k;
    return horiz ? { x: along, z: across } : { x: across, z: along };
  };
  const segs: ReactNode[] = [];
  for (let i = 0; i < c.ticks.length - 1; i++) {
    const a = c.ticks[i];
    const b = c.ticks[i + 1];
    segs.push(<DimLine key={i} a={at(a, 26)} b={at(b, 26)} label={fmt(b - a)} toS={toS} />);
  }
  const t0 = c.ticks[0];
  const t1 = c.ticks[c.ticks.length - 1];
  return (
    <g className="chain">
      {c.ticks.length > 2 && segs}
      <DimLine a={at(t0, c.ticks.length > 2 ? 50 : 26)} b={at(t1, c.ticks.length > 2 ? 50 : 26)} label={fmt(t1 - t0)} toS={toS} />
    </g>
  );
}

function FaceDims({ wall, geo, toS, fmt }: { wall: Wall; geo: LevelGeo; toS: ToS; fmt: (m: number) => string }) {
  const ids = geo.piecesOf.get(wall.id) ?? [];
  if (!ids.length) return null;
  const fl = faceLengths(ids, geo.faces);
  const first = geo.faces[ids[0]];
  const lastF = geo.faces[ids[ids.length - 1]];
  if (!first || !lastF) return null;
  return (
    <g className="facedims">
      <DimLine a={first.right[0]} b={lastF.right[1]} label={fmt(fl.right)} toS={toS} off={14} />
      <DimLine a={first.left[0]} b={lastF.left[1]} label={fmt(fl.left)} toS={toS} off={-14} />
    </g>
  );
}

function OpeningDims({ op, wall, project, toS, fmt, strong }: { op: Opening; wall: Wall; project: Project; toS: ToS; fmt: (m: number) => string; strong: boolean }) {
  const L = Math.hypot(wall.end.x - wall.start.x, wall.end.z - wall.start.z) || 1;
  const u = { x: (wall.end.x - wall.start.x) / L, z: (wall.end.z - wall.start.z) / L };
  // dimensions go on the face away from the door swing, offset outward from that face
  let n = { x: -u.z, z: u.x };
  let flipped = false;
  if (op.kind === 'door') {
    const rooms = Object.values(project.rooms).filter((r) => r.levelId === wall.levelId).map((r) => r.outline);
    const sw = swingDirection(wall, openingOutside(op, wall, rooms));
    if (sw.x * n.x + sw.z * n.z > 0) {
      n = { x: -n.x, z: -n.z };
      flipped = true;
    }
  }
  const h = wall.thickness / 2;
  const at = (s: number) => ({ x: wall.start.x + u.x * s + n.x * h, z: wall.start.z + u.z * s + n.z * h });
  // DimLine offsets along the screen normal of a->b; that matches +n of the wall, so flip when n was flipped
  const off = flipped ? -18 : 18;
  const s0 = op.offset;
  const s1 = op.offset + op.width;
  const c = clearances(wallStops(project, wall), s0, s1);
  return (
    <g className="opdims">
      {c.before > 0.005 && <DimLine a={at(c.from)} b={at(s0)} label={fmt(c.before)} toS={toS} off={off} strong={strong} />}
      <DimLine a={at(s0)} b={at(s1)} label={fmt(op.width)} toS={toS} off={off} strong={strong} />
      {c.after > 0.005 && <DimLine a={at(s1)} b={at(c.to)} label={fmt(c.after)} toS={toS} off={off} strong={strong} />}
    </g>
  );
}

function UnderlayImage({ u, toS, k }: { u: Underlay; toS: ToS; k: number }) {
  const c = toS(u.center);
  const sc = u.scale * k;
  return (
    <image
      className="underlay"
      href={u.src}
      x={0}
      y={0}
      width={u.pxW}
      height={u.pxH}
      opacity={u.opacity}
      preserveAspectRatio="none"
      transform={`translate(${c.x.toFixed(2)} ${c.y.toFixed(2)}) rotate(${(-u.rotation).toFixed(3)}) scale(${sc.toFixed(6)}) translate(${(-u.pxW / 2).toFixed(2)} ${(-u.pxH / 2).toFixed(2)})`}
    />
  );
}

function ManualDim({ d, toS, k, fmt, draft }: { d: DimensionLine; toS: ToS; k: number; fmt: (m: number) => string; draft?: boolean }) {
  const L = dist(d.a, d.b);
  if (L < 1e-4) return null;
  const n = leftOf(norm(sub(d.b, d.a)));
  const a2 = { x: d.a.x + n.x * d.offset, z: d.a.z + n.z * d.offset };
  const b2 = { x: d.b.x + n.x * d.offset, z: d.b.z + n.z * d.offset };
  const sa = toS(d.a);
  const sb = toS(d.b);
  const sa2 = toS(a2);
  const sb2 = toS(b2);
  void k;
  return (
    <g className={'manual' + (draft ? ' draft' : '')}>
      <line x1={sa2.x} y1={sa2.y} x2={sb2.x} y2={sb2.y} className="hitline" />
      <path d={`M${sa.x.toFixed(1)} ${sa.y.toFixed(1)}L${sa2.x.toFixed(1)} ${sa2.y.toFixed(1)}M${sb.x.toFixed(1)} ${sb.y.toFixed(1)}L${sb2.x.toFixed(1)} ${sb2.y.toFixed(1)}`} className="ext" />
      <DimLine a={a2} b={b2} label={fmt(L)} toS={toS} strong />
    </g>
  );
}

/** Hips, ridges and valleys of a roof for the plan: the edges of each face that are not on its outline. */
function roofLines(s: RoofSolid): Vec2[][] {
  const out: Vec2[][] = [];
  const onOuter = (a: Vec2, b: Vec2) =>
    s.outer.some((p, i) => {
      const q = s.outer[(i + 1) % s.outer.length];
      const L = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      const d = (v: Vec2) => Math.abs((q.x - p.x) * (v.z - p.z) - (q.z - p.z) * (v.x - p.x)) / L;
      return d(a) < 1e-6 && d(b) < 1e-6;
    });
  s.planes.forEach((pl, i) => {
    if (!pl) return;
    const f = faceRegion(s, i);
    for (let k = 0; k < f.length; k++) {
      const a = f[k];
      const b = f[(k + 1) % f.length];
      if (!onOuter(a, b)) out.push([a, b]);
    }
  });
  return out;
}
