import { describe, expect, it } from 'vitest';
import { INCLUDED, notYetGiven } from '../src/store/included';
import { parseProject } from '../src/model/serialize';
import { buildReference } from './reference/buildReference';

describe('houses that ship with the app', () => {
  const house = INCLUDED[0];
  const r = parseProject(house.json);

  it('the Brick Farmhouse opens', () => {
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.name).toBe('Brick Farmhouse');
    expect(r.project.id).toBe(house.id);
  });

  it('is not stale: it matches what the editor builds today', () => {
    if (!r.ok) throw new Error('does not open');
    const built = buildReference().project;
    const shape = (p: typeof built) => ({
      walls: Object.keys(p.walls).length,
      openings: Object.keys(p.openings).length,
      roofs: Object.keys(p.roofs).length,
      rooms: Object.values(p.rooms).map((x) => x.name).sort(),
    });
    expect(shape(r.project)).toEqual(shape(built));
  }, 60000);

  it('is given once: a house already given is not added again', () => {
    expect(notYetGiven([])).toHaveLength(INCLUDED.length);
    expect(notYetGiven([house.id])).toEqual(INCLUDED.slice(1));
  });
});
