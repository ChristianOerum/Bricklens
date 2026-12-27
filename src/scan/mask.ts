import { ROOM, type Room } from './room.ts';
import { project, type Camera } from './solve.ts';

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

/** Whether the object runs out of the picture: on the left, right, top and bottom. */
export function edges(a: Uint8Array, w: number, h: number, level = 0): boolean[] {
  const n = [0, 0, 0, 0]; for (let y = 0; y < h; y++) { if (a[2 + y * w] > level) n[0]++; if (a[w - 3 + y * w] > level) n[1]++; } for (let x = 0; x < w; x++) { if (a[x + 2 * w] > level) n[2]++; if (a[x + (h - 3) * w] > level) n[3]++; }
  return n.map((v) => v > 2);
}
/** A place outside the picture, next to a side where the object ends before the edge, cannot be part of the object. */
export const beyond = (u: number, v: number, w: number, h: number, [l, r, t, b]: boolean[]) => (u < -4 && !l) || (u > w + 4 && !r) || (v < -4 && !t) || (v > h + 4 && !b);

export interface Stroke { x: number; y: number; r: number; add: boolean }
/** Turn the likelihood into a clean outline, then apply the user's brush. `hint` marks where other photos see the object. */
export function outline(like: Uint8Array, w: number, h: number, level: number, strokes: Stroke[] = [], hint?: Uint8Array): Uint8Array {
  // Exact outlines leave most of the picture empty: work on the part around the object only.
  const gap = Math.max(3, Math.round(Math.max(w, h) / 190)), rim = 3 * gap + 6; let l = w, r = -1, t = h, b = -1; for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (like[i] > 8) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; b = y; }
  for (const s of strokes) if (s.add) { l = Math.min(l, s.x - s.r); r = Math.max(r, s.x + s.r); t = Math.min(t, s.y - s.r); b = Math.max(b, s.y + s.r); }
  if (r < l) return new Uint8Array(w * h); l = Math.max(0, Math.floor(l) - rim); t = Math.max(0, Math.floor(t) - rim); r = Math.min(w, Math.ceil(r) + rim + 1); b = Math.min(h, Math.ceil(b) + rim + 1); const W = r - l, H = b - t;
  const cut = (a: Uint8Array) => { const o = new Uint8Array(W * H); for (let y = 0; y < H; y++) o.set(a.subarray((y + t) * w + l, (y + t) * w + r), y * W); return o; };
  const part = clean(cut(like), W, H, level, gap, strokes.map((s) => ({ ...s, x: s.x - l, y: s.y - t })), hint && cut(hint)), out = new Uint8Array(w * h); for (let y = 0; y < H; y++) out.set(part.subarray(y * W, (y + 1) * W), (y + t) * w + l); return out;
}
function clean(like: Uint8Array, w: number, h: number, level: number, gap: number, strokes: Stroke[], hint?: Uint8Array): Uint8Array {
  // Small blur, threshold, close gaps, keep the main shape, fill its holes.
  const b = blur(like, w, h, 1), cut = 235 - level * 2.1, m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = b[i] > cut ? 1 : 0;
  if (hint) {
    // Fill real bites only: thin slivers along the edge would make every outline a little too fat.
    const more = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) more[i] = !m[i] && hint[i] && b[i] > cut * 0.5 ? 1 : 0;
    const core = morph(morph(more, w, h, 1, false), w, h, 2, true); for (let i = 0; i < m.length; i++) if (more[i] && core[i]) m[i] = 1;
  }
  let r = morph(morph(m, w, h, gap, true), w, h, gap, false);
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
