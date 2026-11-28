import brickFarmhouse from '../../reference/brick-farmhouse.json?raw';
import { parseProject } from '../model/serialize';
import type { Project } from '../model/types';
import { hasProject, putProject } from './library';

/* Houses that ship with the app. Each is added to the saved-houses list once per device:
 * after that it belongs to the person, so edits are kept and a deleted house stays deleted. */

export const INCLUDED = [{ id: 'brick-farmhouse', json: brickFarmhouse }];
const SEEN_KEY = 'farmhouse-editor.included.v1';

/** The shipped houses this device has not been given yet. */
export const notYetGiven = (seen: string[]) => INCLUDED.filter((h) => !seen.includes(h.id));

function readSeen(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function addIncludedHouses(defaults: (p: Project) => Project): Promise<void> {
  const seen = readSeen();
  for (const house of notYetGiven(seen)) {
    if (!(await hasProject(house.id))) {
      const r = parseProject(house.json);
      if (!r.ok) continue;
      await putProject(defaults({ ...r.project, id: house.id }));
    }
    seen.push(house.id);
  }
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    /* storage unavailable: the library check above still stops a second copy */
  }
}
