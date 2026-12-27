import { shrink, type Pixels } from './pixels.ts';
import type { Features } from './features.ts';
import { reach } from './carve.ts';
import { beyond, edges, outline, reachable } from './mask.ts';
import type { Room } from './room.ts';
import type { Motion } from './motion.ts';
import { centre, cholesky, project, ray, resized, type Camera } from './solve.ts';

/** Usual distance between camera and object in our own units; real size is unknown and does not matter. */
const FAR = 400;
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: number[]) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** A flat surface as its upward direction and height along it. */
interface Flat { n: number[]; d: number }
type Rays = { C: number[]; dirs: Float32Array }[];
/** Find a nearly bare table: at the right height, the few crumbs and scratches seen by many photos fall on the same places. */
function sweep(m: Motion, feats: Features[], aim: number[], sky: number[], dist: number): (Flat & { marks: number[][] }) | null {
  // Details with a known place, mostly on the object, only count for surfaces that pass through them.
  const known = m.cams.map(() => new Set<number>()); for (const { seen } of m.spots) for (const [c, f] of seen) known[c].add(f);
  const all: Rays = m.cams.flatMap((c, q) => { if (!c) return []; const F = feats[q], o: number[] = []; for (let i = 0; i < F.n; i++) { if (known[q].has(i)) continue; const d = ray(c, F.x[i], F.y[i]), l = Math.hypot(...d); if (dot(d, sky) < -0.2 * l) o.push(d[0] / l, d[1] / l, d[2] / l); } return [{ C: centre(c), dirs: Float32Array.from(o) }]; });
  const near = m.spots.filter(({ p, seen }) => seen.length > 4 && Math.hypot(...p.map((v, i) => v - aim[i])) < dist), wide = dist * 0.1, many = Math.max(5, all.length * 0.09), G = 512, last = new Int32Array(G * G), hits = new Uint8Array(G * G), tile = new Uint8Array(1024), far = (dist * 0.9) ** 2, own = (dist * 0.22) ** 2;
  const score = ({ n, d }: Flat, cell: number): number => {
    const x = unit(cross(n, Math.abs(n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), y = cross(n, x), ax = dot(aim, x), ay = dot(aim, y); last.fill(-1); hits.fill(0); tile.fill(0); let sum = 0;
    // Marks spread over the table count, not many on one spot, and those in the middle hardly: there the object stands.
    const mark = (u: number, v: number) => { const t = (Math.floor(u / wide) + 16) * 32 + Math.floor(v / wide) + 16; if (tile[t] < (u * u + v * v < own ? 1 : 3)) { tile[t]++; sum++; } };
    for (const { p } of near) if (Math.abs(dot(n, p) - d) < cell * 0.7) mark(dot(p, x) - ax, dot(p, y) - ay);
    all.forEach(({ C, dirs }, q) => { const up = dot(n, C) - d, cx = dot(C, x) - ax, cy = dot(C, y) - ay; if (up <= 0) return; for (let i = 0; i < dirs.length; i += 3) {
      const a = dirs[i], b = dirs[i + 1], c = dirs[i + 2], down = -(a * n[0] + b * n[1] + c * n[2]); if (down < 0.2) continue; const s = up / down, u = cx + s * (a * x[0] + b * x[1] + c * x[2]), v = cy + s * (a * y[0] + b * y[1] + c * y[2]); if (u * u + v * v > far) continue;
      const k = (Math.floor(u / cell) + G / 2) * G + Math.floor(v / cell) + G / 2; if (last[k] === q) continue; last[k] = q; if (++hits[k] === Math.ceil(many)) mark(u, v);
    } }); return sum;
  };
  // The average photo is only roughly level, so small tilts are tried along with every height.
  const x = unit(cross(sky, Math.abs(sky[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), y = cross(sky, x), list: (Flat & { s: number })[] = [];
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) { const n = unit(sky.map((v, a) => v + 0.025 * (i * x[a] + j * y[a]))); for (let h = -0.1; h < 0.5; h += 0.01) { const f = { n, d: dot(n, aim) - h * dist }; list.push({ ...f, s: score(f, dist * 0.02) }); } }
  let best: (Flat & { s: number }) | null = null;
  for (const start of list.sort((a, b) => b.s - a.s).slice(0, 12)) {
    let f: Flat & { s: number } = start;
    for (const [step, cell] of [[0.012, 0.012], [0.006, 0.008], [0.003, 0.005], [0.0015, 0.005]]) {
      f = { ...f, s: score(f, cell * dist) };
      for (let round = 0; round < 4; round++) { const u = unit(cross(f.n, Math.abs(f.n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), v = cross(f.n, u), h = dot(f.n, aim) - f.d; let win = f; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { if (!i && !j && !k) continue; const n = unit(f.n.map((w, a) => w + step * (i * u[a] + j * v[a]))), g = { n, d: dot(n, aim) - h - k * step * 0.4 * dist }, s = score(g, cell * dist); if (s > win.s) win = { ...g, s }; } if (win === f) break; f = win; }
    }
    if (!best || f.s > best.s) best = f;
  }
  if (!best || best.s < 6) return null;
  // Work out where each mark really is: the point closest to all lines of sight that meet there.
  const { n, d } = best, u = unit(cross(n, Math.abs(n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), v = cross(n, u), cell = dist * 0.02, meet = new Map<string, Map<number, { C: number[]; r: number[] }>>(), marks: number[][] = [];
  all.forEach(({ C, dirs }, q) => { for (let i = 0; i < dirs.length; i += 3) { const r = [dirs[i], dirs[i + 1], dirs[i + 2]], down = -dot(n, r); if (down < 0.2) continue; const p = C.map((c, a) => c + (r[a] * (dot(n, C) - d)) / down); if (Math.hypot(...p.map((w, a) => w - aim[a])) > dist) continue; const k = `${Math.floor(dot(p, u) / cell)},${Math.floor(dot(p, v) / cell)}`; if (!meet.has(k)) meet.set(k, new Map()); meet.get(k)!.set(q, { C, r }); } });
  for (const m of meet.values()) {
    let l = [...m.values()]; for (let round = 0; round < 4 && l.length >= many; round++) {
      const A = new Float64Array(9), b = new Float64Array(3); for (const { C, r } of l) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const w = (i === j ? 1 : 0) - r[i] * r[j]; A[i * 3 + j] += w; b[i] += w * C[j]; }
      const s = cholesky(A, b, 3); if (!s) break; const p = [...s], miss = ({ C, r }: { C: number[]; r: number[] }) => { const e = p.map((w, i) => w - C[i]), t = dot(e, r); return Math.sqrt(Math.max(0, dot(e, e) - t * t)); }, off = l.map(miss).sort((a, b) => a - b), mid = off[off.length >> 1];
      if (round === 3) { if (mid < dist * 0.002) marks.push(p); break; } l = l.filter((o) => miss(o) <= Math.max(mid * 2, dist * 0.002));
    }
  }
  return { n, d, marks };
}
/** Which way is up. People hold the camera level, so its sideways direction is horizontal in every picture, however far they walked around. */
function upwards(on: Camera[]): number[] {
  const tops = unit([0, 1, 2].map((i) => on.reduce((s, c) => s - c.R[3 + i], 0))), A = new Float64Array(9);
  // From nearly one spot the sideways directions are all alike; then the top of the pictures decides.
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i * 3 + j] = on.reduce((s, c) => s + c.R[i] * c.R[j], 0) + on.length * 0.02 * ((i === j ? 1.001 : 0) - tops[i] * tops[j]);
  let up = tops; for (let k = 0; k < 12; k++) { const x = cholesky(A.slice(), Float64Array.from(up), 3); if (!x) return tops; up = unit([...x]); } return dot(up, tops) < 0 ? up.map((v) => -v) : up;
}
/** A detail with a known place in space, and where in which pictures it was seen. */
export interface Spot { p: number[]; seen: [picture: number, u: number, v: number][] }
/** Find the table and what the photos look at, then turn everything so the table is flat at height 0. */
export function settle(m: Motion, side: { w: number; h: number }[], feats: Features[]): { cams: (Camera | null)[]; room: Room; /** Height of the point that the pictures look at. */ mid: number; spots: Spot[] } | null {
  const on = m.cams.filter((c): c is Camera => !!c), C = on.map(centre), A = new Float64Array(9), b = new Float64Array(3);
  on.forEach((c, q) => { const d = c.R.slice(6, 9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const v = (i === j ? 1 : 0) - d[i] * d[j]; A[i * 3 + j] += v; b[i] += v * C[q][j]; } });
  const look = cholesky(A, b, 3); if (!look) return null; const aim = [...look], dist = C.map((c) => Math.hypot(...c.map((v, i) => v - aim[i]))).sort((p, q) => p - q)[C.length >> 1];
  const sky = upwards(on), P = m.spots.map((s) => s.p).filter((p) => Math.hypot(...p.map((v, i) => v - aim[i])) < dist * 1.6); let flat: Flat | null = null;
  let s = 5; const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296, tol = dist * 0.006, found: { n: number[]; d: number; c: number }[] = [];
  if (P.length >= 30) for (let it = 0; it < 1500; it++) {
    const [p, q, r] = [0, 0, 0].map(() => P[Math.floor(rnd() * P.length)]); let n = unit(cross(q.map((v, i) => v - p[i]), r.map((v, i) => v - p[i]))); if (dot(n, sky) < 0) n = n.map((v) => -v); if (!(dot(n, sky) > 0.75)) continue;
    const d = dot(n, p), up = dot(n, aim) - d; if (up < -dist * 0.12 || up > dist * 0.6 || C.some((c) => dot(n, c) < d)) continue;
    let c = 0; for (const v of P) if (Math.abs(dot(n, v) - d) < tol) c++; found.push({ n, d, c });
  }
  const most = Math.max(0, ...found.map((f) => f.c));
  // The table is the lowest flat thing with many spots; the top of a box may hold many too.
  const broad = ({ n, d }: Flat) => new Set(P.filter((v) => Math.abs(dot(n, v) - d) < tol).map((v) => v.map((q, i) => Math.round((q - aim[i]) / (dist * 0.12))).join())).size;
  if (most >= 60) flat = found.filter((f) => f.c > most * 0.5 && broad(f) >= 20).sort((p, q) => dot(q.n, aim) - q.d - (dot(p.n, aim) - p.d) || q.c - p.c)[0] ?? null;
  let on3 = P, near3 = tol; if (!flat) { const bare = sweep(m, feats, aim, sky, dist); if (bare) { flat = bare; on3 = bare.marks; near3 = dist * 0.02; }
    else { // Nothing on the table at all: it must be right under the lowest details of the object.
      const lows = (often: number) => m.spots.filter(({ p, seen }) => seen.length >= often && Math.hypot(...p.map((v, i) => v - aim[i])) < dist * 0.35).map(({ p }) => dot(sky, p)).sort((a, b) => a - b), sure = lows(4), low = sure.length < 25 ? lows(3) : sure; flat = { n: sky, d: low.length < 12 ? dot(sky, aim) - dist * 0.15 : low[Math.floor(low.length * 0.02)] - dist * 0.01 }; on3 = [];
    } } let { n, d } = flat;
  for (let k = 0; k < 5; k++, near3 = Math.max(tol, near3 * 0.6)) {
    const near = on3.filter((v) => Math.abs(dot(n, v) - d) < near3); if (near.length < 6) break; const mid = [0, 1, 2].map((i) => near.reduce((t, v) => t + v[i], 0) / near.length), x = unit(cross(n, Math.abs(n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), y = cross(n, x); let xx = 1e-12, xy = 0, yy = 1e-12, xz = 0, yz = 0;
    for (const v of near) { const e = v.map((q, i) => q - mid[i]), a = dot(e, x), g = dot(e, y), z = dot(e, n); xx += a * a; xy += a * g; yy += g * g; xz += a * z; yz += g * z; }
    const D = xx * yy - xy * xy, u = (xz * yy - yz * xy) / D, w = (yz * xx - xz * xy) / D; n = unit(n.map((v, i) => v - u * x[i] - w * y[i])); d = dot(n, mid);
  }
  const f = FAR / dist, h = dot(n, aim) - d, o = aim.map((v, i) => v - h * n[i]), x = unit(cross(n, C[0].map((v, i) => v - o[i]))), z = cross(x, n), B = [x, n, z];
  const cams = m.cams.map((c) => c && { ...c, R: [0, 1, 2].flatMap((r) => B.map((e) => dot(c.R.slice(r * 3, r * 3 + 3), e))), t: c.t.map((v, r) => f * (v + dot(c.R.slice(r * 3, r * 3 + 3), o))) });
  // Room for the object: what stays in view in a usual photo.
  const half = m.cams.flatMap((c, i) => (c ? [Math.min(side[i].w, side[i].h) / 2 / c.f] : [])).sort((p, q) => p - q)[on.length >> 1] * FAR, wide = Math.min(170, half * 0.8);
  const spots = m.spots.map(({ p, seen }): Spot => { const e = p.map((v, i) => v - o[i]); return { p: B.map((b) => f * dot(b, e)), seen: seen.map(([c, i]) => [c, feats[c].x[i], feats[c].y[i]]) }; });
  return { cams, spots, mid: h * f, room: { halfW: wide, halfD: wide, height: Math.max(80, h * f + half * 0.95) } };
}

/** How a photo must be brightened to match the others: per colour, and changing smoothly over the photo. All as logarithms. */
export interface Light { c: number[]; p: number[]; lo: number; hi: number }
const EVEN = (): Light => ({ c: [0, 0, 0], p: [0, 0, 0, 0, 0], lo: 0, hi: 0 });
const tone = ({ p, lo, hi }: Light, x: number, y: number) => Math.max(lo, Math.min(hi, p[0] * x + p[1] * y + p[2] * x * x + p[3] * x * y + p[4] * y * y));
/** Fit the light of one photo to the wanted changes at a number of places; odd places, such as the object, are ignored. */
function fit(l: { x: number; y: number; r: number[] }[]): Light {
  const w = l.map(() => 1), s = [0, 0, 0, 0, 0, 0], base = (x: number, y: number) => [1, x, y, x * x, x * y, y * y], g = l.map((o) => (o.r[0] + o.r[1] + o.r[2]) / 3);
  for (let round = 0; round < 6; round++) {
    const A = new Float64Array(36), b = new Float64Array(6); l.forEach((o, k) => { const e = base(o.x, o.y); for (let i = 0; i < 6; i++) { b[i] += w[k] * e[i] * g[k]; for (let j = 0; j < 6; j++) A[i * 6 + j] += w[k] * e[i] * e[j]; } }); for (let i = 0; i < 6; i++) A[i * 7] += i ? 0.02 * l.length * (i > 2 ? 0.1 : 0.03) : 1e-6;
    const x = cholesky(A, b, 6); if (!x) break; for (let i = 0; i < 6; i++) s[i] = x[i]; l.forEach((o, k) => { const e = base(o.x, o.y).reduce((t, v, i) => t + v * s[i], 0) - g[k]; w[k] = 1 / (1 + (e / 0.08) ** 2); });
  }
  const p = s.slice(1), raw = { c: [0, 0, 0], p, lo: -9, hi: 9 }, v = l.map((o) => tone(raw, o.x, o.y)).sort((a, b) => a - b), lo = v[Math.floor(v.length * 0.02)], hi = v[Math.floor(v.length * 0.98)], out: Light = { c: [0, 0, 0], p, lo, hi };
  out.c = [0, 1, 2].map((c) => { const d = l.map((o) => o.r[c] - tone(out, o.x, o.y)).sort((a, b) => a - b); return d[d.length >> 1]; }); return out;
}
/** The brightening for every pixel. */
function field(g: Light, w: number, h: number): Float32Array { const o = new Float32Array(w * h), G = 8; for (let y = 0; y < h; y += G) for (let x = 0; x < w; x += G) { const v = Math.exp(tone(g, (x + G / 2) / w - 0.5, (y + G / 2) / h - 0.5)); for (let b = y; b < Math.min(h, y + G); b++) o.fill(v, b * w + x, b * w + Math.min(w, x + G)); } return o; }

/** The empty table as all photos together remember it. `sure` is 0 where nobody ever saw the bare table. */
export interface Table { n: number; cell: number; rgb: Uint8ClampedArray; sure: Uint8Array; gain: Light[] }
interface Shot { photo: Pixels; cam: Camera; /** Where the object was found so far. */ mask?: Uint8Array | null }
const REACH = 400, CELL = 1;
/** Colour alone never proves that a pixel is not the object: such scores start here. */
const WEAK = 52;
/** Marks a pixel that points at a part of the table nobody saw, most likely because the object stands there. */
const UNDER = -2;

export function clearTable(shots: Shot[], room: Room): Table {
  const n = Math.ceil((2 * REACH) / CELL), rgb = new Uint8ClampedArray(n * n * 3), sure = new Uint8Array(n * n), N = shots.length, C = shots.map((s) => centre(s.cam)), gain = shots.map(EVEN); let paint: Float32Array[] | null = null;
  const look = (s: Shot, q: number, x: number, z: number, o: Float32Array, at: number): boolean => {
    const dx = x - C[q][0], dz = z - C[q][2]; if (C[q][1] < 0.1 * Math.hypot(dx, dz)) return false; const [u, v, d] = project(s.cam, x, 0, z), a = Math.floor(u), b = Math.floor(v), { w, h, data } = s.photo; if (d < 1 || a < 1 || b < 1 || a >= w - 1 || b >= h - 1) return false;
    const i = a + b * w; if (s.mask && (s.mask[i] || s.mask[i - 1] || s.mask[i + 1] || s.mask[i - w] || s.mask[i + w])) return false; const l = paint ? paint[q][i] : 1; for (let c = 0; c < 3; c++) o[at + c] = data[i * 4 + c] * (paint ? l * Math.exp(gain[q].c[c]) : 1); return true;
  };
  const got = new Float32Array(N * 3), who = new Int32Array(N);
  const settleCell = (x: number, z: number, out: number[]): number => {
    let k = 0; for (let q = 0; q < N; q++) if (look(shots[q], q, x, z, got, k * 3)) who[k++] = q; if (k < 2) return 0;
    let best = 0, at = 0; for (let i = 0; i < k; i++) { let c = 0; for (let j = 0; j < k; j++) if (Math.abs(got[i * 3] - got[j * 3]) + Math.abs(got[i * 3 + 1] - got[j * 3 + 1]) + Math.abs(got[i * 3 + 2] - got[j * 3 + 2]) < 66) c++; if (c > best) { best = c; at = i; } }
    if (best < Math.max(2, k * 0.34)) return 0; let c = 0; const a = [got[at * 3], got[at * 3 + 1], got[at * 3 + 2]]; out[0] = out[1] = out[2] = 0;
    for (let j = 0; j < k; j++) if (Math.abs(a[0] - got[j * 3]) + Math.abs(a[1] - got[j * 3 + 1]) + Math.abs(a[2] - got[j * 3 + 2]) < 66) { for (let e = 0; e < 3; e++) out[e] += got[j * 3 + e]; c++; } for (let e = 0; e < 3; e++) out[e] /= c; return Math.min(255, Math.round((best / k) * 255));
  };
  // Photos differ in exposure, and a lamp on the phone lights every photo differently: compare them on a coarse table first.
  const mean = [0, 0, 0], places: { q: number; x: number; y: number; c: number[] }[][] = [];
  for (let z = -REACH * 0.8; z < REACH * 0.8; z += 14) for (let x = -REACH * 0.8; x < REACH * 0.8; x += 14) { const l: (typeof places)[0] = []; shots.forEach((s, q) => { if (!look(s, q, x, z, got, 0) || Math.min(got[0], got[1], got[2]) < 6 || Math.max(got[0], got[1], got[2]) > 247) return; const [u, v] = project(s.cam, x, 0, z); l.push({ q, x: u / s.photo.w - 0.5, y: v / s.photo.h - 0.5, c: [Math.log(got[0]), Math.log(got[1]), Math.log(got[2])] }); }); if (l.length > 2) places.push(l); }
  const mid = (l: number[]) => { l.sort((p, q) => p - q); return l[l.length >> 1]; };
  for (let round = 0; round < 5; round++) {
    const own: { x: number; y: number; r: number[] }[][] = shots.map(() => []);
    for (const l of places) { const m = [0, 1, 2].map((c) => mid(l.map((o) => o.c[c] + tone(gain[o.q], o.x, o.y) + gain[o.q].c[c]))); for (const o of l) own[o.q].push({ x: o.x, y: o.y, r: m.map((v, c) => v - o.c[c]) }); }
    own.forEach((l, q) => { if (l.length < 20) return; gain[q] = fit(l); });
  }
  paint = gain.map((g, q) => field(g, shots[q].photo.w, shots[q].photo.h));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = i + j * n; sure[q] = settleCell((i + 0.5) * CELL - REACH, (j + 0.5) * CELL - REACH, mean); if (sure[q]) { rgb[q * 3] = mean[0]; rgb[q * 3 + 1] = mean[1]; rgb[q * 3 + 2] = mean[2]; } }
  // After a short walk part of the table was behind the object whenever it was in view. Find such places, on a coarse grid.
  const B = 10, m = Math.ceil(n / B), hid = new Uint8Array(m * m), R = Math.max(room.halfW, room.halfD) * (shots[0]?.mask ? 0.85 : 0.5), top = room.height * 1.25;
  if (reach(shots.map((s) => s.cam)).around < 240) for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const x = (i + 0.5) * B * CELL - REACH, z = (j + 0.5) * B * CELL - REACH; let k = 0, seen = 0;
    for (let q = 0; q < N; q++) { const c = C[q], [u, v, d] = project(shots[q].cam, x, 0, z); if (d < 1 || u < 0 || v < 0 || u >= shots[q].photo.w || v >= shots[q].photo.h) continue; seen++; const ex = x - c[0], ez = z - c[2], t = Math.max(0, 1 - top / c[1], Math.min(1, -(c[0] * ex + c[2] * ez) / (ex * ex + ez * ez))); if (Math.hypot(c[0] + ex * t, c[2] + ez * t) < R) k++; } if (k >= seen * 0.34 && k) hid[i + j * m] = 1; // as few as settle the colour of a place
  }
  const behind = (q: number) => hid[Math.floor((q % n) / B) + Math.floor(Math.floor(q / n) / B) * m];
  // There, and under the object, the photos show the object: a colour the open table never has is not table.
  const usual = new Float32Array(4096), key = (q: number) => ((rgb[q * 3] >> 4) << 8) | ((rgb[q * 3 + 1] >> 4) << 4) | (rgb[q * 3 + 2] >> 4); let all = 0;
  for (let q = 0; q < sure.length; q++) if (sure[q]) { const x = ((q % n) + 0.5) * CELL - REACH, z = (Math.floor(q / n) + 0.5) * CELL - REACH; if (Math.max(Math.abs(x) / room.halfW, Math.abs(z) / room.halfD) > 0.85 && !behind(q)) { usual[key(q)]++; all++; } }
  const spread = soften(usual); for (let q = 0; q < sure.length; q++) if (sure[q] && all) { const x = ((q % n) + 0.5) * CELL - REACH, z = (Math.floor(q / n) + 0.5) * CELL - REACH; if (((Math.abs(x) < room.halfW * 0.85 && Math.abs(z) < room.halfD * 0.85) || behind(q)) && spread[key(q)] < all * 0.00012) sure[q] = 0; }
  return { n, cell: CELL, rgb, sure, gain };
}
/** Spread a colour count over neighbouring shades. */
function soften(a: Float32Array): Float32Array { for (const st of [1, 16, 256]) { const o = new Float32Array(4096); for (let q = 0; q < 4096; q++) { const v = Math.floor(q / st) & 15; o[q] = a[q] * 0.5 + (v ? a[q - st] * 0.25 : 0) + (v < 15 ? a[q + st] * 0.25 : 0); } a = o; } return a; }

/** How much each pixel looks like the object, 0 to 255, by comparing with the empty table and with typical colours. */
export function standsOut(p: Pixels, cam: Camera, table: Table, q: number, room: Room, known?: Uint8Array | null): Uint8Array {
  const { w, h, data } = p, N = w * h, out = new Uint8Array(N), near = reachable(cam, w, h, room), C = centre(cam), g = table.gain[q].c.map(Math.exp), light = field(table.gain[q], w, h), diff = new Int16Array(N).fill(-1), { n, cell, rgb, sure } = table;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w; if (known && !near[i]) continue; const d = ray(cam, x + 0.5, y + 0.5); if (d[1] >= -1e-6) continue; const s = -C[1] / d[1], a = Math.floor((C[0] + d[0] * s + REACH) / cell), b = Math.floor((C[2] + d[2] * s + REACH) / cell); if (a < 3 || b < 3 || a >= n - 3 || b >= n - 3) continue; if (!sure[a + b * n]) { diff[i] = UNDER; continue; }
    // Seen at a low angle one pixel covers many cells; accept any shade found close by.
    const len = Math.hypot(d[0], d[1], d[2]), r = Math.min(3, Math.max(1, Math.round((len * s * len) / -d[1] / cam.f / cell / 2))); let e = 0;
    for (let c = 0; c < 3; c++) { let lo = 255, hi = 0; for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) { const k = a + u + (b + v) * n; if (!sure[k]) continue; const z = rgb[k * 3 + c]; if (z < lo) lo = z; if (z > hi) hi = z; } const v = data[i * 4 + c] * g[c] * light[i], m = v < lo * 0.9 ? lo * 0.9 - v : v > hi * 1.06 ? v - hi * 1.06 : 0; e += m * m; }
    diff[i] = Math.min(255, Math.max(0, (Math.sqrt(e) - 8) * 6));
  }
  const fore = new Float32Array(4096), back = new Float32Array(4096), key = (i: number) => ((data[i * 4] >> 4) << 8) | ((data[i * 4 + 1] >> 4) << 4) | (data[i * 4 + 2] >> 4); let nf = 1, nb = 1;
  for (let i = 0; i < N; i++) { if (near[i] && diff[i] > 190 && (!known || known[i])) { fore[key(i)]++; nf++; } else if (!near[i] || (known && !known[i]) || (diff[i] >= 0 && diff[i] < 40)) { back[key(i)]++; nb++; } }
  const F = soften(fore), K = soften(back), like = new Float32Array(4096).map((_, k) => { const a = F[k] / nf, b = K[k] / nb; return (a + 2e-5) / (a + b + 4e-5); });
  for (let i = 0; i < N; i++) { if (!near[i]) continue; const c = like[key(i)]; out[i] = diff[i] === UNDER ? WEAK + 40 + 145 * c : diff[i] < 0 ? WEAK + 145 * c : Math.max(0, Math.min(255, diff[i] + (c - 0.5) * 110)); }
  return out;
}
/** Spots that look like the object in nearly all photos, as a list of centres with the grid step. */
function agree(shots: Shot[], likes: Uint8Array[], room: Room, loose = 0.22, side?: boolean[][]): { p: number[][]; s: number } {
  const s = Math.max(room.halfW, room.halfD, room.height / 2) / 38, nx = Math.ceil((2 * room.halfW) / s), ny = Math.ceil(room.height / s), nz = Math.ceil((2 * room.halfD) / s), L = nx * nz, full = new Uint8Array(L * ny), K = 4;
  const small = shots.map(({ photo: { w, h } }, q) => { const W = Math.floor(w / K), H = Math.floor(h / K), o = new Float32Array(W * H); for (let y = 0; y < H * K; y++) for (let x = 0; x < W * K; x++) o[Math.floor(x / K) + Math.floor(y / K) * W] += likes[q][x + y * w] / (255 * K * K); return { W, H, o }; });
  for (let j = 0, i = 0; j < ny; j++) for (let k = 0; k < nz; k++) for (let e = 0; e < nx; e++, i++) {
    const x = (e + 0.5) * s - room.halfW, y = (j + 0.5) * s, z = (k + 0.5) * s - room.halfD; let seen = 0, sum = 0, bad = 0;
    for (let q = 0; q < shots.length; q++) { const [u, v, d] = project(shots[q].cam, x, y, z), { W, H, o } = small[q], a = Math.floor(u / K), b = Math.floor(v / K); if (d < 1) continue; if (a < 0 || b < 0 || a >= W || b >= H) { if (side && beyond(u, v, shots[q].photo.w, shots[q].photo.h, side[q])) { seen++; bad++; } continue; } const l = o[a + b * W]; seen++; sum += l; if (l < WEAK / 255) bad++; }
    if (seen >= shots.length * 0.5 && bad <= Math.max(1, seen * loose) && sum > seen * 0.52) full[i] = 1;
  }
  // Only the biggest connected piece is the object.
  const id = new Int32Array(full.length), st: number[] = []; let best = 0, top = 0, c = 0;
  for (let i = 0; i < full.length; i++) if (full[i] && !id[i]) { c++; let n = 0; id[i] = c; st.push(i); while (st.length) { const q = st.pop()!, x = q % nx, z = ((q % L) / nx) | 0, y = (q / L) | 0; n++; for (const [ok, d] of [[x > 0, -1], [x < nx - 1, 1], [z > 0, -nx], [z < nz - 1, nx], [y > 0, -L], [y < ny - 1, L]] as [boolean, number][]) if (ok && full[q + d] && !id[q + d]) { id[q + d] = c; st.push(q + d); } } if (n > top) { top = n; best = c; } }
  const p: number[][] = []; for (let i = 0; i < full.length; i++) if (best && id[i] === best) p.push([(i % nx + 0.5) * s - room.halfW, (((i / L) | 0) + 0.5) * s, ((((i % L) / nx) | 0) + 0.5) * s - room.halfD]); return { p, s };
}
/** The part of a photo where the given spots appear, with a margin of `more` steps. */
function cover({ cam, photo: { w, h } }: Shot, { p, s }: { p: number[][]; s: number }, more: number, K = 1): Uint8Array {
  // Good enough for a wide margin, and much faster: find it on a smaller copy.
  if (K > 1) { const W = Math.ceil(w / K), H = Math.ceil(h / K), c = cover({ cam: resized(cam, 1 / K), photo: { w: W, h: H, data: new Uint8ClampedArray() } }, { p, s }, more), o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x + y * w] = c[Math.floor(x / K) + Math.floor(y / K) * W]; return o; }
  const m = new Uint8Array(w * h); for (const [x, y, z] of p) { const [u, v, d] = project(cam, x, y, z); if (d < 1) continue; const r = (cam.f * s * (0.5 + more)) / d; for (let b = Math.max(0, Math.floor(v - r)); b <= Math.min(h - 1, v + r); b++) m.fill(1, b * w + Math.max(0, Math.floor(u - r)), b * w + Math.max(0, Math.min(w, Math.ceil(u + r)))); } return m;
}

export interface Apart { cams: Camera[]; room: Room; likes: Uint8Array[]; gain: Light[] }
/** Tell the object from its surroundings in all photos together. */
export function takeApart(photos: Pixels[], cams: Camera[], room: Room, progress: (f: number, note: string) => void = () => {}): Apart | null {
  const half = photos.map((p) => shrink(p, Math.round(Math.max(p.w, p.h) / 2))); let shots: Shot[] = half.map((photo, i) => ({ photo, cam: resized(cams[i], photo.w / photos[i].w) })), likes: Uint8Array[] = [], gain: Light[] = [];
  for (let round = 0, grown = 0; round < 3; round++) {
    const table = clearTable(shots, room); gain = table.gain;
    likes = shots.map((s, q) => { progress([0, 0.12, 0.56][round] + ([0.12, 0.44, 0.44][round] * (q + 1)) / shots.length, `pass ${round + 1} of 3`); return standsOut(s.photo, s.cam, table, q, room, s.mask); });
    let found = agree(shots, likes, room); if (found.p.length < 40) found = agree(shots, likes, room, 0.4); if (found.p.length < 40) return null;
    // An object that fills the view may stick out of the room it was given: search again in a bigger one.
    if (!round && grown < 2) { const wall = found.p.filter(([x, , z]) => Math.abs(x) > room.halfW - found.s * 1.2 || Math.abs(z) > room.halfD - found.s * 1.2).length, roof = found.p.filter(([, y]) => y > room.height - found.s * 1.2).length; if (wall > 30 || roof > 30) { grown++; room = { halfW: room.halfW * 1.35, halfD: room.halfD * 1.35, height: room.height * 1.25 }; round = -1; continue; } }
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
/** Find the object in 3D from outlines that are already known, and move the middle of the room to it. `sure` are places that belong to the object in any case. */
export function fitRoom(photos: Pixels[], cams: Camera[], likes: Uint8Array[], room: Room, sure: number[][] = []): Apart | null {
  let shots: Shot[] = photos.map((photo, i) => ({ photo, cam: cams[i] })); const side = photos.map((p, q) => edges(likes[q], p.w, p.h, 127)); room = { halfW: room.halfW * 1.5, halfD: room.halfD * 1.5, height: room.height * 1.3 }; let last = { p: [] as number[][], s: 1 };
  for (let round = 0; round < 2; round++) {
    let found = agree(shots, likes, room, 0.25, side); if (found.p.length < 8) found = agree(shots, likes, room, 0.4, side); if (found.p.length < 8) return null; found.p.push(...sure);
    const lo = [0, 1, 2].map((a) => found.p.reduce((m, v) => Math.min(m, v[a]), 1e9)), hi = [0, 1, 2].map((a) => found.p.reduce((m, v) => Math.max(m, v[a]), -1e9)), o = [(lo[0] + hi[0]) / 2, 0, (lo[2] + hi[2]) / 2], pad = found.s * 3;
    room = { halfW: (hi[0] - lo[0]) / 2 + pad, halfD: (hi[2] - lo[2]) / 2 + pad, height: hi[1] + pad }; shots = shots.map((s) => ({ ...s, cam: { ...s.cam, t: s.cam.t.map((v, r) => v + s.cam.R[r * 3] * o[0] + s.cam.R[r * 3 + 2] * o[2]) } })); last = { s: found.s, p: found.p.map(([x, y, z]) => [x - o[0], y, z - o[2]]) }; sure = sure.map(([x, y, z]) => [x - o[0], y, z - o[2]]);
  }
  // An outline that ran over into something else is cut back to where the others see the object.
  likes = likes.map((l, q) => { const near = cover(shots[q], last, 3, 4); return l.map((v, i) => (near[i] ? v : 0)); });
  const small = shots.map((s, i): Shot => { const photo = shrink(s.photo, Math.round(Math.max(s.photo.w, s.photo.h) / 2)), k = s.photo.w / photo.w, mask = new Uint8Array(photo.w * photo.h); for (let y = 0; y < photo.h; y++) for (let x = 0; x < photo.w; x++) mask[x + y * photo.w] = likes[i][Math.min(s.photo.w - 1, Math.floor(x * k)) + Math.min(s.photo.h - 1, Math.floor(y * k)) * s.photo.w] > 60 ? 1 : 0; return { photo, cam: resized(s.cam, 1 / k), mask }; });
  return { cams: shots.map((s) => s.cam), room, likes, gain: clearTable(small, room).gain };
}
/** The photo with its exposure evened out. */
export function evened(p: Pixels, gain: Light): Pixels { const o = new Uint8ClampedArray(p.data.length), l = field(gain, p.w, p.h), g = gain.c.map(Math.exp); for (let i = 0; i < o.length; i += 4) { for (let c = 0; c < 3; c++) o[i + c] = p.data[i + c] * g[c] * l[i >> 2]; o[i + 3] = 255; } return { w: p.w, h: p.h, data: o }; }
