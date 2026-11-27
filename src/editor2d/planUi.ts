import { create } from 'zustand';
import type { Vec2 } from '../model/types';

/** Transient 2D plan UI state (not saved, not in undo). */
interface PlanUi {
  underlayPanel: boolean;
  /** drags move the underlay instead of panning */
  underlayMove: boolean;
  /** calibration points picked on the underlay */
  calib: { a?: Vec2; b?: Vec2 };
}

export const usePlanUi = create<PlanUi>(() => ({ underlayPanel: false, underlayMove: false, calib: {} }));

/** Centre of the 2D view in world meters, kept current by the plan (new underlays land here). */
export const planView = { center: { x: 0, z: 0 } as Vec2 };

/** Trace images are drawn at 40 px per foot by default; calibration fixes anything else. */
export const DEFAULT_UNDERLAY_SCALE = 0.3048 / 40;

/** Read an image file into a data URL, downscaling very large images so the house file stays reasonable. */
export async function loadImageFile(file: File, maxSide = 4096): Promise<{ src: string; pxW: number; pxH: number; shrink: number }> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('That file is not an image this browser can open'));
    i.src = url;
  });
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const big = Math.max(w, h);
  if (big <= maxSide && url.length < 6_000_000 && /^data:image\/(png|jpeg|webp);base64,/.test(url)) return { src: url, pxW: w, pxH: h, shrink: 1 };
  const s = Math.min(1, maxSide / big);
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return { src: c.toDataURL('image/jpeg', 0.88), pxW: c.width, pxH: c.height, shrink: c.width / w };
}

/**
 * New scale and centre after calibrating: the line a-b on the underlay should be `real` meters long.
 * Point `a` stays put; everything else scales around it.
 */
export function calibrate(u: { scale: number; center: Vec2 }, a: Vec2, b: Vec2, real: number): { scale: number; center: Vec2 } | null {
  const measured = Math.hypot(b.x - a.x, b.z - a.z);
  if (measured < 1e-6 || !(real > 0)) return null;
  const r = real / measured;
  return { scale: u.scale * r, center: { x: a.x + (u.center.x - a.x) * r, z: a.z + (u.center.z - a.z) * r } };
}
