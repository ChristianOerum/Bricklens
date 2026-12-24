import type { SoupMesh } from '../engine/types.ts';
import { buildShape, expected, suspects, type View } from './carve.ts';
import { detect, shrink, type Pixels } from './detect.ts';
import { balance, likelihood, outline, type Stroke } from './mask.ts';
import { centre, resized, solveCameras, type Camera, type Shot } from './solve.ts';

/** Outlines are traced on a copy this many pixels wide. */
export const SMALL = 960;
/** Fewest photos that can give a usable shape. */
export const MIN_PHOTOS = 8;

export interface Seen { markers: number; sharp: number; az: number; el: number }
export interface Traced { id: number; w: number; h: number; mask: Uint8Array; doubt: boolean }
interface Item { id: number; shot: Shot; small: Pixels; strokes: Stroke[]; cam: Camera | null; like: Uint8Array | null; hint?: Uint8Array; mask: Uint8Array | null }

/** Where a camera stands around the sheet: direction and height angle in degrees. */
export function standing(c: Camera): { az: number; el: number } {
  const [x, y, z] = centre(c); return { az: (Math.atan2(x, z) * 180) / Math.PI, el: (Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI };
}
/** Look for the sheet in one photo and tell roughly from where it was taken. */
export function inspect(photo: Pixels, group = ''): Seen & { marks: Shot['marks'] } {
  const { marks, sharp } = detect(photo), cam = marks.length >= 3 ? solveCameras([{ w: photo.w, h: photo.h, group, marks }]).cams[0] : null;
  return { marks, markers: marks.length, sharp, ...(cam ? standing(cam) : { az: 0, el: -1 }) };
}

/** Everything known about one scan, from photos to shape. */
export class ScanSet {
  items: Item[] = [];
  level = 50;

  add(id: number, photo: Pixels, group: string): Seen {
    const { marks, ...seen } = inspect(photo, group);
    if (seen.markers >= 4) this.items.push({ id, shot: { w: photo.w, h: photo.h, group, marks }, small: shrink(photo, SMALL), strokes: [], cam: null, like: null, mask: null });
    return seen;
  }
  remove(id: number) { this.items = this.items.filter((i) => i.id !== id); }

  /** Work out all camera positions, then trace every photo. Returns the photos that could not be placed. */
  solve(progress: (f: number, label: string) => void = () => {}): { lost: number[]; error: number } {
    progress(0.02, 'Finding where each photo was taken');
    const { cams, error } = solveCameras(this.items.map((i) => i.shot)), lost: number[] = []; let worst = 0;
    this.items.forEach((it, k) => {
      const ok = cams[k] && error[k] < Math.max(it.shot.w, it.shot.h) * 0.003; if (!ok) lost.push(it.id); else worst = Math.max(worst, error[k]);
      it.cam = ok ? resized(cams[k]!, it.small.w / it.shot.w) : null; it.like = null; it.mask = null;
    });
    const use = this.placed(); if (use.length < 4) throw new Error('Too few photos could be placed. Check that most of the marker sheet is visible and flat in each photo.');
    use.forEach((it, k) => { progress(0.1 + (0.7 * k) / use.length, 'Tracing the object'); it.like = likelihood(it.small, it.cam!); });
    this.trace(); progress(1, 'Tracing the object');
    return { lost, error: worst };
  }
  private placed() { return this.items.filter((i) => i.cam); }
  private views(): View[] { return this.placed().map((i) => ({ cam: i.cam!, w: i.small.w, h: i.small.h, mask: i.mask!, photo: i.small })); }
  private draw(it: Item, hint = it.hint) { it.mask = outline(it.like!, it.small.w, it.small.h, this.level, it.strokes, hint); }

  /** Trace all photos, then twice more with the help of the others. */
  trace(level = this.level) {
    this.level = level; const use = this.placed(); for (const i of use) this.draw(i, undefined);
    for (let round = 0; round < 2; round++) { const hints = expected(this.views()); use.forEach((it, k) => { it.hint = hints[k]; this.draw(it); }); }
  }
  /** Apply brush strokes to one photo. */
  brush(id: number, strokes: Stroke[]) { const it = this.items.find((i) => i.id === id); if (it?.like) { it.strokes = strokes; this.draw(it); } }
  traced(): Traced[] {
    const use = this.placed(), d = suspects(this.views(), use.map((i) => i.hint!));
    return use.map((i, k) => ({ id: i.id, w: i.small.w, h: i.small.h, mask: i.mask!, doubt: d[k] === 1 }));
  }
  shape(detail = 130, progress: (f: number, label: string) => void = () => {}): SoupMesh {
    const views = this.views(), d = suspects(views, this.placed().map((i) => i.hint!));
    return buildShape(views.map((v) => ({ ...v, photo: balance(v.photo, v.cam) })), detail, progress, d);
  }
}
