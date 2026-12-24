import type { SoupMesh } from '../engine/types.ts';

type V = readonly [number, number, number];
/** A solid as a distance function (negative inside) with the box it fits in. */
export interface Solid { d: (x: number, y: number, z: number) => number; lo: V; hi: V }

const { abs, min, max, hypot, sqrt, cos, sin } = Math;
const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const egg = (c: V, r: V): Solid => ({
  d: (x, y, z) => { const a = (x - c[0]) / r[0], b = (y - c[1]) / r[1], e = (z - c[2]) / r[2], k = hypot(a, b, e); return k < 1e-6 ? -min(...r) : (k * (k - 1)) / hypot(a / r[0], b / r[1], e / r[2]); },
  lo: [c[0] - r[0], c[1] - r[1], c[2] - r[2]], hi: [c[0] + r[0], c[1] + r[1], c[2] + r[2]],
});
/** A limb from a to b, with a radius at each end. */
export const limb = (a: V, b: V, ra: number, rb = ra): Solid => {
  const u = b[0] - a[0], v = b[1] - a[1], w = b[2] - a[2], n = u * u + v * v + w * w, r = max(ra, rb);
  return {
    d: (x, y, z) => { const p = x - a[0], q = y - a[1], s = z - a[2], t = clamp((p * u + q * v + s * w) / n); return hypot(p - u * t, q - v * t, s - w * t) - ra - (rb - ra) * t; },
    lo: [min(a[0], b[0]) - r, min(a[1], b[1]) - r, min(a[2], b[2]) - r], hi: [max(a[0], b[0]) + r, max(a[1], b[1]) + r, max(a[2], b[2]) + r],
  };
};
export const box = (c: V, h: V, round = 0): Solid => ({
  d: (x, y, z) => { const a = abs(x - c[0]) - h[0] + round, b = abs(y - c[1]) - h[1] + round, e = abs(z - c[2]) - h[2] + round; return hypot(max(a, 0), max(b, 0), max(e, 0)) + min(max(a, b, e), 0) - round; },
  lo: [c[0] - h[0], c[1] - h[1], c[2] - h[2]], hi: [c[0] + h[0], c[1] + h[1], c[2] + h[2]],
});
const outline = (pts: [number, number][]) => (x: number, y: number) => {
  let d = Infinity, s = 1;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[j], ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay, t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey || 1)), qx = wx - ex * t, qy = wy - ey * t;
    d = min(d, qx * qx + qy * qy);
    const a = y >= ay, b = y < by, c = ex * wy > ey * wx; if ((a && b && c) || (!a && !b && !c)) s = -s;
  }
  return s * sqrt(d);
};
/** Turned shape about a vertical axis: points of [radius, height], bottom to top. */
export const lathe = (c: V, pts: [number, number][]): Solid => {
  const f = outline([[0, pts[0][1]], ...pts, [0, pts.at(-1)![1]]]), r = max(...pts.map((p) => p[0])), ys = pts.map((p) => p[1]);
  return { d: (x, y, z) => f(hypot(x - c[0], z - c[2]), y - c[1]), lo: [c[0] - r, c[1] + min(...ys), c[2] - r], hi: [c[0] + r, c[1] + max(...ys), c[2] + r] };
};
/** Flat outline in x and y, thick along z. */
export const slab = (pts: [number, number][], z: number, half: number, round = 0): Solid => {
  const f = outline(pts), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { d: (x, y, w) => { const a = f(x, y), b = abs(w - z) - half + round; return hypot(max(a, 0), max(b, 0)) + min(max(a, b), 0) - round; }, lo: [min(...xs) - round, min(...ys) - round, z - half], hi: [max(...xs) + round, max(...ys) + round, z + half] };
};
/** Turn a solid about the vertical axis through c. */
export const spin = (s: Solid, angle: number, c: readonly [number, number] = [0, 0]): Solid => {
  const k = cos(angle), n = sin(angle), xs: number[] = [], zs: number[] = [];
  for (const x of [s.lo[0], s.hi[0]]) for (const z of [s.lo[2], s.hi[2]]) { const p = x - c[0], q = z - c[1]; xs.push(c[0] + p * k + q * n); zs.push(c[1] - p * n + q * k); }
  return { d: (x, y, z) => { const p = x - c[0], q = z - c[1]; return s.d(c[0] + p * k - q * n, y, c[1] + p * n + q * k); }, lo: [min(...xs), s.lo[1], min(...zs)], hi: [max(...xs), s.hi[1], max(...zs)] };
};
/** The part that two solids share. */
export const both = (a: Solid, b: Solid): Solid => ({ d: (x, y, z) => max(a.d(x, y, z), b.d(x, y, z)), lo: [0, 1, 2].map((i) => max(a.lo[i], b.lo[i])) as unknown as V, hi: [0, 1, 2].map((i) => min(a.hi[i], b.hi[i])) as unknown as V });
/** The same solid on both sides of the middle. */
export const flipX = (s: Solid): Solid => ({ d: (x, y, z) => s.d(-x, y, z), lo: [-s.hi[0], s.lo[1], s.lo[2]], hi: [-s.lo[0], s.hi[1], s.hi[2]] });
export const flipZ = (s: Solid): Solid => ({ d: (x, y, z) => s.d(x, y, -z), lo: [s.lo[0], s.lo[1], -s.hi[2]], hi: [s.hi[0], s.hi[1], -s.lo[2]] });

/** Clay on a grid: add, cut and paint solids, then take the coloured surface. Everything stands on y = 0. */
export class Clay {
  private n: [number, number, number]; private f: Float32Array; private c: Uint8Array; private mats: SoupMesh['mats'] = []; private names: string[] = [];
  private lo: V; private s: number;
  constructor(lo: V, hi: V, s: number) {
    this.lo = [lo[0] - 1.5 * s, -1.5 * s, lo[2] - 1.5 * s]; this.s = s;
    this.n = [0, 1, 2].map((i) => Math.ceil((hi[i] - this.lo[i]) / s) + 2) as [number, number, number];
    const size = this.n[0] * this.n[1] * this.n[2]; this.f = new Float32Array(size).fill(1e3); this.c = new Uint8Array(size);
  }
  private ink(hex: string) {
    let i = this.names.indexOf(hex); if (i >= 0) return i;
    const n = parseInt(hex.slice(1), 16); this.mats.push({ color: [n >> 16, (n >> 8) & 255, n & 255] }); i = this.names.push(hex) - 1; return i;
  }
  private each(t: Solid, pad: number, f: (i: number, d: number) => void) {
    const { lo, s, n } = this, a = [0, 1, 2].map((k) => max(0, Math.floor((t.lo[k] - pad - lo[k]) / s))), b = [0, 1, 2].map((k) => min(n[k] - 1, Math.ceil((t.hi[k] + pad - lo[k]) / s)));
    for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) for (let x = a[0]; x <= b[0]; x++) f(x + (z + y * n[2]) * n[0], t.d(lo[0] + x * s, lo[1] + y * s, lo[2] + z * s));
  }
  /** Add a solid; `soft` is how far it melts into what is there. */
  add(hex: string, soft: number, ...solids: Solid[]) {
    const m = this.ink(hex), { f, c } = this;
    for (const t of solids) this.each(t, soft + 2 * this.s, (i, d) => { if (d < f[i]) c[i] = m; const h = soft ? max(soft - abs(f[i] - d), 0) / soft : 0; f[i] = min(f[i], d) - h * h * soft * 0.25; });
    return this;
  }
  cut(hex: string | null, ...solids: Solid[]) {
    const m = hex ? this.ink(hex) : 0, { f, c } = this;
    for (const t of solids) this.each(t, 2 * this.s, (i, d) => { if (-d > f[i]) { f[i] = -d; if (hex) c[i] = m; } });
    return this;
  }
  /** Colour everything inside a solid without changing the shape. */
  paint(hex: string, ...solids: Solid[]) {
    const m = this.ink(hex); for (const t of solids) this.each(t, 0, (i, d) => { if (d <= 0) this.c[i] = m; });
    return this;
  }
  build(): SoupMesh {
    const { n, f, c, lo, s } = this, [X, Y, Z] = n, W = X * Z, spot = new Int32Array(X * Y * Z).fill(-1), at: number[] = [], pos: number[] = [], mat: number[] = [];
    for (let y = 0; y < Y; y++) { const floor = -(lo[1] + y * s); if (floor > -s) for (let i = y * W; i < (y + 1) * W; i++) f[i] = max(f[i], floor); }
    for (let y = 0; y + 1 < Y; y++) for (let z = 0; z + 1 < Z; z++) for (let x = 0; x + 1 < X; x++) {
      const o = x + z * X + y * W; let inside = 0;
      for (let k = 0; k < 8; k++) if (f[o + (k & 1) + (k >> 2) * X + ((k >> 1) & 1) * W] < 0) inside++;
      if (!inside || inside === 8) continue;
      let px = 0, py = 0, pz = 0, m = 0;
      for (let k = 0; k < 8; k++) for (const b of [1, 2, 4]) {
        if (k & b) continue; const j = k | b, u = f[o + (k & 1) + (k >> 2) * X + ((k >> 1) & 1) * W], v = f[o + (j & 1) + (j >> 2) * X + ((j >> 1) & 1) * W];
        if (u < 0 === v < 0) continue; const t = u / (u - v);
        px += (k & 1) + (b === 1 ? t : 0); py += ((k >> 1) & 1) + (b === 2 ? t : 0); pz += (k >> 2) + (b === 4 ? t : 0); m++;
      }
      spot[o] = at.length / 3; at.push(lo[0] + (x + px / m) * s, max(0, lo[1] + (y + py / m) * s), lo[2] + (z + pz / m) * s);
    }
    const quad = (a: number, b: number, d: number, e: number, flip: boolean, m: number) => {
      for (const v of flip ? [a, d, b, a, e, d] : [a, b, d, a, d, e]) pos.push(at[v * 3], at[v * 3 + 1], at[v * 3 + 2]); mat.push(m, m);
    };
    for (let y = 1; y + 1 < Y; y++) for (let z = 1; z + 1 < Z; z++) for (let x = 1; x + 1 < X; x++) {
      const o = x + z * X + y * W, here = f[o] < 0;
      for (const [step, p, q] of [[1, W, X], [W, X, 1], [X, 1, W]]) {
        if (f[o + step] < 0 === here) continue;
        quad(spot[o - p - q], spot[o - q], spot[o], spot[o - p], !here, c[here ? o : o + step]);
      }
    }
    return { pos: Float32Array.from(pos), mat: Uint16Array.from(mat), mats: this.mats };
  }
}
