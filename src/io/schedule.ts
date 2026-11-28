import type { Id, Project, Vec2, Wall } from '../model/types';
import { pointInPoly } from '../model/physics';
import { baseProfile, maxProfile, type ProfilePt } from '../model/wallProfile';
import { effectiveProfiles } from '../model/wallFill';
import { formatLength } from '../model/units';

/** One row of the wall schedule (lengths in meters; the CSV formats them). */
export interface ScheduleRow {
  id: Id;
  name: string;
  level: string;
  kind: Wall['kind'];
  roomLeft: string;
  roomRight: string;
  start: Vec2;
  end: Vec2;
  length: number;
  thickness: number;
  heightStart: number;
  heightEnd: number;
  heightMax: number;
  top: 'flat' | 'raked' | 'gable' | 'profile';
  /** rise per 12 of the first sloped segment, 0 when flat */
  slope12: number;
  openings: string[];
}

export function wallSchedule(p: Project): ScheduleRow[] {
  const eff = effectiveProfiles(p);
  const rows: ScheduleRow[] = [];
  const units = 'imperial';
  for (const lid of p.levelOrder) {
    const lv = p.levels[lid];
    const rooms = Object.values(p.rooms).filter((r) => r.levelId === lid);
    const walls = Object.values(p.walls)
      .filter((w) => w.levelId === lid && w.kind !== 'divider')
      .sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id, undefined, { numeric: true }));
    for (const w of walls) {
      const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
      const tx = (w.end.x - w.start.x) / (L || 1);
      const tz = (w.end.z - w.start.z) / (L || 1);
      const mid = { x: (w.start.x + w.end.x) / 2, z: (w.start.z + w.end.z) / 2 };
      // side A is wallVec's normal (tz, -tx); in the file and on the plan that is the left of start -> end
      const off = w.thickness / 2 + 0.05;
      const roomAt = (s: number) => rooms.find((r) => pointInPoly(mid.x + tz * off * s, mid.z - tx * off * s, r.outline))?.name ?? '';
      const prof: ProfilePt[] = eff[w.id] ?? maxProfile(baseProfile(w, lv, p.levels), baseProfile(w, lv, p.levels));
      const hs = prof.map((q) => q.y - lv.elevation);
      const flat = hs.every((h) => Math.abs(h - hs[0]) < 1e-4);
      const top: ScheduleRow['top'] = flat ? 'flat' : prof.length === 2 ? 'raked' : prof.length === 3 && hs[1] > hs[0] && hs[1] > hs[2] ? 'gable' : 'profile';
      const seg = prof.findIndex((q, i) => i + 1 < prof.length && Math.abs(prof[i + 1].y - q.y) > 1e-4);
      const slope12 = seg >= 0 ? (Math.abs(prof[seg + 1].y - prof[seg].y) / Math.max(1e-9, prof[seg + 1].a - prof[seg].a)) * 12 : 0;
      const openings = Object.values(p.openings)
        .filter((o) => o.wallId === w.id)
        .sort((a, b) => a.offset - b.offset)
        .map((o) => `${o.kind} ${o.style} ${formatLength(o.width, units, 16)} x ${formatLength(o.height, units, 16)} at ${formatLength(o.offset, units, 16)}${o.sill > 0.001 ? `, sill ${formatLength(o.sill, units, 16)}` : ''}${o.arch ? ', arched' : ''}`);
      rows.push({ id: w.id, name: w.name ?? '', level: lv.name, kind: w.kind, roomLeft: roomAt(1), roomRight: roomAt(-1), start: w.start, end: w.end, length: L, thickness: w.thickness, heightStart: hs[0], heightEnd: hs[hs.length - 1], heightMax: Math.max(...hs), top, slope12, openings });
    }
  }
  return rows;
}

const q = (v: string) => `"${v.replace(/"/g, '""')}"`;

/** Wall schedule as CSV, lengths in feet and inches to 1/16", plan points in feet (x east, y north). */
export function wallScheduleCsv(p: Project): string {
  const f = (m: number) => formatLength(m, 'imperial', 16);
  const pt = (v: Vec2) => `${(-v.x / 0.3048).toFixed(3)}, ${(v.z / 0.3048).toFixed(3)}`;
  const head = ['Wall', 'Name', 'Level', 'Kind', 'Room left', 'Room right', 'Start (ft x, y)', 'End (ft x, y)', 'Length', 'Thickness', 'Height start', 'Height end', 'Height max', 'Top', 'Slope (x/12)', 'Openings'];
  const lines = [head.map(q).join(',')];
  for (const r of wallSchedule(p))
    lines.push([r.id, r.name, r.level, r.kind, r.roomLeft, r.roomRight, pt(r.start), pt(r.end), f(r.length), f(r.thickness), f(r.heightStart), f(r.heightEnd), f(r.heightMax), r.top, r.slope12 ? r.slope12.toFixed(2) : '', r.openings.join('; ')].map((v) => q(String(v))).join(','));
  return lines.join('\r\n') + '\r\n';
}
