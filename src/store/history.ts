import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import type { Project } from '../model/types';

enablePatches();

export interface HistoryEntry {
  label: string;
  patches: Patch[];
  inverse: Patch[];
  key?: string;
  time: number;
}

export interface HistoryState {
  project: Project;
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const COALESCE_MS = 900;
export const MAX_HISTORY = 200;

export interface CommitOptions {
  /** consecutive commits with the same key inside COALESCE_MS merge into one undo step.
   *  Keys starting with 'g:' identify one pointer gesture and merge with no time limit. */
  key?: string;
  now?: number;
}

/**
 * Apply `recipe` as one reversible command. Starting a new command clears the redo branch.
 * Returns the same state object when the recipe changed nothing.
 */
export function commit(
  state: HistoryState,
  label: string,
  recipe: (draft: Project) => void,
  opts: CommitOptions = {},
): HistoryState {
  const [next, patches, inverse] = produceWithPatches(state.project, recipe);
  if (patches.length === 0) return state;
  const now = opts.now ?? Date.now();
  const last = state.past[state.past.length - 1];
  if (opts.key && last && last.key === opts.key && (opts.key.startsWith('g:') || now - last.time < COALESCE_MS) && state.future.length === 0) {
    const merged: HistoryEntry = {
      label: last.label,
      key: last.key,
      time: now,
      patches: [...last.patches, ...patches],
      inverse: [...inverse, ...last.inverse],
    };
    return { project: next, past: [...state.past.slice(0, -1), merged], future: [] };
  }
  const entry: HistoryEntry = { label, patches, inverse, key: opts.key, time: now };
  const past = [...state.past, entry];
  if (past.length > MAX_HISTORY) past.shift();
  return { project: next, past, future: [] };
}

export function undo(state: HistoryState): HistoryState {
  const entry = state.past[state.past.length - 1];
  if (!entry) return state;
  return {
    project: applyPatches(state.project, entry.inverse),
    past: state.past.slice(0, -1),
    future: [entry, ...state.future],
  };
}

export function redo(state: HistoryState): HistoryState {
  const entry = state.future[0];
  if (!entry) return state;
  return {
    project: applyPatches(state.project, entry.patches),
    past: [...state.past, { ...entry, time: 0 }],
    future: state.future.slice(1),
  };
}

export const canUndo = (s: HistoryState) => s.past.length > 0;
export const canRedo = (s: HistoryState) => s.future.length > 0;

/** Cheap content fingerprint of a project, ignoring view settings (they change without history entries). */
export function projectFingerprint(p: Project): string {
  const json = canonical({ ...p, view: null });
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return `${json.length.toString(36)}-${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

/** Entries restored from storage: drop gesture keys so a new gesture never merges into an old step. */
export function reviveEntries(list: unknown[]): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const r = e as Partial<HistoryEntry>;
    if (typeof r.label !== 'string' || !Array.isArray(r.patches) || !Array.isArray(r.inverse)) continue;
    out.push({ label: r.label, patches: r.patches, inverse: r.inverse, time: 0 });
  }
  return out;
}

/** JSON with sorted keys, so the same content always gives the same text whatever order keys were written in. */
function canonical(v: unknown): string {
  // numbers to 0.1 micrometre: a save in feet and a load back in meters must give the same fingerprint
  if (typeof v === 'number') return JSON.stringify(Math.round(v * 1e7) / 1e7);
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
}
