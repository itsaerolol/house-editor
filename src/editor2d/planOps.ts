import type { Id, Project, Room, Vec2, Wall } from '../model/types';
import { detectRooms, matchRooms } from '../geometry/rooms';
import { splitAtCrossings, type SegWall } from '../geometry/wallGraph';
import { add, dist, left, lineIntersect, norm, scale, sub } from '../geometry/vec';

/**
 * Plan edits applied to an Immer draft, so each tool gesture stays one undo step.
 * Model stays in meters; these functions never touch rendering.
 */

export const segOf = (w: Wall): SegWall => ({ id: w.id, a: w.start, b: w.end, t: w.thickness });

/** Walls that bound rooms: everything except low rails. */
export const roomWalls = (p: Pick<Project, 'walls'>, levelId: Id) =>
  Object.values(p.walls).filter((w) => w.levelId === levelId && w.kind !== 'rail');

export function nextId(prefix: string, existing: Record<string, unknown>): Id {
  let n = Object.keys(existing).length + 1;
  let id = `${prefix}-${String(n).padStart(3, '0')}`;
  while (existing[id]) id = `${prefix}-${String(++n).padStart(3, '0')}`;
  return id;
}

/**
 * Re-detect rooms on a level from its closed wall loops.
 * Hand-made rooms are never changed. Auto rooms follow their loop, new loops get a new auto room,
 * and auto rooms whose loop is gone are removed. Returns the ids of rooms created.
 */
export function syncRooms(d: Project, levelId: Id): Id[] {
  const detected = detectRooms(roomWalls(d, levelId).map(segOf));
  const existing = Object.values(d.rooms).filter((r) => r.levelId === levelId);
  const match = matchRooms(existing.map((r) => ({ id: r.id, outline: r.outline })), detected);
  const keep = new Set<Id>();
  const created: Id[] = [];
  detected.forEach((room, i) => {
    const id = match[i];
    if (id) {
      keep.add(id);
      const r = d.rooms[id];
      if (r.auto) r.outline = room.centreLine.map((p) => ({ x: p.x, z: p.z }));
      return;
    }
    const nid = nextId('room', d.rooms);
    const n = Object.values(d.rooms).filter((r) => r.auto).length + 1;
    const r: Room = {
      id: nid,
      name: `Room ${n}`,
      levelId,
      kind: 'room',
      outline: room.centreLine.map((p) => ({ x: p.x, z: p.z })),
      floorMaterialId: 'oak-smoked',
      ceilingMaterialId: 'ceiling-dark',
      ceilingHeight: null,
      showCeiling: true,
      hasFloor: true,
      auto: true,
    };
    d.rooms[nid] = r;
    keep.add(nid);
    created.push(nid);
  });
  for (const r of existing) if (r.auto && !keep.has(r.id)) delete d.rooms[r.id];
  return created;
}

/**
 * Split walls where any of `changed` crosses or touches another wall on the level.
 * Only pairs involving a changed wall are cut, so untouched walls keep their ids.
 * Openings move to whichever piece now holds them. Returns old id -> piece ids.
 */
export function splitChanged(d: Project, levelId: Id, changed: Set<Id>): Record<Id, Id[]> {
  const walls = Object.values(d.walls).filter((w) => w.levelId === levelId);
  const segs = walls.map(segOf);
  const pieces = splitAtCrossings(segs, undefined, changed);
  const byParent = new Map<Id, typeof pieces>();
  for (const p of pieces) {
    const arr = byParent.get(p.parentId) ?? [];
    arr.push(p);
    byParent.set(p.parentId, arr);
  }
  const out: Record<Id, Id[]> = {};
  for (const [pid, list] of byParent) {
    if (list.length < 2) continue;
    const src = d.walls[pid];
    const L = dist(src.start, src.end);
    const ids: Id[] = [];
    const ops = Object.values(d.openings).filter((o) => o.wallId === pid);
    for (const piece of list) {
      const id = piece.id === pid ? pid : nextId('w', d.walls);
      const w: Wall = JSON.parse(JSON.stringify(src));
      w.id = id;
      w.start = { ...piece.a };
      w.end = { ...piece.b };
      d.walls[id] = w;
      ids.push(id);
      const s0 = piece.t0 * L;
      const s1 = piece.t1 * L;
      for (const o of ops) {
        const mid = o.offset + o.width / 2;
        if (mid >= s0 - 1e-9 && mid <= s1 + 1e-9) {
          const op = d.openings[o.id];
          op.wallId = id;
          op.offset = Math.max(0, Math.min(o.offset - s0, s1 - s0 - o.width));
        }
      }
    }
    out[pid] = ids;
  }
  return out;
}

/**
 * Offset a drawn polyline so it becomes the centre line of walls `t` thick.
 * `side` +1 when the drawn line is the left face (centre lies to the right), -1 for the right face, 0 for centre.
 */
export function offsetPolyline(pts: Vec2[], t: number, side: 1 | -1 | 0, closed: boolean): Vec2[] {
  if (side === 0 || pts.length < 2) return pts.map((p) => ({ ...p }));
  const h = (t / 2) * -side; // drawn left face -> move right (negative left)
  const n = pts.length;
  const segs: { p: Vec2; d: Vec2 }[] = [];
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const u = norm(sub(b, a));
    segs.push({ p: add(a, scale(left(u), h)), d: u });
  }
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = closed ? segs[(i - 1 + count) % count] : segs[i - 1];
    const cur = closed ? segs[i % count] : segs[i];
    if (prev && cur) {
      const x = lineIntersect(prev.p, prev.d, cur.p, cur.d);
      out.push(x ?? add(pts[i], scale(left(cur.d), h)));
    } else if (cur) out.push(add(pts[i], scale(left(cur.d), h)));
    else out.push(add(pts[i], scale(left(prev!.d), h)));
  }
  return out;
}
