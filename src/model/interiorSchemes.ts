import type { Project } from './types';
import { sideFacingRoom } from './selectHelpers';

/**
 * Interior schemes: one tap repaints every room's walls, floors and ceilings by room kind.
 * Baths and laundries keep tile, garages and utility rooms keep concrete, and outside faces are never touched.
 */
export interface InteriorScheme {
  id: string;
  name: string;
  blurb: string;
  swatches: string[];
  wall: string;
  accent: string;
  floor: string;
  wetFloor: string;
  wetWall: string;
  bedroomFloor: string;
  ceiling: string;
}

export const INTERIOR_SCHEMES: InteriorScheme[] = [
  { id: 'moody', name: 'Moody', blurb: 'Charcoal walls, smoked oak, dark ceilings', swatches: ['#3a3b3d', '#7a5a3f', '#2f4a3d'], wall: 'paint-warm-charcoal', accent: 'paint-deep-green', floor: 'oak-smoked', wetFloor: 'tile-slate', wetWall: 'tile-slate', bedroomFloor: 'carpet-grey', ceiling: 'ceiling-dark' },
  { id: 'light', name: 'Light and warm', blurb: 'Cream walls, natural oak, white ceilings', swatches: ['#e9e1d2', '#b9935f', '#f4f1ea'], wall: 'paint-cream', accent: 'paint-clay', floor: 'oak-natural', wetFloor: 'tile-cream', wetWall: 'tile-cream', bedroomFloor: 'oak-natural', ceiling: 'painted-white' },
  { id: 'classic', name: 'Classic', blurb: 'Navy and clay, walnut floors, wood ceilings', swatches: ['#2d3a52', '#a0674a', '#5a3b28'], wall: 'paint-clay', accent: 'paint-navy', floor: 'walnut', wetFloor: 'tile-slate', wetWall: 'tile-cream', bedroomFloor: 'carpet-grey', ceiling: 'ceiling-wood' },
];

const WET = /bath|laundry|powder|mud/i;
const UTILITY = /garage|utility|mechanical|storage/i;
const BED = /bed|closet/i;
const ACCENT = /office|dining|den|library/i;
const KEEP = new Set(['siding-black', 'stone-dark', 'brick-red', 'brick-white', 'brick-black', 'limestone-cream']);

export function applyInteriorScheme(d: Project, id: string): void {
  const sc = INTERIOR_SCHEMES.find((s) => s.id === id);
  if (!sc) return;
  for (const r of Object.values(d.rooms)) {
    const label = `${r.kind} ${r.name}`;
    if (UTILITY.test(label)) continue;
    const wet = WET.test(label);
    if (r.hasFloor) r.floorMaterialId = wet ? sc.wetFloor : BED.test(label) ? sc.bedroomFloor : sc.floor;
    r.ceilingMaterialId = sc.ceiling;
    const paint = wet ? sc.wetWall : ACCENT.test(label) ? sc.accent : sc.wall;
    for (const w of Object.values(d.walls)) {
      if (w.levelId !== r.levelId || w.kind === 'rail' || w.kind === 'divider') continue;
      const side = sideFacingRoom(w, r);
      if (side === 1 && !KEEP.has(w.finishA)) w.finishA = paint;
      if (side === -1 && !KEEP.has(w.finishB)) w.finishB = paint;
    }
  }
}
