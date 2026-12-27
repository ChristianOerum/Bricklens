import { beyond, edges } from './mask.ts';
import type { Room } from './room.ts';
import { project, type Camera } from './solve.ts';

/** An outline with its camera, for a picture of the same size. */
export interface Seen { w: number; h: number; like: Uint8Array; cam: Camera }
/** Right outlines get less than half of this wrong, because cameras are never exact. */
export const WRONG = 0.012;
const bits = (v: number) => { let n = 0; for (; v; v &= v - 1) n++; return n; };
/**
 * Which outlines are wrong. The shape that all right outlines have in common fills every one of them. Where one outline
 * shows something that did not make it into the shape, others have ruled it out: whoever did so for no good reason
 * missed a part. When nearly everybody rules it out, the outline itself took something along that is not the object.
 * Returns for each outline which share of the object it gets wrong, and places inside the object by the right ones.
 */
export function blame(list: Seen[], room: Room): { wrong: number[]; inside: number[][] } {
  const W = room.halfW * 1.5, D = room.halfD * 1.5, a = search(list, [-W, 0, -D], [W, room.height * 1.3, D]); if (a.inside.length < 20) return a;
  // Now that it is known where the object is, look closer: thin parts do not show at first.
  const lo = [0, 1, 2].map((k) => Math.min(...a.inside.map((p) => p[k]))), hi = [0, 1, 2].map((k) => Math.max(...a.inside.map((p) => p[k]))), pad = Math.max(...hi.map((v, k) => v - lo[k])) * 0.25 + a.s * 2, b = search(list, lo.map((v, k) => (k === 1 ? Math.max(0, v - pad) : v - pad)), hi.map((v) => v + pad));
  return b.inside.length > 40 ? b : a;
}
function search(list: Seen[], lo: number[], hi: number[]): { wrong: number[]; inside: number[][]; s: number } {
  const n = list.length, s = Math.max(...hi.map((v, k) => v - lo[k])) / 68, [nx, ny, nz] = hi.map((v, k) => Math.max(3, Math.ceil((v - lo[k]) / s)));
  // Outlines are compared in blocks, larger for a larger object. Blocks where any pixel (`any`) or every pixel (`all`) belongs to the outline. The first forgives small errors of cameras and edges.
  const maps = list.map(({ w, h, like, cam }) => {
    let area = 0; for (const v of like) if (v > 127) area++; const far = Math.max(1, project(cam, (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2)[2]), K = Math.max(2, Math.ceil((s * cam.f) / far), Math.min(10, Math.round(Math.sqrt(area) / 28))), W = Math.ceil(w / K), H = Math.ceil(h / K), hit = new Uint8Array(W * H), all = new Uint8Array(W * H).fill(1), any = new Uint8Array(W * H); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = Math.floor(x / K) + Math.floor(y / K) * W; if (like[x + y * w] > 127) hit[i] = 1; else all[i] = 0; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (hit[x + y * W]) for (let b = Math.max(0, y - 1); b <= Math.min(H - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(W - 1, x + 1); a++) any[a + b * W] = 1;
    return { K, W, H, any, all, side: edges(like, w, h, 127) };
  });
  // Who rules out each place, one bit per outline.
  const no = new Uint32Array(nx * ny * nz), few = new Uint8Array(no.length), at = list.map(() => new Int32Array(no.length).fill(-1)), place = (i: number) => [lo[0] + ((i % nx) + 0.5) * s, lo[1] + (Math.floor(i / (nx * nz)) + 0.5) * s, lo[2] + (Math.floor((i % (nx * nz)) / nx) + 0.5) * s];
  for (let i = 0; i < no.length; i++) { const [x, y, z] = place(i); let v = 0, seen = 0; for (let q = 0; q < n; q++) { const { w, h, cam } = list[q], m = maps[q], [a, b, d] = project(cam, x, y, z); if (d < 1) continue; if (a < 0 || b < 0 || a >= w || b >= h) { if (beyond(a, b, w, h, m.side)) v |= 1 << q; continue; } seen++; const k = Math.floor(a / m.K) + Math.floor(b / m.K) * m.W; at[q][i] = k; if (!m.any[k]) v |= 1 << q; } no[i] = v; few[i] = seen < n * 0.5 ? 255 : bits(v >>> 0); }
  const wrong = list.map(() => 0); let ok = 0; for (let q = 0; q < n; q++) ok |= 1 << q;
  // Set the worst aside first and look again: a wrong outline also puts blame on right ones, and several may share the blame for the same place.
  for (let round = 0; round < 8; round++) { const now = list.map(() => 0); list.forEach((_, g) => { if (!((ok >>> g) & 1)) return;
    // For each block of this outline the place behind it that the fewest others rule out. A place covers a little more than its own block.
    const { W, H, all } = maps[g], best = new Int32Array(W * H).fill(-1), least = new Uint8Array(W * H).fill(255); for (let i = 0; i < no.length; i++) { const k = at[g][i]; if (k < 0 || few[i] === 255 || (no[i] >>> g) & 1) continue; const c = round ? bits((no[i] & ok) >>> 0) : few[i]; const x = k % W, y = (k / W) | 0; for (let b = Math.max(0, y - 1); b <= Math.min(H - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(W - 1, x + 1); a++) { const o = a + b * W; if (c < least[o]) { least[o] = c; best[o] = i; } } }
    let size = 0; for (const v of all) size += v; if (!size) { now[g] = 1; return; }
    for (let k = 0; k < all.length; k++) if (all[k]) { const i = best[k], c = i < 0 ? n : least[k]; if (!c) continue; if (c > n * 0.5) now[g] += 1 / size; else for (let q = 0; q < n; q++) if (((no[i] & ok) >>> q) & 1) now[q] += 1 / size / (n - c); }
  }); const worst = Math.max(...now); now.forEach((v, q) => { if ((ok >>> q) & 1) { wrong[q] = v; if (v >= Math.max(WRONG, worst * 0.5)) ok &= ~(1 << q); } }); if (worst < WRONG) break; }
  const full = new Uint8Array(no.length); for (let i = 0; i < no.length; i++) if (few[i] !== 255 && !(no[i] & ok)) full[i] = 1;
  const P = nx * nz, deep: number[] = [], some: number[] = []; for (let i = P; i < full.length - P; i++) if (full[i]) { some.push(i); if (full[i - 1] && full[i + 1] && full[i - nx] && full[i + nx] && full[i + P]) deep.push(i); } const l = deep.length > 60 ? deep : some, step = Math.max(1, Math.ceil(l.length / 600));
  return { wrong, s, inside: l.filter((_, i) => i % step === 0).map(place) };
}
