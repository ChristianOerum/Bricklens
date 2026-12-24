import { shrink, type Pixels } from './detect.ts';
import { outline, reachable } from './mask.ts';
import type { Room } from './mat.ts';
import type { Motion } from './motion.ts';
import { centre, cholesky, project, ray, resized, type Camera } from './solve.ts';

/** Usual distance between camera and object in our own units; real size is unknown without the sheet and does not matter. */
const FAR = 400;
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: number[]) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Find the table and what the photos look at, then turn everything so the table is flat at height 0. */
export function settle(m: Motion, side: { w: number; h: number }[]): { cams: (Camera | null)[]; room: Room } | null {
  const on = m.cams.filter((c): c is Camera => !!c), C = on.map(centre), A = new Float64Array(9), b = new Float64Array(3);
  on.forEach((c, q) => { const d = c.R.slice(6, 9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const v = (i === j ? 1 : 0) - d[i] * d[j]; A[i * 3 + j] += v; b[i] += v * C[q][j]; } });
  const look = cholesky(A, b, 3); if (!look) return null; const aim = [...look], dist = C.map((c) => Math.hypot(...c.map((v, i) => v - aim[i]))).sort((p, q) => p - q)[C.length >> 1];
  const sky = unit([0, 1, 2].map((i) => on.reduce((s, c) => s - c.R[3 + i], 0))), P = m.spots.map((s) => s.p).filter((p) => Math.hypot(...p.map((v, i) => v - aim[i])) < dist * 1.6); if (P.length < 30) return null;
  let s = 5; const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296, tol = dist * 0.006, found: { n: number[]; d: number; c: number }[] = [];
  for (let it = 0; it < 1500; it++) {
    const [p, q, r] = [0, 0, 0].map(() => P[Math.floor(rnd() * P.length)]); let n = unit(cross(q.map((v, i) => v - p[i]), r.map((v, i) => v - p[i]))); if (dot(n, sky) < 0) n = n.map((v) => -v); if (!(dot(n, sky) > 0.75)) continue;
    const d = dot(n, p), up = dot(n, aim) - d; if (up < -dist * 0.12 || up > dist * 0.6 || C.some((c) => dot(n, c) < d)) continue;
    let c = 0; for (const v of P) if (Math.abs(dot(n, v) - d) < tol) c++; found.push({ n, d, c });
  }
  if (!found.length) return null; const most = Math.max(...found.map((f) => f.c)); if (most < 20) return null;
  // The table is the lowest flat thing with many spots; the top of a box may hold many too.
  let { n, d } = found.filter((f) => f.c > most * 0.5).sort((p, q) => dot(q.n, aim) - q.d - (dot(p.n, aim) - p.d) || q.c - p.c)[0];
  for (let k = 0; k < 5; k++) {
    const near = P.filter((v) => Math.abs(dot(n, v) - d) < tol), mid = [0, 1, 2].map((i) => near.reduce((t, v) => t + v[i], 0) / near.length), x = unit(cross(n, Math.abs(n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), y = cross(n, x); let xx = 1e-12, xy = 0, yy = 1e-12, xz = 0, yz = 0;
    for (const v of near) { const e = v.map((q, i) => q - mid[i]), a = dot(e, x), g = dot(e, y), z = dot(e, n); xx += a * a; xy += a * g; yy += g * g; xz += a * z; yz += g * z; }
    const D = xx * yy - xy * xy, u = (xz * yy - yz * xy) / D, w = (yz * xx - xz * xy) / D; n = unit(n.map((v, i) => v - u * x[i] - w * y[i])); d = dot(n, mid);
  }
  const f = FAR / dist, h = dot(n, aim) - d, o = aim.map((v, i) => v - h * n[i]), x = unit(cross(n, C[0].map((v, i) => v - o[i]))), z = cross(x, n), B = [x, n, z];
  const cams = m.cams.map((c) => c && { ...c, R: [0, 1, 2].flatMap((r) => B.map((e) => dot(c.R.slice(r * 3, r * 3 + 3), e))), t: c.t.map((v, r) => f * (v + dot(c.R.slice(r * 3, r * 3 + 3), o))) });
  // Room for the object: what stays in view in a usual photo.
  const half = m.cams.flatMap((c, i) => (c ? [Math.min(side[i].w, side[i].h) / 2 / c.f] : [])).sort((p, q) => p - q)[on.length >> 1] * FAR, wide = Math.min(170, half * 0.8);
  return { cams, room: { halfW: wide, halfD: wide, height: Math.max(80, h * f + half * 0.95) } };
}

/** The empty table as all photos together remember it. `sure` is 0 where nobody ever saw the bare table. */
export interface Table { n: number; cell: number; rgb: Uint8ClampedArray; sure: Uint8Array; gain: number[][] }
interface Shot { photo: Pixels; cam: Camera; /** Where the object was found so far. */ mask?: Uint8Array | null }
const REACH = 400, CELL = 1;
/** Colour alone never proves that a pixel is not the object: such scores start here. */
const WEAK = 52;
/** Marks a pixel that points at a part of the table nobody saw, most likely because the object stands there. */
const UNDER = -2;

export function clearTable(shots: Shot[], room: Room): Table {
  const n = Math.ceil((2 * REACH) / CELL), rgb = new Uint8ClampedArray(n * n * 3), sure = new Uint8Array(n * n), N = shots.length, C = shots.map((s) => centre(s.cam)), gain = shots.map(() => [1, 1, 1]);
  const look = (s: Shot, q: number, x: number, z: number, o: Float32Array, at: number): boolean => {
    const dx = x - C[q][0], dz = z - C[q][2]; if (C[q][1] < 0.1 * Math.hypot(dx, dz)) return false; const [u, v, d] = project(s.cam, x, 0, z), a = Math.floor(u), b = Math.floor(v), { w, h, data } = s.photo; if (d < 1 || a < 1 || b < 1 || a >= w - 1 || b >= h - 1) return false;
    const i = a + b * w; if (s.mask && (s.mask[i] || s.mask[i - 1] || s.mask[i + 1] || s.mask[i - w] || s.mask[i + w])) return false; for (let c = 0; c < 3; c++) o[at + c] = data[i * 4 + c] * gain[q][c]; return true;
  };
  const got = new Float32Array(N * 3), who = new Int32Array(N);
  const settleCell = (x: number, z: number, out: number[]): number => {
    let k = 0; for (let q = 0; q < N; q++) if (look(shots[q], q, x, z, got, k * 3)) who[k++] = q; if (k < 2) return 0;
    let best = 0, at = 0; for (let i = 0; i < k; i++) { let c = 0; for (let j = 0; j < k; j++) if (Math.abs(got[i * 3] - got[j * 3]) + Math.abs(got[i * 3 + 1] - got[j * 3 + 1]) + Math.abs(got[i * 3 + 2] - got[j * 3 + 2]) < 66) c++; if (c > best) { best = c; at = i; } }
    if (best < Math.max(2, k * 0.34)) return 0; let c = 0; const a = [got[at * 3], got[at * 3 + 1], got[at * 3 + 2]]; out[0] = out[1] = out[2] = 0;
    for (let j = 0; j < k; j++) if (Math.abs(a[0] - got[j * 3]) + Math.abs(a[1] - got[j * 3 + 1]) + Math.abs(a[2] - got[j * 3 + 2]) < 66) { for (let e = 0; e < 3; e++) out[e] += got[j * 3 + e]; c++; } for (let e = 0; e < 3; e++) out[e] /= c; return Math.min(255, Math.round((best / k) * 255));
  };
  // Photos differ in exposure: compare them on a coarse table first.
  const mean = [0, 0, 0];
  for (let round = 0; round < 2; round++) {
    const ratio: number[][][] = shots.map(() => [[], [], []]);
    for (let z = -REACH * 0.7; z < REACH * 0.7; z += 13) for (let x = -REACH * 0.7; x < REACH * 0.7; x += 13) { if (!settleCell(x, z, mean)) continue; const m = mean.slice(); shots.forEach((s, q) => { if (look(s, q, x, z, got, 0)) for (let c = 0; c < 3; c++) if (got[c] > 12 && got[c] < 246) ratio[q][c].push(m[c] / got[c]); }); }
    ratio.forEach((r, q) => r.forEach((l, c) => { if (l.length > 20) { l.sort((a, b) => a - b); gain[q][c] = Math.max(0.5, Math.min(2, gain[q][c] * l[l.length >> 1])); } }));
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = i + j * n; sure[q] = settleCell((i + 0.5) * CELL - REACH, (j + 0.5) * CELL - REACH, mean); if (sure[q]) { rgb[q * 3] = mean[0]; rgb[q * 3 + 1] = mean[1]; rgb[q * 3 + 2] = mean[2]; } }
  // Under the object every photo sees the object: a colour the open table never has is not table.
  const usual = new Float32Array(4096), key = (q: number) => ((rgb[q * 3] >> 4) << 8) | ((rgb[q * 3 + 1] >> 4) << 4) | (rgb[q * 3 + 2] >> 4); let all = 0;
  for (let q = 0; q < sure.length; q++) if (sure[q]) { const x = ((q % n) + 0.5) * CELL - REACH, z = (Math.floor(q / n) + 0.5) * CELL - REACH; if (Math.max(Math.abs(x) / room.halfW, Math.abs(z) / room.halfD) > 0.85) { usual[key(q)]++; all++; } }
  const spread = soften(usual); for (let q = 0; q < sure.length; q++) if (sure[q] && all) { const x = ((q % n) + 0.5) * CELL - REACH, z = (Math.floor(q / n) + 0.5) * CELL - REACH; if (Math.abs(x) < room.halfW * 0.85 && Math.abs(z) < room.halfD * 0.85 && spread[key(q)] < all * 0.00012) sure[q] = 0; }
  return { n, cell: CELL, rgb, sure, gain };
}
/** Spread a colour count over neighbouring shades. */
function soften(a: Float32Array): Float32Array { for (const st of [1, 16, 256]) { const o = new Float32Array(4096); for (let q = 0; q < 4096; q++) { const v = Math.floor(q / st) & 15; o[q] = a[q] * 0.5 + (v ? a[q - st] * 0.25 : 0) + (v < 15 ? a[q + st] * 0.25 : 0); } a = o; } return a; }

/** How much each pixel looks like the object, 0 to 255, by comparing with the empty table and with typical colours. */
export function standsOut(p: Pixels, cam: Camera, table: Table, q: number, room: Room, known?: Uint8Array | null): Uint8Array {
  const { w, h, data } = p, N = w * h, out = new Uint8Array(N), reach = reachable(cam, w, h, room), C = centre(cam), g = table.gain[q], diff = new Int16Array(N).fill(-1), { n, cell, rgb, sure } = table;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w; if (known && !reach[i]) continue; const d = ray(cam, x + 0.5, y + 0.5); if (d[1] >= -1e-6) continue; const s = -C[1] / d[1], a = Math.floor((C[0] + d[0] * s + REACH) / cell), b = Math.floor((C[2] + d[2] * s + REACH) / cell); if (a < 3 || b < 3 || a >= n - 3 || b >= n - 3) continue; if (!sure[a + b * n]) { diff[i] = UNDER; continue; }
    // Seen at a low angle one pixel covers many cells; accept any shade found close by.
    const len = Math.hypot(d[0], d[1], d[2]), r = Math.min(3, Math.max(1, Math.round((len * s * len) / -d[1] / cam.f / cell / 2))); let e = 0;
    for (let c = 0; c < 3; c++) { let lo = 255, hi = 0; for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) { const k = a + u + (b + v) * n; if (!sure[k]) continue; const z = rgb[k * 3 + c]; if (z < lo) lo = z; if (z > hi) hi = z; } const v = data[i * 4 + c] * g[c], m = v < lo * 0.9 ? lo * 0.9 - v : v > hi * 1.06 ? v - hi * 1.06 : 0; e += m * m; }
    diff[i] = Math.min(255, Math.max(0, (Math.sqrt(e) - 8) * 6));
  }
  const fore = new Float32Array(4096), back = new Float32Array(4096), key = (i: number) => ((data[i * 4] >> 4) << 8) | ((data[i * 4 + 1] >> 4) << 4) | (data[i * 4 + 2] >> 4); let nf = 1, nb = 1;
  for (let i = 0; i < N; i++) { if (reach[i] && diff[i] > 190 && (!known || known[i])) { fore[key(i)]++; nf++; } else if (!reach[i] || (known && !known[i]) || (diff[i] >= 0 && diff[i] < 40)) { back[key(i)]++; nb++; } }
  const F = soften(fore), K = soften(back), like = new Float32Array(4096).map((_, k) => { const a = F[k] / nf, b = K[k] / nb; return (a + 2e-5) / (a + b + 4e-5); });
  for (let i = 0; i < N; i++) { if (!reach[i]) continue; const c = like[key(i)]; out[i] = diff[i] === UNDER ? WEAK + 40 + 145 * c : diff[i] < 0 ? WEAK + 145 * c : Math.max(0, Math.min(255, diff[i] + (c - 0.5) * 110)); }
  return out;
}
/** Spots that look like the object in nearly all photos, as a list of centres with the grid step. */
function agree(shots: Shot[], likes: Uint8Array[], room: Room, loose = 0.22): { p: number[][]; s: number } {
  const s = Math.max(room.halfW, room.halfD, room.height / 2) / 38, nx = Math.ceil((2 * room.halfW) / s), ny = Math.ceil(room.height / s), nz = Math.ceil((2 * room.halfD) / s), L = nx * nz, full = new Uint8Array(L * ny), K = 4;
  const small = shots.map(({ photo: { w, h } }, q) => { const W = Math.floor(w / K), H = Math.floor(h / K), o = new Float32Array(W * H); for (let y = 0; y < H * K; y++) for (let x = 0; x < W * K; x++) o[Math.floor(x / K) + Math.floor(y / K) * W] += likes[q][x + y * w] / (255 * K * K); return { W, H, o }; });
  for (let j = 0, i = 0; j < ny; j++) for (let k = 0; k < nz; k++) for (let e = 0; e < nx; e++, i++) {
    const x = (e + 0.5) * s - room.halfW, y = (j + 0.5) * s, z = (k + 0.5) * s - room.halfD; let seen = 0, sum = 0, bad = 0;
    for (let q = 0; q < shots.length; q++) { const [u, v, d] = project(shots[q].cam, x, y, z), { W, H, o } = small[q], a = Math.floor(u / K), b = Math.floor(v / K); if (d < 1 || a < 0 || b < 0 || a >= W || b >= H) continue; const l = o[a + b * W]; seen++; sum += l; if (l < WEAK / 255) bad++; }
    if (seen >= shots.length * 0.5 && bad <= Math.max(1, seen * loose) && sum > seen * 0.52) full[i] = 1;
  }
  // Only the biggest connected piece is the object.
  const id = new Int32Array(full.length), st: number[] = []; let best = 0, top = 0, c = 0;
  for (let i = 0; i < full.length; i++) if (full[i] && !id[i]) { c++; let n = 0; id[i] = c; st.push(i); while (st.length) { const q = st.pop()!, x = q % nx, z = ((q % L) / nx) | 0, y = (q / L) | 0; n++; for (const [ok, d] of [[x > 0, -1], [x < nx - 1, 1], [z > 0, -nx], [z < nz - 1, nx], [y > 0, -L], [y < ny - 1, L]] as [boolean, number][]) if (ok && full[q + d] && !id[q + d]) { id[q + d] = c; st.push(q + d); } } if (n > top) { top = n; best = c; } }
  const p: number[][] = []; for (let i = 0; i < full.length; i++) if (best && id[i] === best) p.push([(i % nx + 0.5) * s - room.halfW, (((i / L) | 0) + 0.5) * s, ((((i % L) / nx) | 0) + 0.5) * s - room.halfD]); return { p, s };
}
/** The part of a photo where the given spots appear, with a margin of `more` steps. */
function cover({ cam, photo: { w, h } }: Shot, { p, s }: { p: number[][]; s: number }, more: number): Uint8Array {
  const m = new Uint8Array(w * h); for (const [x, y, z] of p) { const [u, v, d] = project(cam, x, y, z); if (d < 1) continue; const r = (cam.f * s * (0.5 + more)) / d; for (let b = Math.max(0, Math.floor(v - r)); b <= Math.min(h - 1, v + r); b++) m.fill(1, b * w + Math.max(0, Math.floor(u - r)), b * w + Math.max(0, Math.min(w, Math.ceil(u + r)))); } return m;
}

export interface Apart { cams: Camera[]; room: Room; likes: Uint8Array[]; gain: number[][] }
/** Tell the object from its surroundings in all photos together. */
export function takeApart(photos: Pixels[], cams: Camera[], room: Room, progress: (f: number) => void = () => {}): Apart | null {
  const half = photos.map((p) => shrink(p, Math.round(Math.max(p.w, p.h) / 2))); let shots: Shot[] = half.map((photo, i) => ({ photo, cam: resized(cams[i], photo.w / photos[i].w) })), likes: Uint8Array[] = [], gain: number[][] = [];
  for (let round = 0; round < 3; round++) {
    const table = clearTable(shots, room); gain = table.gain;
    likes = shots.map((s, q) => { progress((round + (q + 1) / shots.length) / 3); return standsOut(s.photo, s.cam, table, q, room, s.mask); });
    const found = agree(shots, likes, room); if (found.p.length < 40) return null;
    if (round === 2) { shots.forEach((s, q) => { const near = cover(s, found, 2); likes[q].forEach((_, i) => { if (!near[i]) likes[q][i] = 0; }); }); break; }
    // Move the middle of the room to the object and make the room fit it.
    const lo = [0, 1, 2].map((a) => found.p.reduce((m, v) => Math.min(m, v[a]), 1e9)), hi = [0, 1, 2].map((a) => found.p.reduce((m, v) => Math.max(m, v[a]), -1e9)), o = [(lo[0] + hi[0]) / 2, 0, (lo[2] + hi[2]) / 2], pad = found.s * 3;
    // The first round works on small copies; after that every pixel counts.
    if (!round) shots = shots.map((s, i) => ({ photo: photos[i], cam: resized(s.cam, photos[i].w / s.photo.w) }));
    else likes.forEach((l, q) => { const near = cover(shots[q], found, 1.5); for (let i = 0; i < l.length; i++) if (!near[i]) l[i] = 0; });
    shots = shots.map((s, q) => ({ ...s, mask: round ? outline(likes[q], s.photo.w, s.photo.h, 50) : cover(s, found, 0.8) })); room = { halfW: (hi[0] - lo[0]) / 2 + pad, halfD: (hi[2] - lo[2]) / 2 + pad, height: hi[1] + pad };
    shots = shots.map((s) => ({ ...s, cam: { ...s.cam, t: s.cam.t.map((v, r) => v + s.cam.R[r * 3] * o[0] + s.cam.R[r * 3 + 2] * o[2]) } }));
  }
  return { cams: shots.map((s) => s.cam), room, likes, gain };
}
/** The photo with its exposure evened out. */
export function evened(p: Pixels, gain: number[]): Pixels { const o = new Uint8ClampedArray(p.data.length); for (let i = 0; i < o.length; i += 4) { for (let c = 0; c < 3; c++) o[i + c] = p.data[i + c] * gain[c]; o[i + 3] = 255; } return { w: p.w, h: p.h, data: o }; }
