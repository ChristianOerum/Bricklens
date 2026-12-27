import type { SoupMesh } from '../engine/types.ts';
import { aims, fits, onObject, type Aim } from './aim.ts';
import { WRONG, blame } from './blame.ts';
import { buildShape, expected, reach, suspects, type View } from './carve.ts';
import { features, type Features } from './features.ts';
import { evened, fitRoom, settle, takeApart, type Light, type Spot } from './free.ts';
import { outline, type Stroke } from './mask.ts';
import { solveMotion } from './motion.ts';
import { shrink, type Pixels } from './pixels.ts';
import { ROOM, type Room } from './room.ts';
import { centre, project, resized, type Camera } from './solve.ts';

/** Outlines are traced on a copy this many pixels wide. */
export const SMALL = 960;
/** Matching details are looked for on a copy this many pixels wide. */
const DETAIL = 1024;
/** Fewest frames of a recording, and how many of them are traced: more views hardly add anything. */
export const MIN_FILM = 10;
const TRACED = 32;
/** Exact outlines take long: this many are made in any case, and up to so many when there is time. */
export const CUT = 16, CUT_MOST = 32;
/** An outline that agrees less than this with the known details of the object is not used, as long as this many others are left. */
const POOR = 0.93, KEEP = 10;
/** A picture to outline, and where the object is in it. */
export interface Ask extends Aim { id: number }
/** An outline from the tool. `sure`: how well it agrees with what is known of the object, up to 1. */
export interface Cut { id: number; w: number; h: number; like: Uint8Array; sure?: number }

/** What one frame of a recording gives. `small` may come without its colours, to save memory: `fill` brings them when they are needed. Frames do not depend on each other, so several helpers can work on them at the same time. */
export interface Read { w: number; h: number; feats: Features; small: Pixels }
export function readFrame(photo: Pixels): Read { const p = shrink(photo, DETAIL); return { w: p.w, h: p.h, feats: features(p), small: shrink(photo, SMALL) }; }

/** What is being done, how far it is (0 to 1), and a detail to show with it. */
export type Step = 'compare' | 'place' | 'apart' | 'trace' | 'carve' | 'colour';
export type Tell = (step: Step, f: number, note?: string) => void;
export interface Traced { id: number; w: number; h: number; mask: Uint8Array; doubt: boolean }
interface Item { id: number; shot: { w: number; h: number }; small: Pixels; feats: Features; gain?: Light; strokes: Stroke[]; cam: Camera | null; like: Uint8Array | null; hint?: Uint8Array; mask: Uint8Array | null }

/** Pick cameras that look at the object from directions as different as possible, the most different ones first. */
function spread(cams: (Camera | null)[], n: number): number[] {
  const all = cams.flatMap((c, i) => { if (!c) return []; const [x, y, z] = centre(c), l = Math.hypot(x, y, z) || 1; return [{ i, d: [x / l, y / l, z / l], far: Infinity }]; }), out: number[] = [];
  while (out.length < n) { const next = all.reduce((a, b) => (b.far > a.far ? b : a), all[0]); if (!next || next.far === 0) break; out.push(next.i); for (const o of all) o.far = o === next ? 0 : Math.min(o.far, Math.acos(Math.max(-1, Math.min(1, o.d[0] * next.d[0] + o.d[1] * next.d[1] + o.d[2] * next.d[2])))); }
  return out;
}
/** How far the expected outline must move, in pixels, to cover the traced one best. */
function nudge(mask: Uint8Array, hint: Uint8Array, w: number, h: number): [number, number] {
  let l = w, r = 0, t = h, b = 0, n = 0; for (let i = 0; i < mask.length; i++) if (mask[i] || hint[i]) { const x = i % w, y = (i / w) | 0; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; if (hint[i]) n++; } if (n < 200) return [0, 0];
  const cost = (u: number, v: number, s: number) => { let e = 0; for (let y = Math.max(0, t - 24); y < Math.min(h, b + 25); y += s) for (let x = Math.max(0, l - 24); x < Math.min(w, r + 25); x += s) { const a = x - u, c = y - v; if (mask[x + y * w] !== (a >= 0 && c >= 0 && a < w && c < h ? hint[a + c * w] : 0)) e++; } return e; };
  let at: [number, number] = [0, 0]; for (const [step, s] of [[8, 3], [4, 2], [2, 2], [1, 1]]) { let best = cost(at[0], at[1], s); for (let k = 0; k < 4; k++) { let win: [number, number] | null = null; for (const [u, v] of [[step, 0], [-step, 0], [0, step], [0, -step]]) { const p: [number, number] = [at[0] + u, at[1] + v]; if (Math.hypot(...p) > 24) continue; const e = cost(p[0], p[1], s); if (e < best) { best = e; win = p; } } if (!win) break; at = win; } }
  // Good cameras are better than outlines at this: only act when a picture is clearly out of place.
  return Math.hypot(...at) >= 3 && cost(0, 0, 1) - cost(at[0], at[1], 1) > n * 0.03 ? at : [0, 0];
}
/** Everything known about one scan, from the frames of a recording to the shape. */
export class ScanSet {
  items: Item[] = [];
  level = 50;
  room = ROOM;
  private aligned = false;

  /** Add a frame. Frames may arrive in any order; their numbers tell the right one. */
  put(id: number, { w, h, feats, small }: Read) { this.items.push({ id, shot: { w, h }, small, feats, strokes: [], cam: null, like: null, mask: null }); this.items.sort((a, b) => a.id - b.id); }
  /** The colours of one frame. */
  fill(id: number, photo: Pixels) { const i = this.items.find((q) => q.id === id); if (i) i.small = shrink(photo, SMALL); }
  /** The frames whose colours the next steps may need, once the cameras are known. */
  needs(): number[] { return spread(this.flat!.cams, TRACED).map((i) => this.items[i].id); }
  remove(id: number) { this.items = this.items.filter((i) => i.id !== id); }
  clear() { this.items = []; }

  private flat: { cams: (Camera | null)[]; room: Room; mid: number; error: number; on: Spot[]; spots: Spot[] } | null = null;
  private got: Cut[] = []; private asked = new Set<number>();
  /** Work out all camera positions. Returns the pictures to outline, the most useful ones first, with points on the object: first step of a scan with exact outlines. */
  place(progress: Tell = () => {}): Ask[] {
    const use = this.items;
    const m = solveMotion(use.map(({ shot: { w, h }, feats }) => ({ w, h, group: 'film', feats })), progress), n = m.cams.filter(Boolean).length;
    if (n < 6 || n < Math.min(12, use.length * 0.3) || m.error > 2.5) throw new Error(`Only ${n} of ${use.length} pictures from the recording could be linked to each other. Walk slowly and steadily all the way around, keep some of the table and the room in view, and do not move the object. In a dim room, switch on the light.`);
    const flat = settle(m, use.map((i) => i.shot), use.map((i) => i.feats)); if (!flat) throw new Error('No table surface was found. Put the object on something flat, with some things around it, and keep the table in view.');
    const on = onObject(flat.spots, flat.room, flat.mid), pick = spread(flat.cams, CUT_MOST), aim = aims(on, flat.spots, flat.cams.map((c, i) => (pick.includes(i) ? c : null)), use.map((i) => i.shot)); this.flat = { cams: flat.cams, room: flat.room, mid: flat.mid, error: m.error, on, spots: flat.spots }; this.got = []; this.asked.clear();
    // An object without any details is hopefully all of one kind: point at its middle, from the table up.
    return pick.map((i): Ask => { const c = flat.cams[i]!, { w, h } = use[i].shot; return { id: use[i].id, ...aim[i], points: aim[i].points.length > 2 ? aim[i].points : [1, 0.55, 0.2].map((k): [number, number] => { const [u, v] = project(c, 0, flat.mid * k, 0); return [u / w, v / h]; }).filter(([x, y]) => x > 0.02 && y > 0.02 && x < 0.98 && y < 0.98) }; }).filter((a) => a.points.length);
  }
  private told(around: number) { return { lost: this.items.filter((_, i) => !this.flat!.cams[i]).map((i) => i.id), error: this.flat!.error, around }; }
  /** The outlines that can be used, with their picture and camera. */
  private fit(l: Cut[]) { const flat = this.flat!; return l.flatMap((l) => { const i = this.items.findIndex((q) => q.id === l.id), it = this.items[i], cam = flat.cams[i]; return it && cam && l.w === it.small.w && l.h === it.small.h ? [{ l, i, it, like: l.like, cam: resized(cam, l.w / it.shot.w) }] : []; }); }
  /**
   * Second step: compare the outlines with each other. Returns the pictures whose outline is wrong according to the
   * others, to be made once more with better points. This also works for plain objects without any details. After that,
   * call it again with the new outlines: what is wrong with one may only show when others are right.
   */
  check(more: Cut[], most = 8): Ask[] {
    this.take(more); const flat = this.flat!, on = this.fit(this.got).slice(0, 32); if (on.length < 6) return []; const { wrong, inside } = blame(on.map((o) => ({ w: o.l.w, h: o.l.h, like: o.like, cam: o.cam })), flat.room);
    on.forEach((o, k) => { o.l.sure = wrong[k] < WRONG ? 1 : 0.9 - Math.min(0.9, wrong[k]); }); const bad = on.map((o, k) => ({ ...o, wrong: wrong[k] })).filter((o) => o.wrong >= WRONG);
    // When most differ, the shape they make together is not worth much.
    if (inside.length < 40 || bad.length > on.length * 0.6) return [];
    const aim = aims(inside.map((p) => ({ p, seen: [] })), flat.spots, flat.cams.map((c, i) => (bad.some((o) => o.i === i) ? c : null)), this.items.map((i) => i.shot));
    return bad.filter((o) => !this.asked.has(o.l.id) && aim[o.i].points.length > 2).sort((a, b) => b.wrong - a.wrong).slice(0, most).map((o): Ask => {
      const a = aim[o.i], { w, h } = o.l, side = (k: 0 | 1, m: number) => { const v = a.on.map((q) => q[k] * m); return Math.max(...v) - Math.min(...v); }, size = Math.hypot(side(0, w), side(1, h)); this.asked.add(o.l.id);
      // What is far from everything the others show is not the object.
      for (let y = 0.02; y < 1; y += 0.04) for (let x = 0.02; x < 1; x += 0.04) if (!a.on.some((q) => Math.hypot((q[0] - x) * w, (q[1] - y) * h) < size * 0.2)) a.off.push([x, y]);
      a.near = (0.04 * size) / Math.max(w, h); o.l.sure = Math.min(o.l.sure!, fits(o.like, w, h, a).sure); return { id: o.l.id, ...a };
    });
  }
  /** Keep the better outline of each picture. */
  private take(more: Cut[]) { for (const m of more) { const i = this.got.findIndex((l) => l.id === m.id); if (i < 0) this.got.push(m); else if ((m.sure ?? 1) >= (this.got[i].sure ?? 1)) this.got[i] = m; } }
  /** Last step: make the final outlines from those checked before and the ones that were made again. */
  cut(more: Cut[], progress: Tell = () => {}): { lost: number[]; error: number; around: number } {
    // Pictures to spare: leave out those that missed a part of the object, or took something else along.
    this.take(more); const flat = this.flat!, rank = this.got.slice().sort((a, b) => (b.sure ?? 1) - (a.sure ?? 1)), likes = rank.filter((l, i) => i < KEEP || (l.sure ?? 1) >= POOR).sort((a, b) => a.id - b.id), on = this.fit(likes);
    const part = on.length >= 6 ? fitRoom(on.map((o) => o.it.small), on.map((o) => o.cam), on.map((o) => o.like), flat.room, flat.on.map((s) => s.p)) : null; if (!part) throw new Error('The outlines do not agree with each other.');
    for (const i of this.items) { i.cam = null; i.like = null; i.mask = null; i.hint = undefined; } on.forEach(({ it }, k) => { it.cam = part.cams[k]; it.like = part.likes[k]; it.gain = part.gain[k]; }); this.room = part.room; this.aligned = false;
    this.trace(this.level, progress); return this.told(reach(part.cams).around);
  }
  /** Work out all camera positions, then trace the frames that show the object best by colour. Returns the frames that could not be placed, and how many degrees around the object the others reach. */
  solve(progress: Tell = () => {}, again = false): { lost: number[]; error: number; around: number } {
    if (!again || !this.flat) this.place(progress); const use = this.items, flat = this.flat!;
    const pick = spread(flat.cams, TRACED).sort((a, b) => a - b), on = pick.map((i) => use[i]), part = takeApart(on.map((i) => i.small), pick.map((i) => resized(flat.cams[i]!, use[i].small.w / use[i].shot.w)), flat.room, (f, note) => progress('apart', f, note));
    if (!part) throw new Error('The object could not be told from its surroundings. Leave some space around it, and avoid a table in the same colours as the object.');
    for (const i of use) { i.cam = null; i.like = null; i.mask = null; i.hint = undefined; } on.forEach((i, k) => { i.cam = part.cams[k]; i.like = part.likes[k]; i.gain = part.gain[k]; }); this.room = part.room; this.aligned = false;
    this.trace(this.level, progress);
    return this.told(reach(part.cams).around);
  }
  private placed() { return this.items.filter((i) => i.cam); }
  private views(): View[] { return this.placed().map((i) => ({ cam: i.cam!, w: i.small.w, h: i.small.h, mask: i.mask!, photo: i.small })); }
  private draw(it: Item, hint = it.hint) { it.mask = outline(it.like!, it.small.w, it.small.h, this.level, it.strokes, hint); }

  /** Trace all pictures, then twice more with the help of the others. */
  trace(level = this.level, progress: Tell = () => {}) {
    this.level = level; const use = this.placed(), tell = (f: number) => progress('trace', f, 'checking the sides against each other'); use.forEach((i, k) => { progress('trace', (0.2 * k) / use.length, `picture ${k + 1} of ${use.length}`); this.draw(i, undefined); });
    // The cameras are not perfectly exact. The outlines tell: move each picture until it agrees with the shape the others make.
    if (!this.aligned) { this.aligned = true; for (let round = 0; round < 7; round++) { tell(0.2 + round * 0.09); const hints = expected(this.views(), this.room); let most = 0; use.forEach((it, k) => { const [u, v] = nudge(it.mask!, hints[k], it.small.w, it.small.h); it.cam = { ...it.cam!, cx: it.cam!.cx + u, cy: it.cam!.cy + v }; most = Math.max(most, Math.hypot(u, v)); }); if (!most) break; } }
    for (let round = 0; round < 2; round++) { tell(0.8 + round * 0.1); const hints = expected(this.views(), this.room); use.forEach((it, k) => { it.hint = hints[k]; this.draw(it); }); }
  }
  /** Apply brush strokes to one photo. */
  brush(id: number, strokes: Stroke[]) { const it = this.items.find((i) => i.id === id); if (it?.like) { it.strokes = strokes; this.draw(it); } }
  traced(): Traced[] {
    const use = this.placed(), d = suspects(this.views(), use.map((i) => i.hint!));
    return use.map((i, k) => ({ id: i.id, w: i.small.w, h: i.small.h, mask: i.mask!, doubt: d[k] === 1 }));
  }
  shape(detail = 130, progress: Tell = () => {}): SoupMesh {
    const views = this.views(), d = suspects(views, this.placed().map((i) => i.hint!));
    const gain = this.placed().map((i) => i.gain);
    return buildShape(views.map((v, i) => ({ ...v, photo: evened(v.photo, gain[i]!) })), detail, progress, d, this.room);
  }
}
