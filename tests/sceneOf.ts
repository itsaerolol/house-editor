import * as THREE from 'three';
import { acceleratedRaycast, computeBoundsTree } from 'three-mesh-bvh';
import { createStarterProject } from '../src/model/starter';
import type { Project } from '../src/model/types';
import { buildRoof, buildRoomCeiling, buildRoomFloor, buildSlab, buildStair, buildWall, type Built } from '../src/render/builders';
import { wallJoints } from '../src/geometry/wallJoints';
import { effectiveProfiles } from '../src/model/wallFill';
import { stairHoles } from '../src/model/stairs';
import { labelPoint } from '../src/geometry/rooms';
import { ceilingAt } from '../src/model/ceilings';
import { buildRoofV2, isRoofV2, projectRoofSolids } from '../src/render/roofBuilder';

(THREE.BufferGeometry.prototype as any).computeBoundsTree = computeBoundsTree;
(THREE.Mesh.prototype as any).raycast = acceleratedRaycast;

const GLASS = '__glass';
const DOOR = '__door';

/** Every architectural surface of the project as meshes whose material carries its id. */
export function sceneOf(p: Project): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  const add = (b: Built | null) => {
    if (!b) return;
    b.geometry.computeBoundsTree?.();
    const mats = b.materialIds.map((id) => Object.assign(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), { userData: { id } }));
    meshes.push(new THREE.Mesh(b.geometry, mats));
  };
  const joints = wallJoints(Object.values(p.walls), p.levels);
  const prof = effectiveProfiles(p);
  const ops = Object.values(p.openings);
  for (const w of Object.values(p.walls)) if (!w.hidden) add(buildWall(w, ops.filter((o) => o.wallId === w.id), p.levels[w.levelId], p.levels, joints[w.id], undefined, prof[w.id]));
  const holes = stairHoles(Object.values(p.stairs), p.levels);
  for (const s of Object.values(p.slabs)) if (!s.hidden) add(buildSlab(s, p.levels[s.levelId], holes[s.levelId] ?? []));
  for (const r of Object.values(p.rooms)) {
    if (r.hidden) continue;
    add(buildRoomFloor(r, p.levels[r.levelId], holes[r.levelId] ?? []));
    add(buildRoomCeiling(r, p.levels[r.levelId], p.levels));
  }
  for (const s of Object.values(p.stairs)) add(buildStair(s, p.levels));
  const set = projectRoofSolids(p);
  for (const r of Object.values(p.roofs)) {
    if (r.hidden) continue;
    if (isRoofV2(r)) add(buildRoofV2(r, set.ids.indexOf(r.id), set.solids, r.dormerOf ? set.solids[set.ids.indexOf(r.dormerOf)] : null));
    else add(buildRoof(r, p.levels[r.levelId], p.levels, Object.values(p.walls)));
  }
  // windows and closed doors as thin panes in the wall plane
  for (const o of ops) {
    const w = p.walls[o.wallId];
    if (!w || o.hidden) continue;
    if (o.kind === 'door' && (o.open || o.style === 'cased')) continue;
    const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
    const tx = (w.end.x - w.start.x) / L;
    const tz = (w.end.z - w.start.z) / L;
    const y0 = p.levels[w.levelId].elevation + o.sill;
    const pt = (a: number, y: number) => new THREE.Vector3(w.start.x + tx * a, y, w.start.z + tz * a);
    const g = new THREE.BufferGeometry().setFromPoints([pt(o.offset, y0), pt(o.offset + o.width, y0), pt(o.offset + o.width, y0 + o.height), pt(o.offset, y0), pt(o.offset + o.width, y0 + o.height), pt(o.offset, y0 + o.height)]);
    g.addGroup(0, 6, 0);
    add({ geometry: g, materialIds: [o.kind === 'window' ? GLASS : DOOR] });
  }
  return meshes;
}

function fibonacci(n: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    out.push(new THREE.Vector3(Math.cos(ga * i) * r, y, Math.sin(ga * i) * r));
  }
  return out;
}

export interface RayFailure {
  room: string;
  why: 'sky' | 'exterior' | 'backface';
  material?: string;
  at?: [number, number, number];
}

/** Cast rays from inside every room; collect hits that show the outside from the inside. */
export function interiorRayCheck(p: Project, rays = 160, exteriorIds: string[] = []): RayFailure[] {
  const meshes = sceneOf(p);
  const rc = new THREE.Raycaster();
  rc.firstHitOnly = true;
  const dirs = fibonacci(rays);
  const bad: RayFailure[] = [];
  const kindOf = (id: string) => (id === GLASS || id === DOOR ? id : p.materials[id]?.kind ?? 'unknown');
  for (const r of Object.values(p.rooms)) {
    if (r.hidden || !r.hasFloor || !r.showCeiling || r.outline.length < 3) continue;
    const lv = p.levels[r.levelId];
    const c = labelPoint(r.outline);
    const top = ceilingAt(r, lv, p.levels, c);
    const origin = new THREE.Vector3(c.x, Math.min(lv.elevation + 1.5, (lv.elevation + top) / 2), c.z);
    for (const d of dirs) {
      rc.set(origin, d);
      const hit = rc.intersectObjects(meshes, false)[0];
      if (!hit) {
        bad.push({ room: r.name, why: 'sky' });
        continue;
      }
      const mesh = hit.object as THREE.Mesh;
      const mat = (mesh.material as THREE.Material[])[hit.face!.materialIndex];
      const id = (mat.userData as { id: string }).id;
      const kind = kindOf(id);
      if (kind === GLASS) continue;
      if (kind === 'roof' || kind === 'siding' || exteriorIds.includes(id)) {
        bad.push({ room: r.name, why: 'exterior', material: id, at: [hit.point.x, hit.point.y, hit.point.z].map((v) => +v.toFixed(2)) as [number, number, number] });
        continue;
      }
      // seeing the back of a face means the ray slipped through a gap
      const n = hit.face!.normal.clone().transformDirection(mesh.matrixWorld);
      if (n.dot(d) > 1e-3 && kind !== DOOR) bad.push({ room: r.name, why: 'backface', material: id, at: [hit.point.x, hit.point.y, hit.point.z].map((v) => +v.toFixed(2)) as [number, number, number] });
    }
  }
  return bad;
}

/**
 * Look at the house from all four sides with level rays between two heights (world metres). Returns every first
 * hit that is not one of the `allowed` materials or glass: an inside surface showing through a gap in the roofs.
 */
export function outsideScan(p: Project, y0: number, y1: number, box: { x0: number; x1: number; z0: number; z1: number }, allowed: string[], step = 0.27): { side: string; material: string; at: [number, number, number] }[] {
  const meshes = sceneOf(p);
  const rc = new THREE.Raycaster();
  rc.firstHitOnly = true;
  const bad: { side: string; material: string; at: [number, number, number] }[] = [];
  const far = 60;
  const shoot = (side: string, o: THREE.Vector3, d: THREE.Vector3) => {
    rc.set(o, d);
    const hit = rc.intersectObjects(meshes, false)[0];
    if (!hit) return;
    const mesh = hit.object as THREE.Mesh;
    const id = ((mesh.material as THREE.Material[])[hit.face!.materialIndex].userData as { id: string }).id;
    if (id === GLASS || id === DOOR || allowed.includes(id)) return;
    bad.push({ side, material: id, at: [hit.point.x, hit.point.y, hit.point.z].map((v) => +v.toFixed(2)) as [number, number, number] });
  };
  for (let y = y0; y < y1; y += step) {
    for (let x = box.x0 + 0.021; x < box.x1; x += step) {
      shoot('-z', new THREE.Vector3(x, y, box.z0 - far), new THREE.Vector3(0, 0, 1));
      shoot('+z', new THREE.Vector3(x, y, box.z1 + far), new THREE.Vector3(0, 0, -1));
    }
    for (let z = box.z0 + 0.021; z < box.z1; z += step) {
      shoot('-x', new THREE.Vector3(box.x0 - far, y, z), new THREE.Vector3(1, 0, 0));
      shoot('+x', new THREE.Vector3(box.x1 + far, y, z), new THREE.Vector3(-1, 0, 0));
    }
  }
  return bad;
}
