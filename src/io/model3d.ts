import * as THREE from 'three';

/**
 * 3D exports of what the editor shows: every architecture and furniture mesh (they carry an entity tag),
 * one node per element so furniture stays separate. COLLADA is in feet with Z up for SketchUp, with its textures
 * zipped alongside; GLB keeps the editor's meters and Y up (glTF convention).
 */

export interface ExportItem {
  name: string;
  kind: string;
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
}

/** World-space copies of every tagged mesh in the scene. */
export function collectExportItems(scene: THREE.Object3D): ExportItem[] {
  scene.updateMatrixWorld(true);
  const out: ExportItem[] = [];
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    const ent = (m.userData as { entity?: { kind: string; id: string } }).entity ?? (m.parent?.userData as { entity?: { kind: string; id: string } } | undefined)?.entity;
    if (!m.isMesh || !ent || !m.visible) return;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (!g.groups.length) g.addGroup(0, g.index ? g.index.count : g.getAttribute('position').count, 0);
    out.push({ name: `${ent.kind}-${ent.id}`, kind: ent.kind, geometry: g, materials: mats });
  });
  return out;
}

export async function exportGlb(items: ExportItem[]): Promise<Blob> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const root = new THREE.Group();
  root.name = 'house';
  for (const it of items) {
    const mesh = new THREE.Mesh(it.geometry, it.materials.map((m) => {
      const c = (m as THREE.MeshStandardMaterial).clone();
      // the editor's depth-bias and vertex-colour tricks do not belong in a model file
      c.polygonOffset = false;
      return c;
    }));
    mesh.name = it.name;
    root.add(mesh);
  }
  const data = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true });
  return new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' });
}

const FT = 0.3048;

/** Texture images as PNG bytes, keyed by a file name, for every material that has a map. */
async function texturePngs(items: ExportItem[]): Promise<Map<THREE.Texture, { file: string; data: Uint8Array }>> {
  const out = new Map<THREE.Texture, { file: string; data: Uint8Array }>();
  let k = 0;
  for (const it of items)
    for (const m of it.materials) {
      const tex = (m as THREE.MeshStandardMaterial).map;
      if (!tex || out.has(tex) || !tex.image) continue;
      const img = tex.image as CanvasImageSource & { width: number; height: number };
      const c = document.createElement('canvas');
      c.width = img.width || 512;
      c.height = img.height || 512;
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
      out.set(tex, { file: `textures/tex${++k}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
    }
  return out;
}

const fmt = (v: number) => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(5));

/**
 * COLLADA 1.4.1, feet, Z up. World (x, y, z) in meters maps to (east, north, up) = (-x, z, y) / ft, a proper rotation,
 * so faces keep their winding. Each element is its own node; materials are Lambert with colour and texture.
 */
export async function exportDaeZip(items: ExportItem[], title: string): Promise<Blob> {
  const { zipStore } = await import('./zip');
  const texs = await texturePngs(items);
  const matIds = new Map<THREE.Material, string>();
  const lib: string[] = [];
  const effects: string[] = [];
  const images: string[] = [];
  for (const [tex, t] of texs) images.push(`<image id="img${images.length}" name="${t.file}"><init_from>${t.file}</init_from></image>`), ((tex.userData as { daeImg?: string }).daeImg = `img${images.length - 1}`);
  const matId = (m: THREE.Material) => {
    let id = matIds.get(m);
    if (id) return id;
    id = `mat${matIds.size}`;
    matIds.set(m, id);
    const sm = m as THREE.MeshStandardMaterial;
    const c = sm.color ?? new THREE.Color(0.8, 0.8, 0.8);
    const tex = sm.map && texs.get(sm.map);
    const img = sm.map ? (sm.map.userData as { daeImg?: string }).daeImg : undefined;
    const diffuse = tex && img
      ? `<newparam sid="${id}-surf"><surface type="2D"><init_from>${img}</init_from></surface></newparam><newparam sid="${id}-samp"><sampler2D><source>${id}-surf</source></sampler2D></newparam><technique sid="common"><lambert><diffuse><texture texture="${id}-samp" texcoord="UVMap"/></diffuse></lambert></technique>`
      : `<technique sid="common"><lambert><diffuse><color>${fmt(c.r)} ${fmt(c.g)} ${fmt(c.b)} 1</color></diffuse>${sm.transparent && sm.opacity < 1 ? `<transparency><float>${fmt(sm.opacity)}</float></transparency>` : ''}</lambert></technique>`;
    effects.push(`<effect id="${id}-fx"><profile_COMMON>${diffuse}</profile_COMMON></effect>`);
    lib.push(`<material id="${id}" name="${(m.name || id).replace(/[<&"]/g, '')}"><instance_effect url="#${id}-fx"/></material>`);
    return id;
  };
  const geoms: string[] = [];
  const nodes: string[] = [];
  items.forEach((it, gi) => {
    const g = it.geometry.index ? it.geometry : it.geometry.toNonIndexed();
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const P: string[] = [];
    const N: string[] = [];
    const T: string[] = [];
    for (let i = 0; i < pos.count; i++) {
      P.push(`${fmt(-pos.getX(i) / FT)} ${fmt(pos.getZ(i) / FT)} ${fmt(pos.getY(i) / FT)}`);
      if (nor) N.push(`${fmt(-nor.getX(i))} ${fmt(nor.getZ(i))} ${fmt(nor.getY(i))}`);
      if (uv) T.push(`${fmt(uv.getX(i))} ${fmt(uv.getY(i))}`);
    }
    const idx = g.index;
    const tris: string[] = [];
    const binds: string[] = [];
    for (const grp of g.groups) {
      const m = it.materials[grp.materialIndex ?? 0] ?? it.materials[0];
      const mid = matId(m);
      const ps: string[] = [];
      for (let k = grp.start; k < grp.start + grp.count; k++) {
        const v = idx ? idx.getX(k) : k;
        ps.push(nor && uv ? `${v} ${v} ${v}` : nor ? `${v} ${v}` : `${v}`);
      }
      tris.push(`<triangles material="${mid}" count="${Math.floor(grp.count / 3)}"><input semantic="VERTEX" source="#g${gi}-v" offset="0"/>${nor ? `<input semantic="NORMAL" source="#g${gi}-n" offset="1"/>` : ''}${uv ? `<input semantic="TEXCOORD" source="#g${gi}-t" offset="${nor ? 2 : 1}" set="0"/>` : ''}<p>${ps.join(' ')}</p></triangles>`);
      binds.push(`<instance_material symbol="${mid}" target="#${mid}"><bind_vertex_input semantic="UVMap" input_semantic="TEXCOORD" input_set="0"/></instance_material>`);
    }
    const src = (id: string, data: string[], stride: number, names: string[]) =>
      `<source id="${id}"><float_array id="${id}-a" count="${data.length * stride}">${data.join(' ')}</float_array><technique_common><accessor source="#${id}-a" count="${data.length}" stride="${stride}">${names.map((x) => `<param name="${x}" type="float"/>`).join('')}</accessor></technique_common></source>`;
    geoms.push(`<geometry id="g${gi}" name="${it.name}"><mesh>${src(`g${gi}-p`, P, 3, ['X', 'Y', 'Z'])}${nor ? src(`g${gi}-n`, N, 3, ['X', 'Y', 'Z']) : ''}${uv ? src(`g${gi}-t`, T, 2, ['S', 'T']) : ''}<vertices id="g${gi}-v"><input semantic="POSITION" source="#g${gi}-p"/></vertices>${tris.join('')}</mesh></geometry>`);
    nodes.push(`<node id="n${gi}" name="${it.name}" type="NODE"><instance_geometry url="#g${gi}"><bind_material><technique_common>${[...new Set(binds)].join('')}</technique_common></bind_material></instance_geometry></node>`);
  });
  const dae = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><contributor><authoring_tool>House Editor</authoring_tool></contributor><unit name="foot" meter="0.3048"/><up_axis>Z_UP</up_axis></asset>
<library_images>${images.join('')}</library_images><library_effects>${effects.join('')}</library_effects><library_materials>${lib.join('')}</library_materials>
<library_geometries>${geoms.join('')}</library_geometries>
<library_visual_scenes><visual_scene id="scene" name="${title.replace(/[<&"]/g, '')}">${nodes.join('')}</visual_scene></library_visual_scenes><scene><instance_visual_scene url="#scene"/></scene></COLLADA>`;
  const enc = new TextEncoder();
  const zip = zipStore([{ name: 'house.dae', data: enc.encode(dae) }, ...[...texs.values()].map((t) => ({ name: t.file, data: t.data }))]);
  return new Blob([new Uint8Array(zip)], { type: "application/zip" });
}
