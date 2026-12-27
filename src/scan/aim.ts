import type { Spot } from './free.ts';
import type { Room } from './room.ts';
import { project, type Camera } from './solve.ts';

/** Points for the outline tool, as shares of the width and height of a picture. The third number is 2 for a point that is not on the object. */
export type Points = [x: number, y: number, kind?: 1 | 2][];
/** Where to point in one picture, and details to check the answer with: those on the object, and those that are something else. */
export interface Aim { points: Points; on: Points; off: Points; /** How far outside the outline a detail must be before it counts as missed, as a share of the longer side. */ near?: number }

/** Details closer together than this, in our own units, belong to the same thing. */
const LINK = 24;
/** Look up the details near a place. */
function nearby(l: Spot[]) {
  const box = new Map<string, number[]>(), key = (p: number[]) => p.map((v) => Math.floor(v / LINK)).join(); l.forEach(({ p }, i) => { const k = key(p); if (!box.has(k)) box.set(k, []); box.get(k)!.push(i); });
  return (p: number[], far: number): number[] => { const out: number[] = []; for (const a of [-LINK, 0, LINK]) for (const b of [-LINK, 0, LINK]) for (const c of [-LINK, 0, LINK]) for (const q of box.get(key([p[0] + a, p[1] + b, p[2] + c])) ?? []) if (Math.hypot(l[q].p[0] - p[0], l[q].p[1] - p[1], l[q].p[2] - p[2]) < far) out.push(q); return out; };
}
/** The details that sit on the object: above the table, and all connected to each other around the middle of the view. */
export function onObject(spots: Spot[], room: Room, mid: number): Spot[] {
  const top = room.height * 1.15, wide = Math.max(room.halfW, room.halfD) * 1.15, all = spots.filter(({ p, seen }) => seen.length > 2 && p[1] > 7 && p[1] < top && Math.hypot(p[0], p[2]) < wide), find = nearby(all), close = all.map(({ p }) => find(p, LINK));
  // A lone detail is often a mismatch: only those with company connect others.
  const id = new Int32Array(all.length).fill(-1), score: number[] = [];
  for (let s = 0; s < all.length; s++) if (id[s] < 0 && close[s].length > 3) { const k = score.length, st = [s]; id[s] = k; let n = 0; while (st.length) { const i = st.pop()!, p = all[i].p; n += 1 / (1 + (Math.hypot(p[0], (p[1] - mid) * 0.5, p[2]) / 60) ** 2); if (close[i].length > 3) for (const q of close[i]) if (id[q] < 0) { id[q] = k; st.push(q); } } score.push(n); }
  const best = score.indexOf(Math.max(...score)); return best < 0 ? [] : all.filter((_, i) => id[i] === best);
}
type At = { x: number; y: number };
const off = (a: At, b: At) => Math.hypot(a.x - b.x, a.y - b.y);
/** Up to `most` of the given places, as far from each other as possible, starting with number `first`. */
function apart<T extends At>(l: T[], most: number, least: number, first = 0): T[] {
  const out: T[] = [], far = l.map(() => Infinity); for (let q = first; l.length && out.length < most && far[q] > least; ) { const next = l[q]; out.push(next); l.forEach((o, i) => { far[i] = Math.min(far[i], off(o, next)); }); q = far.reduce((a, v, i) => (v > far[a] ? i : a), 0); } return out;
}
/**
 * For every picture, up to `most` points on the object, spread over all of it, so that no part in another colour is
 * left out. A detail falls inside the outline even where the object itself hides it, so each picture profits from
 * what was only recognised in others.
 */
export function aims(on: Spot[], spots: Spot[], cams: (Camera | null)[], size: { w: number; h: number }[], most = 10): Aim[] {
  const mine = new Set(on), find = nearby(on), rest = spots.filter((s) => !mine.has(s) && !find(s.p, 14).length), lists = [on, rest].map((l) => { const o = size.map(() => [] as Spot[]); for (const s of l) for (const [q] of s.seen) o[q].push(s); return o; });
  return cams.map((cam, c) => {
    if (!cam || on.length < 6) return { points: [], on: [], off: [] }; const { w, h } = size[c], put = ({ p, seen }: Spot) => { const s = seen.find(([q]) => q === c), [x, y, z] = project(cam, p[0], p[1], p[2]); return s ? { x: s[1], y: s[2], z, sure: true } : { x, y, z, sure: false }; }, inside = ({ x, y }: At) => x > w * 0.01 && x < w * 0.99 && y > h * 0.01 && y < h * 0.99;
    const other = lists[1][c].map(put).filter(inside), seen = new Set(lists[0][c]), wide = Math.max(w, h) * 0.025;
    // Something in front of the object may hide it.
    const l = on.map((s) => ({ ...put(s), sure: seen.has(s) })).filter((o) => o.z > 1 && (o.sure || !other.some((e) => Math.abs(e.x - o.x) < wide && e.z < o.z * 0.93 && off(e, o) < wide)));
    const half = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1], m = { x: half(l.map((o) => o.x)), y: half(l.map((o) => o.y)) }, r = half(l.map((o) => off(o, m)));
    // The outer ones may lie right on the outline, or be a little off: point at those with others on all sides.
    const some = l.length > 400 ? l.filter((_, i) => i % Math.ceil(l.length / 400) === 0) : l, ok = some.filter((o) => { if (!inside(o)) return false; const q = [0, 0, 0, 0]; for (const e of some) if (e !== o && off(e, o) < r * 0.45) q[(e.x > o.x ? 1 : 0) + (e.y > o.y ? 2 : 0)]++; return q.every((v) => v > 0); }), share = ({ x, y }: At): [number, number] => [x / w, y / h];
    return { points: apart(ok, most, r * 0.35, ok.reduce((a, o, i) => (off(o, m) < off(ok[a], m) ? i : a), 0)).map(share), on: l.filter(inside).map(share), off: other.map(share) };
  });
}
/** How well an outline agrees with the known details, from 1 down, and the places where it does not. */
export function fits(like: Uint8Array, w: number, h: number, aim: Aim): { sure: number; missed: At[]; spilled: At[] } {
  const look = ([x, y]: Points[0], r = 5) => { const a = Math.floor(x * w), b = Math.floor(y * h), n = Math.ceil(r / 5); let lo = 255, hi = 0; for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const u = a + Math.round((i * r) / n), v = b + Math.round((j * r) / n); if (u < 0 || v < 0 || u >= w || v >= h) continue; const l = like[u + v * w]; if (l < lo) lo = l; if (l > hi) hi = l; } return { x: x * w, y: y * h, lo, hi }; };
  // One odd detail means little; several next to each other mean that a part is missing, or that something else came along.
  const group = (l: At[]) => l.filter((o) => l.filter((e) => off(o, e) < Math.max(w, h) * 0.04).length > 2), missed = group(aim.on.map((p) => look(p, Math.max(5, (aim.near ?? 0) * Math.max(w, h)))).filter((o) => o.hi < 110)), spilled = group(aim.off.map((p) => look(p)).filter((o) => o.lo > 140));
  return { sure: 1 - missed.length / Math.max(20, aim.on.length) - spilled.length / Math.max(20, aim.on.length), missed, spilled };
}
/** Above this an outline is as good as it gets. */
export const FINE = 0.95;
/** Outline one picture, check the answer, and if something is missing or too much, point at that and try once more. */
export function careful(segment: (p: Points) => Uint8Array, aim: Aim, w: number, h: number): { like: Uint8Array; sure: number } {
  const like = segment(aim.points); if (aim.on.length < 12) return { like, sure: 1 }; const a = fits(like, w, h, aim); if (a.sure > FINE) return { like, sure: a.sure };
  const more = (l: At[], kind: 1 | 2): Points => apart(l, 4, Math.max(w, h) * 0.03).map((o) => [o.x / w, o.y / h, kind]), next = segment([...aim.points, ...more(a.missed, 1), ...more(a.spilled, 2)]), b = fits(next, w, h, aim);
  return b.sure > a.sure ? { like: next, sure: b.sure } : { like, sure: a.sure };
}
