import type { Pixels } from './detect.ts';
import { ROOM, SHEET, printedAt, type Room } from './mat.ts';
import { centre, project, ray, type Camera } from './solve.ts';

/** Score where the paper edge makes it impossible to tell; other photos decide. */
export const UNSURE = 80;
/**
 * How much each pixel looks like the object, 0 to 255. On the sheet we know what
 * should be there (white paper or a black marker), elsewhere the backdrop is learned
 * from the parts of the photo the object cannot reach.
 */
export function likelihood(p: Pixels, cam: Camera): Uint8Array {
  const { w, h, data } = p, n = w * h, C = centre(cam), out = new Uint8Array(n);
  const kind = new Int8Array(n).fill(-1), reach = reachable(cam, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = ray(cam, x + 0.5, y + 0.5); if (d[1] >= -1e-6) continue;
    const s = -C[1] / d[1]; kind[x + y * w] = printedAt(C[0] + d[0] * s, C[2] + d[2] * s);
  }
  // What the sheet looks like in this photo: smooth light on its colour, plus the black of the ink.
  const field = fitLight(data, kind, reach, w, h), ink = [0, 1, 2].map((c) => medianOf(data, kind, c, 0, 35));
  const pick = (k: number) => shades(data, kind, reach, w, h, k), backdrop = pick(-1), paper = [...pick(2), ...pick(3)], page = pick(4);
  // Where paper meets table the photo shows a mix of the two.
  const table = unusual(backdrop), rim = unusual([...backdrop, ...paper], backdrop.flatMap((a) => paper.map((b) => [a, b]))), band = unusual(page.length ? [...page, ...paper] : []);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w, q = i * 4, me = kind[i]; if (!reach[i]) continue;
    if (me === -1) {
      let near = false; for (const [a, b] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) { const X = x + a, Y = y + b; if (X >= 0 && Y >= 0 && X < w && Y < h && kind[X + Y * w] !== -1) near = true; }
      out[i] = near ? Math.max(UNSURE, rim(data, q)) : table(data, q); continue;
    }
    if (me > 1) { out[i] = Math.max(UNSURE, me === 4 ? band(data, q) : rim(data, q)); continue; }
    // Next to a printed edge the exact shade is uncertain: accept anything between ink and paper.
    let edge = false, rimmed = false;
    for (const [a, b] of [[2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const k = kind[X + Y * w]; if (k !== me) { edge = true; if (k > 1 || k < 0) rimmed = true; } }
    if (rimmed) { out[i] = UNSURE; continue; }
    const L = field.map((f) => Math.max(20, f(x / w, y / h)));
    // Shadows only make paper darker, they do not change its colour.
    const base = me === 1 && !edge ? [0, 0, 0] : ink; let dot = 0, len = 0; for (let c = 0; c < 3; c++) { const v = L[c] - base[c]; dot += (data[q + c] - base[c]) * v; len += v * v; }
    const [lo, hi] = edge ? [-0.2, 1.25] : me === 0 ? [-0.2, 0.3] : [0.5, 1.25], t = Math.max(lo, Math.min(hi, dot / Math.max(1, len)));
    let d = 0; for (let c = 0; c < 3; c++) d += (data[q + c] - base[c] - t * (L[c] - base[c])) ** 2;
    out[i] = Math.max(0, Math.min(255, (Math.sqrt(d) / Math.max(60, (L[0] + L[1] + L[2]) / 3)) * 4 * 255));
  }
  return out;
}
/** Even out exposure and colour casts, using the bare paper edge as the white reference. */
export function balance(p: Pixels, cam: Camera): Pixels {
  const { w, h, data } = p, kind = new Int8Array(w * h).fill(-1), C = centre(cam);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = ray(cam, x + 0.5, y + 0.5); if (d[1] < -1e-6) { const s = -C[1] / d[1]; kind[x + y * w] = printedAt(C[0] + d[0] * s, C[2] + d[2] * s); } }
  const g = [0, 1, 2].map((c) => Math.max(0.6, Math.min(2.5, 238 / medianOf(data, kind, c, 3, 238)))), o = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) { for (let c = 0; c < 3; c++) o[i + c] = data[i + c] * g[c]; o[i + 3] = 255; }
  return { w, h, data: o };
}
function medianOf(data: Uint8ClampedArray, kind: Int8Array, c: number, want: number, other: number): number {
  const count = new Uint32Array(256); let n = 0; for (let i = 0; i < kind.length; i++) if (kind[i] === want) { count[data[i * 4 + c]]++; n++; }
  if (n < 40) return other; let s = 0, v = 0; while ((s += count[v]) < n / 2) v++; return v;
}
/** The usual shades of a region, learned from places the object cannot reach. */
function shades(data: Uint8ClampedArray, kind: Int8Array, reach: Uint8Array, w: number, h: number, want: number): number[][] {
  const step = want > 0 ? 1 : Math.max(1, Math.round(Math.sqrt((w * h) / 40000))), back = new Map<number, number>(); let total = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) { const i = x + y * w; if (kind[i] === want && !reach[i]) { const k = bin(data, i * 4); back.set(k, (back.get(k) ?? 0) + 1); total++; } }
  return [...back].filter(([, c]) => c > total * 0.002).sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k]) => unbin(k));
}
/** Score how unusual a pixel is next to known shades, and mixes of pairs of them. */
function unusual(known: number[][], mixes: number[][][] = []) {
  const memo = new Map<number, number>();
  return (d: Uint8ClampedArray, q: number): number => {
    if (!known.length) return UNSURE;
    const k = bin(d, q); let v = memo.get(k); if (v !== undefined) return v;
    const p = unbin(k); v = 1e9; for (const c of known) v = Math.min(v, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
    if (v > 11) for (const [a, b] of mixes) {
      const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1] + (p[2] - a[2]) * e[2]) / Math.max(1, e[0] ** 2 + e[1] ** 2 + e[2] ** 2)));
      v = Math.min(v, Math.hypot(p[0] - a[0] - t * e[0], p[1] - a[1] - t * e[1], p[2] - a[2] - t * e[2]));
    }
    v = Math.max(0, Math.min(255, (v - 11) * 5.5)); memo.set(k, v); return v;
  };
}
const unbin = (k: number) => [((k >> 10) << 3) + 4, (((k >> 5) & 31) << 3) + 4, ((k & 31) << 3) + 4];
const bin = (d: Uint8ClampedArray, q: number) => ((d[q] >> 3) << 10) | ((d[q + 1] >> 3) << 5) | (d[q + 2] >> 3);

/** Pixels where an object standing in the free middle could appear. */
export function reachable(cam: Camera, w: number, h: number, room: Room = ROOM): Uint8Array {
  const m = new Uint8Array(w * h), pts: [number, number][] = [];
  for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [0, room.height]) { const [u, v, d] = project(cam, x * room.halfW, y, z * room.halfD); if (d > 10) pts.push([u, v]); }
  if (pts.length < 8) return m.fill(1);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const side = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (l: [number, number][]) => { const r: [number, number][] = []; for (const p of l) { while (r.length > 1 && side(r[r.length - 2], r[r.length - 1], p) <= 0) r.pop(); r.push(p); } r.pop(); return r; };
  const hull = [...half(pts), ...half(pts.slice().reverse())];
  for (let y = 0; y < h; y++) {
    let a = Infinity, b = -Infinity;
    hull.forEach((p, i) => { const q = hull[(i + 1) % hull.length]; if (p[1] > y + 0.5 !== q[1] > y + 0.5) { const x = p[0] + ((y + 0.5 - p[1]) * (q[0] - p[0])) / (q[1] - p[1]); a = Math.min(a, x); b = Math.max(b, x); } });
    for (let x = Math.max(0, Math.floor(a)); x < Math.min(w, b); x++) m[x + y * w] = 1;
  }
  return m;
}

/** Smooth light over the sheet, one value per colour channel, as a gentle slope across the photo. */
function fitLight(data: Uint8ClampedArray, kind: Int8Array, reach: Uint8Array, w: number, h: number): ((x: number, y: number) => number)[] {
  const step = Math.max(2, Math.round(Math.sqrt((w * h) / 20000))), pts: { x: number; y: number; c: number[]; free: boolean }[] = [];
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) { const i = x + y * w; if (kind[i] === 1) pts.push({ x: x / w, y: y / h, c: [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]], free: !reach[i] }); }
  if (pts.length < 30) return [0, 1, 2].map(() => () => 220);
  // Begin with paper the object cannot cover, then add whatever agrees in all three channels.
  const free = pts.filter((p) => p.free); let use = free.length > 60 ? free : pts;
  const mid = [0, 1, 2].map((c) => use.map((p) => p.c[c]).sort((a, b) => a - b)[use.length >> 1]);
  let k = mid.map((v) => [v, 0, 0]); use = use.filter((p) => p.c.every((v, c) => Math.abs(v - mid[c]) < 25 + mid[c] * 0.25));
  const det = (m: number[]) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  for (let it = 0; it < 6 && use.length >= 30; it++) {
    const A = [0, 0, 0, 0, 0, 0, 0, 0, 0], B = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const { x, y, c } of use) { const r = [1, x, y]; for (let i = 0; i < 3; i++) { for (let q = 0; q < 3; q++) B[q][i] += r[i] * c[q]; for (let j = 0; j < 3; j++) A[i * 3 + j] += r[i] * r[j]; } }
    // A little stiffness keeps the slope sensible when only a corner of the sheet is free.
    for (const i of [1, 2]) { A[i * 3 + i] += use.length * 0.002; }
    const D = det(A); if (Math.abs(D) < 1e-9) break;
    k = B.map((b) => [0, 1, 2].map((i) => det(A.map((q, j) => (j % 3 === i ? b[(j / 3) | 0] : q))) / D));
    use = (it < 2 && free.length > 60 ? free : pts).filter((p) => p.c.every((v, c) => Math.abs(v - (k[c][0] + k[c][1] * p.x + k[c][2] * p.y)) < 8 + mid[c] * 0.08));
  }
  return k.map(([a, b, c]) => (x: number, y: number) => a + b * x + c * y);
}

export interface Stroke { x: number; y: number; r: number; add: boolean }
/** Turn the likelihood into a clean outline, then apply the user's brush. `hint` marks where other photos see the object. */
export function outline(like: Uint8Array, w: number, h: number, level: number, strokes: Stroke[] = [], hint?: Uint8Array): Uint8Array {
  // Small blur, threshold, close gaps, keep the main shape, fill its holes.
  const b = blur(like, w, h, 1), cut = 235 - level * 2.1, m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = b[i] > cut ? 1 : 0;
  if (hint) {
    // Fill real bites only: thin slivers along the edge would make every outline a little too fat.
    const more = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) more[i] = !m[i] && hint[i] && b[i] > cut * 0.5 ? 1 : 0;
    const core = morph(morph(more, w, h, 1, false), w, h, 2, true); for (let i = 0; i < m.length; i++) if (more[i] && core[i]) m[i] = 1;
  }
  const gap = Math.max(3, Math.round(Math.max(w, h) / 190)); let r = morph(morph(m, w, h, gap, true), w, h, gap, false);
  r = morph(morph(r, w, h, 1, false), w, h, 1, true);
  const { id, size } = regions(r, w, h, 1), big = size.length ? size.indexOf(Math.max(...size)) : -1;
  for (let i = 0; i < r.length; i++) if (r[i] && (id[i] < 0 || size[id[i]] < size[big] * 0.12)) r[i] = 0;
  const holes = regions(r, w, h, 0), open = new Set<number>();
  for (let x = 0; x < w; x++) { open.add(holes.id[x]); open.add(holes.id[x + (h - 1) * w]); } for (let y = 0; y < h; y++) { open.add(holes.id[y * w]); open.add(holes.id[y * w + w - 1]); }
  let area = 0; for (const v of r) area += v;
  // Small holes are almost always mistakes; big ones (a handle) are real.
  for (let i = 0; i < r.length; i++) if (!r[i] && holes.id[i] >= 0 && !open.has(holes.id[i]) && holes.size[holes.id[i]] < area * 0.03) r[i] = 1;
  for (const s of strokes) for (let y = Math.max(0, Math.floor(s.y - s.r)); y < Math.min(h, s.y + s.r); y++) for (let x = Math.max(0, Math.floor(s.x - s.r)); x < Math.min(w, s.x + s.r); x++) if (Math.hypot(x + 0.5 - s.x, y + 0.5 - s.y) <= s.r) r[x + y * w] = s.add ? 1 : 0;
  return r;
}
function blur(a: Uint8Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(a.length), o = new Float32Array(a.length), k = 2 * r + 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let d = -r; d <= r; d++) s += a[Math.min(w - 1, Math.max(0, x + d)) + y * w]; t[x + y * w] = s / k; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let d = -r; d <= r; d++) s += t[x + Math.min(h - 1, Math.max(0, y + d)) * w]; o[x + y * w] = s / k; }
  return o;
}
/** Grow or shrink a mask by r pixels (square brush, two passes). */
function morph(a: Uint8Array, w: number, h: number, r: number, grow: boolean): Uint8Array {
  const v = grow ? 1 : 0, t = a.slice(), o = new Uint8Array(a.length);
  for (let y = 0; y < h; y++) { let last = -1e9; for (let x = 0; x < w; x++) { if (a[x + y * w] === v) last = x; if (x - last <= r) t[x + y * w] = v; } last = 1e9; for (let x = w - 1; x >= 0; x--) { if (a[x + y * w] === v) last = x; if (last - x <= r) t[x + y * w] = v; } }
  o.set(t);
  for (let x = 0; x < w; x++) { let last = -1e9; for (let y = 0; y < h; y++) { if (t[x + y * w] === v) last = y; if (y - last <= r) o[x + y * w] = v; } last = 1e9; for (let y = h - 1; y >= 0; y--) { if (t[x + y * w] === v) last = y; if (last - y <= r) o[x + y * w] = v; } }
  return o;
}
function regions(a: Uint8Array, w: number, h: number, v: number) {
  const id = new Int32Array(a.length).fill(-1), size: number[] = [], stack: number[] = [];
  for (let s = 0; s < a.length; s++) if (a[s] === v && id[s] < 0) {
    const k = size.length; let n = 0; id[s] = k; stack.push(s);
    while (stack.length) {
      const i = stack.pop()!, x = i % w; n++;
      if (x > 0 && a[i - 1] === v && id[i - 1] < 0) { id[i - 1] = k; stack.push(i - 1); } if (x < w - 1 && a[i + 1] === v && id[i + 1] < 0) { id[i + 1] = k; stack.push(i + 1); }
      if (i >= w && a[i - w] === v && id[i - w] < 0) { id[i - w] = k; stack.push(i - w); } if (i < w * (h - 1) && a[i + w] === v && id[i + w] < 0) { id[i + w] = k; stack.push(i + w); }
    }
    size.push(n);
  }
  return { id, size };
}
/** SHEET is re-exported for the coverage hints. */
export { SHEET };
