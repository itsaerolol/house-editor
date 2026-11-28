import type { Id, Project } from './types';
import { ceilingFill, type RoofUnderside } from './ceilings';
import { baseProfile, maxProfile, type ProfilePt } from './wallProfile';

/**
 * Wall tops after filling up to shaped ceilings: walls around a vaulted room grow into gable ends on their own.
 * Only walls that actually change appear in the result.
 */
export function effectiveProfiles(p: Pick<Project, 'walls' | 'rooms' | 'levels'>, roof?: RoofUnderside): Record<Id, ProfilePt[]> {
  const out: Record<Id, ProfilePt[]> = {};
  const shaped = Object.values(p.rooms).filter((r) => r.ceiling);
  if (!shaped.length) return out;
  for (const w of Object.values(p.walls)) {
    if (w.kind === 'rail' || w.kind === 'divider') continue;
    const level = p.levels[w.levelId];
    if (!level) continue;
    const rooms = shaped.filter((r) => r.levelId === w.levelId);
    if (!rooms.length) continue;
    const fill = ceilingFill(w, rooms, level, p.levels, roof);
    if (!fill) continue;
    const base = baseProfile(w, level, p.levels);
    const eff = maxProfile(base, fill);
    if (eff.some((q, i) => Math.abs(q.y - (base[i]?.y ?? -1)) > 1e-6) || eff.length !== base.length) out[w.id] = eff;
  }
  return out;
}
