import type { Id, Level, Project } from '../model/types';

/**
 * Level management on an Immer draft. Levels stack bottom to top in `levelOrder`.
 * Floor-to-floor of a level is the gap to the next level up; the top level uses its ceiling plus slab.
 */

export function floorToFloor(p: Pick<Project, 'levelOrder' | 'levels'>, id: Id): number {
  const i = p.levelOrder.indexOf(id);
  const l = p.levels[id];
  const up = i >= 0 && i + 1 < p.levelOrder.length ? p.levels[p.levelOrder[i + 1]] : null;
  return up ? up.elevation - l.elevation : l.ceilingHeight + l.slabThickness;
}

/** Re-stack levels in their current order from `base`, keeping each level's floor-to-floor `gaps`. */
function restack(d: Project, base: number, gaps: Record<Id, number>) {
  let z = base;
  for (const id of d.levelOrder) {
    d.levels[id].elevation = z;
    z += gaps[id];
  }
}

const gapsOf = (d: Project): Record<Id, number> => Object.fromEntries(d.levelOrder.map((id) => [id, floorToFloor(d, id)]));

function freeLevelId(d: Project): Id {
  for (let n = d.levelOrder.length; ; n++) if (!d.levels[`L${n}`]) return `L${n}`;
}

/** Add a level above or below `refId`, copying its heights. Levels above the new one move up to make room. */
export function addLevel(d: Project, refId: Id, where: 'above' | 'below', name?: string): Id {
  const ref = d.levels[refId];
  const gaps = gapsOf(d);
  const id = freeLevelId(d);
  const lv: Level = { id, name: name ?? `Level ${d.levelOrder.length + 1}`, elevation: 0, ceilingHeight: ref.ceilingHeight, slabThickness: ref.slabThickness };
  d.levels[id] = lv;
  const i = d.levelOrder.indexOf(refId);
  const base = d.levels[d.levelOrder[0]].elevation;
  const gap = ref.ceilingHeight + ref.slabThickness;
  gaps[id] = gap;
  if (where === 'above') {
    d.levelOrder.splice(i + 1, 0, id);
    // the reference level keeps its own floor-to-floor only if something sat above it
    restack(d, base, gaps);
  } else {
    d.levelOrder.splice(i, 0, id);
    // adding under the bottom floor digs down instead of lifting the house
    restack(d, i === 0 ? base - gap : base, gaps);
  }
  return id;
}

/** Remove a level and everything on it. Levels above drop by its floor-to-floor. Returns false if it is the last level. */
export function removeLevel(d: Project, id: Id): boolean {
  if (d.levelOrder.length < 2 || !d.levels[id]) return false;
  const gaps = gapsOf(d);
  const base = d.levels[d.levelOrder[0]].elevation;
  const wasBottom = d.levelOrder[0] === id;
  const idx = d.levelOrder.indexOf(id);
  for (const w of Object.values(d.walls)) {
    if (w.levelId === id) {
      delete d.walls[w.id];
      for (const o of Object.values(d.openings)) if (o.wallId === w.id) delete d.openings[o.id];
    } else if (w.topLevelId === id) delete w.topLevelId;
  }
  for (const s of Object.values(d.slabs)) if (s.levelId === id) delete d.slabs[s.id];
  for (const r of Object.values(d.rooms)) {
    if (r.levelId === id) delete d.rooms[r.id];
    else if (r.ceilingLevelId === id) delete r.ceilingLevelId;
  }
  for (const r of Object.values(d.roofs)) if (r.levelId === id) delete d.roofs[r.id];
  for (const f of Object.values(d.furniture)) if (f.levelId === id) delete d.furniture[f.id];
  for (const s of Object.values(d.stairs)) if (s.levelIds.includes(id)) delete d.stairs[s.id];
  for (const dm of Object.values(d.dimensions ?? {})) if (dm.levelId === id) delete d.dimensions![dm.id];
  if (d.underlays?.[id]) delete d.underlays[id];
  d.levelOrder = d.levelOrder.filter((x) => x !== id);
  delete d.levels[id];
  restack(d, wasBottom ? base + gaps[id] : base, gaps);
  const first = d.levelOrder[0];
  if (!d.levels[d.site.frontLevelId]) d.site.frontLevelId = first;
  if (!d.levels[d.site.rearLevelId]) d.site.rearLevelId = first;
  // land on the level that was below the removed one (or the new bottom)
  if (!d.levels[d.view.activeLevelId]) d.view.activeLevelId = d.levelOrder[Math.max(0, idx - 1)];
  if (d.view.levelFilter !== 'all' && !d.levels[d.view.levelFilter]) d.view.levelFilter = 'all';
  return true;
}

/** Swap a level with its neighbour up (+1) or down (-1). The stack keeps its base and each level its floor-to-floor. */
export function moveLevel(d: Project, id: Id, dir: 1 | -1): boolean {
  const i = d.levelOrder.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= d.levelOrder.length) return false;
  const gaps = gapsOf(d);
  const base = d.levels[d.levelOrder[0]].elevation;
  const order = [...d.levelOrder];
  [order[i], order[j]] = [order[j], order[i]];
  d.levelOrder = order;
  restack(d, base, gaps);
  return true;
}

/** Set a level's floor-to-floor height: every level above moves by the difference. */
export function setFloorToFloor(d: Project, id: Id, value: number) {
  const i = d.levelOrder.indexOf(id);
  if (i < 0) return;
  const delta = value - floorToFloor(d, id);
  if (i + 1 < d.levelOrder.length) for (const lid of d.levelOrder.slice(i + 1)) d.levels[lid].elevation += delta;
  else d.levels[id].ceilingHeight = Math.max(1.8, value - d.levels[id].slabThickness);
}
