import type { Door, Id, Project, Vec2 } from '../model/types';
import { buildGraph, splitAtCrossings, wallOutlines } from '../geometry/wallGraph';
import { detectRooms, labelPoint, orientedDims } from '../geometry/rooms';
import { exteriorChains } from '../editor2d/dims';
import { openingOutside, swingDirection } from '../model/openingSide';
import { formatArea, formatLength } from '../model/units';
import { pointInPolygon, polygonArea } from '../model/geometry2d';

/**
 * A printable floor plan of one level as SVG, drawn in paper inches at `ftPerInch` (4 = 1/4" = 1').
 * North is up, east is right (the editor's plan orientation). Includes walls, openings with swings,
 * room names, areas and inside sizes, outside dimension strings and a title line.
 */
export function planSvg(p: Project, levelId: Id, ftPerInch = 4, units: 'imperial' | 'metric' = p.view.units): { svg: string; widthIn: number; heightIn: number } {
  const FT = 0.3048;
  const walls = Object.values(p.walls).filter((w) => w.levelId === levelId && !w.hidden);
  const dividers = walls.filter((w) => w.kind === 'divider');
  const pieces = splitAtCrossings(walls.filter((w) => w.kind !== 'divider').map((w) => ({ id: w.id, a: w.start, b: w.end, t: w.thickness })));
  const segs = pieces.map((x) => ({ id: x.id, a: x.a, b: x.b, t: x.t }));
  const outlines = wallOutlines(segs, buildGraph(segs));
  // paper coordinates: inches, east right, north up
  const X = (q: Vec2) => -q.x / FT / ftPerInch;
  const Y = (q: Vec2) => -q.z / FT / ftPerInch;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const poly of Object.values(outlines)) for (const q of poly) {
    minX = Math.min(minX, X(q)); maxX = Math.max(maxX, X(q));
    minY = Math.min(minY, Y(q)); maxY = Math.max(maxY, Y(q));
  }
  if (!Number.isFinite(minX)) (minX = 0), (maxX = 4), (minY = 0), (maxY = 3);
  const margin = 1.2;
  const vx = minX - margin;
  const vy = minY - margin;
  const W = maxX - minX + 2 * margin;
  const H = maxY - minY + 2 * margin + 0.5;
  const fmt = (m: number) => formatLength(m, units, 16);
  const n = (v: number) => v.toFixed(4);
  const poly = (pts: Vec2[], close = true) => 'M' + pts.map((q) => `${n(X(q))} ${n(Y(q))}`).join('L') + (close ? 'Z' : '');
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${n(W)}in" height="${n(H)}in" viewBox="${n(vx)} ${n(vy)} ${n(W)} ${n(H)}" font-family="Helvetica, Arial, sans-serif">`);
  out.push(`<rect x="${n(vx)}" y="${n(vy)}" width="${n(W)}" height="${n(H)}" fill="#fff"/>`);
  // rooms
  const detected = detectRooms(walls.filter((w) => w.kind !== 'rail').map((w) => ({ id: w.id, a: w.start, b: w.end, t: w.thickness })));
  for (const r of Object.values(p.rooms).filter((x) => x.levelId === levelId && !x.hidden)) out.push(`<path d="${poly(r.outline)}" fill="#f6f3ee" stroke="none"/>`);
  // walls
  for (const x of pieces) {
    const w = p.walls[x.parentId];
    out.push(`<path d="${poly(outlines[x.id] ?? [])}" fill="${w?.kind === 'rail' ? '#888' : '#222'}" stroke="#222" stroke-width="0.004"/>`);
  }
  // room dividers: a light dashed line
  for (const w of dividers) out.push(`<path d="${poly([w.start, w.end], false)}" fill="none" stroke="#999" stroke-width="0.012" stroke-dasharray="0.06 0.05"/>`);
  // openings
  const roomPolys = Object.values(p.rooms).filter((x) => x.levelId === levelId).map((x) => x.outline);
  for (const o of Object.values(p.openings)) {
    const w = p.walls[o.wallId];
    if (!w || w.levelId !== levelId || o.hidden) continue;
    const L = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z) || 1;
    const u = { x: (w.end.x - w.start.x) / L, z: (w.end.z - w.start.z) / L };
    const nn = { x: -u.z, z: u.x };
    const h = w.thickness / 2 + 0.005;
    const at = (s: number, c: number): Vec2 => ({ x: w.start.x + u.x * s + nn.x * c, z: w.start.z + u.z * s + nn.z * c });
    const s0 = o.offset;
    const s1 = o.offset + o.width;
    out.push(`<path d="${poly([at(s0, -h), at(s1, -h), at(s1, h), at(s0, h)])}" fill="#fff" stroke="#222" stroke-width="0.008"/>`);
    if (o.kind === 'window') {
      out.push(`<path d="${poly([at(s0, 0), at(s1, 0)], false)}" stroke="#222" stroke-width="0.008" fill="none"/>`);
      continue;
    }
    const d = o as Door;
    if (d.style !== 'single' && d.style !== 'double') continue;
    const sw = swingDirection(w, openingOutside(o, w, roomPolys));
    const leaf = (hs: number, width: number, dir: 1 | -1) => {
      const pivot = { x: w.start.x + u.x * hs + sw.x * (w.thickness / 2), z: w.start.z + u.z * hs + sw.z * (w.thickness / 2) };
      const open = { x: pivot.x + sw.x * width, z: pivot.z + sw.z * width };
      const shut = { x: pivot.x + u.x * width * dir, z: pivot.z + u.z * width * dir };
      const r = width / FT / ftPerInch;
      const cr = (X(open) - X(pivot)) * (Y(shut) - Y(pivot)) - (Y(open) - Y(pivot)) * (X(shut) - X(pivot));
      out.push(`<path d="${poly([pivot, open], false)}" stroke="#222" stroke-width="0.01" fill="none"/>`);
      out.push(`<path d="M${n(X(open))} ${n(Y(open))}A${n(r)} ${n(r)} 0 0 ${cr > 0 ? 1 : 0} ${n(X(shut))} ${n(Y(shut))}" stroke="#666" stroke-width="0.006" stroke-dasharray="0.04 0.03" fill="none"/>`);
    };
    if (d.style === 'single') d.hinge === 'start' ? leaf(s0, o.width, 1) : leaf(s1, o.width, -1);
    else leaf(s0, o.width / 2, 1), leaf(s1, o.width / 2, -1);
  }
  // room labels
  for (const r of Object.values(p.rooms).filter((x) => x.levelId === levelId && !x.hidden)) {
    const det = detected.find((x) => pointInPolygon(x.labelAt, r.outline));
    const lp = det?.labelAt ?? labelPoint(r.outline);
    const area = det?.area ?? polygonArea(r.outline);
    const dims = det?.dims ?? orientedDims(r.outline);
    if (Math.sqrt(area) / FT / ftPerInch < 0.5) continue;
    const x = n(X(lp));
    const y = Y(lp);
    out.push(`<text x="${x}" y="${n(y - 0.03)}" font-size="0.12" font-weight="700" text-anchor="middle" fill="#222">${esc(r.name)}</text>`);
    out.push(`<text x="${x}" y="${n(y + 0.12)}" font-size="0.1" text-anchor="middle" fill="#555">${esc(formatArea(area, units))} · ${esc(fmt(dims.width))} x ${esc(fmt(dims.depth))}</text>`);
  }
  // outside dimension strings
  const ext = new Set(walls.filter((w) => w.kind === 'exterior').map((w) => w.id));
  const chainPieces = ext.size ? pieces.filter((x) => ext.has(x.parentId)) : pieces;
  for (const c of exteriorChains(chainPieces, outlines)) {
    const horiz = c.side === 'zmin' || c.side === 'zmax';
    const sign = c.side === 'zmin' || c.side === 'xmin' ? -1 : 1;
    for (const [off, ticks] of [[0.35, c.ticks], [0.65, [c.ticks[0], c.ticks[c.ticks.length - 1]]]] as const) {
      if (off === 0.65 && c.ticks.length <= 2) continue;
      const across = c.edge + sign * off * ftPerInch * FT;
      const pt = (along: number): Vec2 => (horiz ? { x: along, z: across } : { x: across, z: along });
      for (let i = 0; i + 1 < ticks.length; i++) {
        const a = pt(ticks[i]);
        const b = pt(ticks[i + 1]);
        out.push(`<path d="${poly([a, b], false)}" stroke="#444" stroke-width="0.006" fill="none"/>`);
        for (const q of [a, b]) out.push(`<circle cx="${n(X(q))}" cy="${n(Y(q))}" r="0.015" fill="#444"/>`);
        const mx = (X(a) + X(b)) / 2;
        const my = (Y(a) + Y(b)) / 2;
        const rot = horiz ? 0 : -90;
        out.push(`<text transform="translate(${n(mx)} ${n(my)}) rotate(${rot})" y="-0.04" font-size="0.09" text-anchor="middle" fill="#333">${esc(fmt(Math.abs(ticks[i + 1] - ticks[i])))}</text>`);
      }
    }
  }
  const lvName = p.levels[levelId]?.name ?? levelId;
  const scaleLabel = units === 'imperial' ? `1/${ftPerInch}" = 1'` : `1:${Math.round(ftPerInch * 12)}`;
  out.push(`<text x="${n(vx + 0.3)}" y="${n(vy + H - 0.25)}" font-size="0.14" fill="#222"><tspan font-weight="700">${esc(p.name)}</tspan> · ${esc(lvName)} · ${esc(scaleLabel)}</text>`);
  // north arrow
  out.push(`<g transform="translate(${n(vx + W - 0.5)} ${n(vy + H - 0.45)})"><path d="M0 -0.22L0.08 0.06L0 0L-0.08 0.06Z" fill="#222"/><text y="0.2" font-size="0.1" text-anchor="middle" fill="#222">N</text></g>`);
  out.push('</svg>');
  return { svg: out.join(''), widthIn: W, heightIn: H };
}

/** Rasterise an SVG string to a PNG blob at `dpi`. */
export async function svgToPng(svg: string, widthIn: number, heightIn: number, dpi = 150): Promise<Blob> {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error('Could not draw the plan'));
    img.src = url;
  });
  const c = document.createElement('canvas');
  c.width = Math.round(widthIn * dpi);
  c.height = Math.round(heightIn * dpi);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
}

/** Open the plan in a print window: the browser's print dialog saves it as a PDF at true scale. */
export function printPlan(svg: string, widthIn: number, heightIn: number, title: string) {
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/</g, '')}</title><style>@page{size:${widthIn.toFixed(2)}in ${heightIn.toFixed(2)}in;margin:0}html,body{margin:0}svg{display:block}</style></head><body>${svg}<script>window.onload=()=>setTimeout(()=>window.print(),200)<\/script></body></html>`);
  win.document.close();
  return true;
}
