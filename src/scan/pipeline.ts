import type { SoupMesh } from '../engine/types.ts';
import { buildShape, expected, suspects, type View } from './carve.ts';
import { detect, shrink, type Pixels } from './detect.ts';
import { features, match, type Features } from './features.ts';
import { evened, settle, takeApart } from './free.ts';
import { balance, likelihood, outline, type Stroke } from './mask.ts';
import { ROOM } from './mat.ts';
import { solveMotion } from './motion.ts';
import { centre, resized, solveCameras, type Camera, type Shot } from './solve.ts';

/** Outlines are traced on a copy this many pixels wide. */
export const SMALL = 960;
/** Fewest photos that can give a usable shape. */
export const MIN_PHOTOS = 8;
/** Without the sheet the photos must overlap, so it takes more of them. */
export const MIN_FREE = 15;
/** Matching details are looked for on a copy this many pixels wide. */
const DETAIL = 1024;

/** What one photo shows. Without the sheet: `spots` = distinctive details, `links` = how many of them another photo shares. */
export interface Seen { markers: number; sharp: number; az: number; el: number; spots?: number; links?: number }
export interface Traced { id: number; w: number; h: number; mask: Uint8Array; doubt: boolean }
interface Item { id: number; shot: Shot; small: Pixels; feats?: Features; gain?: number[]; strokes: Stroke[]; cam: Camera | null; like: Uint8Array | null; hint?: Uint8Array; mask: Uint8Array | null }

/** Where a camera stands around the sheet: direction and height angle in degrees. */
export function standing(c: Camera): { az: number; el: number } {
  const [x, y, z] = centre(c); return { az: (Math.atan2(x, z) * 180) / Math.PI, el: (Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI };
}
/** Look for the sheet in one photo and tell roughly from where it was taken. */
export function inspect(photo: Pixels, group = ''): Seen & { marks: Shot['marks'] } {
  const { marks, sharp } = detect(photo), cam = marks.length >= 3 ? solveCameras([{ w: photo.w, h: photo.h, group, marks }]).cams[0] : null;
  return { marks, markers: marks.length, sharp, ...(cam ? standing(cam) : { az: 0, el: -1 }) };
}

/** Focal length in pixels from the camera's own notes, or 0. */
const focalOf = (group: string, w: number, h: number) => { const mm = +(/\/[\d.]*\/(\d+)$/.exec(group)?.[1] ?? 0); return mm > 8 && mm < 200 ? (mm / 43.27) * Math.hypot(w, h) : 0; };
/** Everything known about one scan, from photos to shape. */
export class ScanSet {
  items: Item[] = [];
  level = 50;
  /** True when the photos are taken without the marker sheet. */
  free = false;
  room = ROOM;

  add(id: number, photo: Pixels, group: string): Seen {
    if (this.free) {
      const p = shrink(photo, DETAIL), feats = features(p), links = this.items.reduce((m, i) => Math.max(m, match(feats, i.feats!, 450).length / 2), 0);
      if (feats.n >= 150) this.items.push({ id, shot: { w: p.w, h: p.h, group, marks: [] }, small: shrink(photo, SMALL), feats, strokes: [], cam: null, like: null, mask: null });
      return { markers: 0, sharp: 1, az: 0, el: -1, spots: feats.n, links };
    }
    const { marks, ...seen } = inspect(photo, group);
    if (seen.markers >= 4) this.items.push({ id, shot: { w: photo.w, h: photo.h, group, marks }, small: shrink(photo, SMALL), strokes: [], cam: null, like: null, mask: null });
    return seen;
  }
  remove(id: number) { this.items = this.items.filter((i) => i.id !== id); }

  /** Work out all camera positions, then trace every photo. Returns the photos that could not be placed. */
  solve(progress: (f: number, label: string) => void = () => {}): { lost: number[]; error: number } {
    if (this.free) return this.solveFree(progress);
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
  private solveFree(progress: (f: number, label: string) => void): { lost: number[]; error: number } {
    const use = this.items, say = 'Finding where each photo was taken'; progress(0.01, say);
    const m = solveMotion(use.map(({ shot: { w, h, group }, feats }) => ({ w, h, group, focal: focalOf(group, w, h), feats: feats! })), (f) => progress(0.01 + f * 0.59, say)), n = m.cams.filter(Boolean).length;
    if (n < 8 || n < use.length * 0.5 || m.error > 2.5) throw new Error(`Only ${n} of ${use.length} photos could be linked to each other. Put the object on something with a busy pattern, such as a newspaper or a patterned cloth, move around it in small steps and do not move the object. The marker sheet also works.`);
    const flat = settle(m, use.map((i) => i.shot)); if (!flat) throw new Error('No table surface was found. Put the object on something flat with a busy pattern, and keep plenty of it in view.');
    const on = use.filter((_, i) => flat.cams[i]), part = takeApart(on.map((i) => i.small), use.flatMap((i, k) => (flat.cams[k] ? [resized(flat.cams[k]!, i.small.w / i.shot.w)] : [])), flat.room, (f) => progress(0.6 + f * 0.3, 'Telling the object from its surroundings'));
    if (!part) throw new Error('The object could not be told from its surroundings. Leave some space around it, and avoid a cloth in the same colours as the object.');
    for (const i of use) { i.cam = null; i.like = null; i.mask = null; } on.forEach((i, k) => { i.cam = part.cams[k]; i.like = part.likes[k]; i.gain = part.gain[k]; }); this.room = part.room;
    progress(0.92, 'Tracing the object'); this.trace(); progress(1, 'Tracing the object');
    return { lost: use.filter((i) => !i.cam).map((i) => i.id), error: m.error };
  }
  private placed() { return this.items.filter((i) => i.cam); }
  private views(): View[] { return this.placed().map((i) => ({ cam: i.cam!, w: i.small.w, h: i.small.h, mask: i.mask!, photo: i.small })); }
  private draw(it: Item, hint = it.hint) { it.mask = outline(it.like!, it.small.w, it.small.h, this.level, it.strokes, hint); }

  /** Trace all photos, then twice more with the help of the others. */
  trace(level = this.level) {
    this.level = level; const use = this.placed(); for (const i of use) this.draw(i, undefined);
    for (let round = 0; round < 2; round++) { const hints = expected(this.views(), this.room); use.forEach((it, k) => { it.hint = hints[k]; this.draw(it); }); }
  }
  /** Apply brush strokes to one photo. */
  brush(id: number, strokes: Stroke[]) { const it = this.items.find((i) => i.id === id); if (it?.like) { it.strokes = strokes; this.draw(it); } }
  traced(): Traced[] {
    const use = this.placed(), d = suspects(this.views(), use.map((i) => i.hint!));
    return use.map((i, k) => ({ id: i.id, w: i.small.w, h: i.small.h, mask: i.mask!, doubt: d[k] === 1 }));
  }
  shape(detail = 130, progress: (f: number, label: string) => void = () => {}): SoupMesh {
    const views = this.views(), d = suspects(views, this.placed().map((i) => i.hint!));
    const gain = this.placed().map((i) => i.gain);
    return buildShape(views.map((v, i) => ({ ...v, photo: gain[i] ? evened(v.photo, gain[i]!) : balance(v.photo, v.cam) })), detail, progress, d, this.room);
  }
}
