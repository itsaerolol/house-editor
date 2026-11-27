import { describe, expect, it } from 'vitest';
import { createStarterProject } from '../src/model/starter';
import { wallSchedule, wallScheduleCsv } from '../src/io/schedule';
import { planSvg } from '../src/io/planSvg';
import { crc32, zipStore } from '../src/io/zip';

describe('exports', () => {
  const p = createStarterProject();
  it('wall schedule lists every wall with rooms on its sides', () => {
    const rows = wallSchedule(p);
    expect(rows).toHaveLength(Object.keys(p.walls).length);
    const csv = wallScheduleCsv(p);
    expect(csv.split('\r\n').length - 2).toBe(rows.length);
    // interior walls between two rooms name both
    expect(rows.some((r) => r.kind === 'interior' && r.roomLeft && r.roomRight)).toBe(true);
    expect(csv).toContain('"Length"');
  });
  it('plan SVG is drawn to scale in inches', () => {
    const r = planSvg(p, 'L1', 4);
    expect(r.svg.startsWith('<svg')).toBe(true);
    // the main floor spans about 119 ft: at 1/4" = 1 ft that is about 30 in plus margins
    expect(r.widthIn).toBeGreaterThan(29);
    expect(r.widthIn).toBeLessThan(36);
    expect(r.svg).toContain('Kitchen');
  });
  it('zip writer: known CRC and a valid end record', () => {
    expect(crc32(new TextEncoder().encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
    const z = zipStore([{ name: 'a.txt', data: new TextEncoder().encode('hi') }]);
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50);
  });
});

import { sceneOf } from './sceneOf';
import { exportDaeZip } from '../src/io/model3d';

describe('COLLADA export', () => {
  it('writes feet, Z up, one node per element, zipped', { timeout: 60000 }, async () => {
    const meshes = sceneOf(createStarterProject());
    const items = meshes.map((m, i) => ({ name: `el-${i}`, kind: 'wall', geometry: m.geometry, materials: m.material as import('three').Material[] }));
    const blob = await exportDaeZip(items, 'Starter');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('<unit name="foot" meter="0.3048"/>');
    expect(text).toContain('<up_axis>Z_UP</up_axis>');
    expect((text.match(/<node /g) ?? []).length).toBe(items.length);
    // the main floor sits 10 ft up: some vertex near z = 10
    expect(/ 10\.0000[0-9] /.test(text) || / 9\.9999[0-9] /.test(text)).toBe(true);
  });
});
