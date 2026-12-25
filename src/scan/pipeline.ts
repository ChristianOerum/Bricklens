import type { SoupMesh } from '../engine/types.ts';
import { buildShape, expected, suspects, type View } from './carve.ts';
import { detect, shrink, type Pixels } from './detect.ts';
import { features, match, type Features } from './features.ts';
import { evened, settle, takeApart, type Light } from './free.ts';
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
/** Fewest frames of a recording, and how many of them are traced: more views hardly add anything. */
export const MIN_FILM = 20;
const TRACED = 32;

/** What one frame of a recording gives. Frames do not depend on each other, so several helpers can work on them at the same time. */
export interface Read { w: number; h: number; feats: Features; small: Pixels }
export function readFrame(photo: Pixels): Read { const p = shrink(photo, DETAIL); return { w: p.w, h: p.h, feats: features(p), small: shrink(photo, SMALL) }; }

/** What one photo shows. Without the sheet: `spots` = distinctive details, `links` = how many of them another photo shares. */
export interface Seen { markers: number; sharp: number; az: number; el: number; spots?: number; links?: number }
export interface Traced { id: number; w: number; h: number; mask: Uint8Array; doubt: boolean }
interface Item { id: number; shot: Shot; small: Pixels; feats?: Features; gain?: Light; strokes: Stroke[]; cam: Camera | null; like: Uint8Array | null; hint?: Uint8Array; mask: Uint8Array | null }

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
/** Pick cameras that look at the object from directions as different as possible. */
function spread(cams: (Camera | null)[], n: number): number[] {
  const all = cams.flatMap((c, i) => { if (!c) return []; const [x, y, z] = centre(c), l = Math.hypot(x, y, z) || 1; return [{ i, d: [x / l, y / l, z / l], far: Infinity }]; }), out: number[] = [];
  while (out.length < n) { const next = all.reduce((a, b) => (b.far > a.far ? b : a), all[0]); if (!next || next.far === 0) break; out.push(next.i); for (const o of all) o.far = o === next ? 0 : Math.min(o.far, Math.acos(Math.max(-1, Math.min(1, o.d[0] * next.d[0] + o.d[1] * next.d[1] + o.d[2] * next.d[2])))); }
  return out.sort((a, b) => a - b);
}
/** How far the expected outline must move, in pixels, to cover the traced one best. */
function nudge(mask: Uint8Array, hint: Uint8Array, w: number, h: number): [number, number] {
  let l = w, r = 0, t = h, b = 0, n = 0; for (let i = 0; i < mask.length; i++) if (mask[i] || hint[i]) { const x = i % w, y = (i / w) | 0; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; if (hint[i]) n++; } if (n < 200) return [0, 0];
  const cost = (u: number, v: number, s: number) => { let e = 0; for (let y = Math.max(0, t - 24); y < Math.min(h, b + 25); y += s) for (let x = Math.max(0, l - 24); x < Math.min(w, r + 25); x += s) { const a = x - u, c = y - v; if (mask[x + y * w] !== (a >= 0 && c >= 0 && a < w && c < h ? hint[a + c * w] : 0)) e++; } return e; };
  let at: [number, number] = [0, 0]; for (const [step, s] of [[8, 3], [4, 2], [2, 2], [1, 1]]) { let best = cost(at[0], at[1], s); for (let k = 0; k < 4; k++) { let win: [number, number] | null = null; for (const [u, v] of [[step, 0], [-step, 0], [0, step], [0, -step]]) { const p: [number, number] = [at[0] + u, at[1] + v]; if (Math.hypot(...p) > 24) continue; const e = cost(p[0], p[1], s); if (e < best) { best = e; win = p; } } if (!win) break; at = win; } }
  // Good cameras are better than outlines at this: only act when a picture is clearly out of place.
  return Math.hypot(...at) >= 3 && cost(0, 0, 1) - cost(at[0], at[1], 1) > n * 0.03 ? at : [0, 0];
}
/** Everything known about one scan, from photos to shape. */
export class ScanSet {
  items: Item[] = [];
  level = 50;
  /** True when the photos are taken without the marker sheet. */
  free = false;
  /** True when the photos are frames of one recording, in order. */
  film = false;
  room = ROOM;
  private aligned = false;

  add(id: number, photo: Pixels, group: string): Seen {
    if (this.free) {
      const p = shrink(photo, DETAIL), feats = features(p), links = (this.film ? this.items.slice(-1) : this.items).reduce((m, i) => Math.max(m, match(feats, i.feats!, 450).length / 2), 0);
      if (feats.n >= 60) this.items.push({ id, shot: { w: p.w, h: p.h, group, marks: [] }, small: shrink(photo, SMALL), feats, strokes: [], cam: null, like: null, mask: null });
      return { markers: 0, sharp: 1, az: 0, el: -1, spots: feats.n, links };
    }
    const { marks, ...seen } = inspect(photo, group);
    if (seen.markers >= 4) this.items.push({ id, shot: { w: photo.w, h: photo.h, group, marks }, small: shrink(photo, SMALL), strokes: [], cam: null, like: null, mask: null });
    return seen;
  }
  /** Add a frame that a helper has already read. Frames may arrive in any order; their numbers tell the right one. */
  put(id: number, { w, h, feats, small }: Read, group: string) { this.items.push({ id, shot: { w, h, group, marks: [] }, small, feats, strokes: [], cam: null, like: null, mask: null }); this.items.sort((a, b) => a.id - b.id); }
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
    const m = solveMotion(use.map(({ shot: { w, h, group }, feats }) => ({ w, h, group, focal: focalOf(group, w, h), feats: feats! })), (f) => progress(0.01 + f * 0.59, say), this.film), n = m.cams.filter(Boolean).length;
    if (n < 8 || n < use.length * 0.5 || m.error > 2.5) throw new Error(this.film ? `Only ${n} of ${use.length} pictures from the recording could be linked to each other. Walk slowly and steadily all the way around, keep some of the table and the room in view, and do not move the object. In a dim room, switch on the light.` : `Only ${n} of ${use.length} photos could be linked to each other. Put the object on something with a busy pattern, such as a newspaper or a patterned cloth, move around it in small steps and do not move the object. The marker sheet also works.`);
    const flat = settle(m, use.map((i) => i.shot), use.map((i) => i.feats!)); if (!flat) throw new Error('No table surface was found. Put the object on something flat with a busy pattern, and keep plenty of it in view.');
    const pick = this.film ? spread(flat.cams, TRACED) : flat.cams.flatMap((c, i) => (c ? [i] : [])), on = pick.map((i) => use[i]), part = takeApart(on.map((i) => i.small), pick.map((i) => resized(flat.cams[i]!, use[i].small.w / use[i].shot.w)), flat.room, (f) => progress(0.6 + f * 0.3, 'Telling the object from its surroundings'));
    if (!part) throw new Error('The object could not be told from its surroundings. Leave some space around it, and avoid a cloth in the same colours as the object.');
    for (const i of use) { i.cam = null; i.like = null; i.mask = null; } on.forEach((i, k) => { i.cam = part.cams[k]; i.like = part.likes[k]; i.gain = part.gain[k]; }); this.room = part.room; this.aligned = false;
    progress(0.92, 'Tracing the object'); this.trace(); progress(1, 'Tracing the object');
    return { lost: use.filter((_, i) => !flat.cams[i]).map((i) => i.id), error: m.error };
  }
  private placed() { return this.items.filter((i) => i.cam); }
  private views(): View[] { return this.placed().map((i) => ({ cam: i.cam!, w: i.small.w, h: i.small.h, mask: i.mask!, photo: i.small })); }
  private draw(it: Item, hint = it.hint) { it.mask = outline(it.like!, it.small.w, it.small.h, this.level, it.strokes, hint); }

  /** Trace all photos, then twice more with the help of the others. */
  trace(level = this.level) {
    this.level = level; const use = this.placed(); for (const i of use) this.draw(i, undefined);
    // Without the sheet the cameras are a little less exact. The outlines tell: move each picture until it agrees with the shape the others make.
    if (this.free && !this.aligned) { this.aligned = true; for (let round = 0; round < 7; round++) { const hints = expected(this.views(), this.room); let most = 0; use.forEach((it, k) => { const [u, v] = nudge(it.mask!, hints[k], it.small.w, it.small.h); it.cam = { ...it.cam!, cx: it.cam!.cx + u, cy: it.cam!.cy + v }; most = Math.max(most, Math.hypot(u, v)); }); if (!most) break; } }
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
