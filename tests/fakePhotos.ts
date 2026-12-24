import { bounds } from '../src/engine/voxelize.ts';
import type { SoupMesh } from '../src/engine/types.ts';
import type { Pixels } from '../src/scan/detect.ts';
import { printedAt } from '../src/scan/mat.ts';
import type { Scene } from './scene.ts';
import { centre, project, ray, type Camera } from '../src/scan/solve.ts';

/** Camera on a dome around the sheet, looking at a point above its middle. */
export function domeCam(az: number, el: number, dist: number, w: number, h: number, f: number, k: number, aim: number, roll = 0): Camera {
  const C = [dist * Math.cos(el) * Math.sin(az), aim + dist * Math.sin(el), dist * Math.cos(el) * Math.cos(az)], n = (v: number[]) => { const l = Math.hypot(...v); return v.map((q) => q / l); };
  const X = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const z = n([-C[0], aim - C[1], -C[2]]); let x = n(X(z, [0, 1, 0])), y = X(z, x);
  const c = Math.cos(roll), s = Math.sin(roll); [x, y] = [x.map((v, i) => v * c + y[i] * s), y.map((v, i) => v * c - x[i] * s)];
  const R = [...x, ...y, ...z];
  return { R, t: [0, 1, 2].map((i) => -(R[i * 3] * C[0] + R[i * 3 + 1] * C[1] + R[i * 3 + 2] * C[2])), f, k, cx: w / 2, cy: h / 2 };
}
/** Fit a model onto the sheet, in millimetres. */
export function stand(m: SoupMesh, size: number): SoupMesh {
  const { lo, hi } = bounds(m.pos), s = size / Math.max(...hi.map((v, i) => v - lo[i])), pos = m.pos.slice();
  for (let i = 0; i < pos.length; i++) { const a = i % 3; pos[i] = (pos[i] - (a === 1 ? lo[1] : (lo[a] + hi[a]) / 2)) * s; }
  return { ...m, pos };
}
/** A plain software photo: sheet, table, shaded object, soft contact shadow and sensor noise. */
export function photo(m: SoupMesh, cam: Camera, w: number, h: number, seed: number, paper: number[] = [232, 229, 222], scene?: Scene, gain = 1): Pixels & { truth: Uint8Array } {
  const S = 2, W = w * S, H = h * S, big: Camera = { ...cam, f: cam.f * S, cx: cam.cx * S, cy: cam.cy * S }, C = centre(cam);
  const z = new Float32Array(W * H).fill(1e9), rgb = new Float32Array(W * H * 3), P = m.pos, sun = [0.4, 0.8, 0.45];
  for (let t = 0; t < m.mat.length; t++) {
    const o = t * 9, v = [0, 1, 2].map((i) => project(big, P[o + i * 3], P[o + i * 3 + 1], P[o + i * 3 + 2]));
    const e = [P[o + 3] - P[o], P[o + 4] - P[o + 1], P[o + 5] - P[o + 2]], f = [P[o + 6] - P[o], P[o + 7] - P[o + 1], P[o + 8] - P[o + 2]];
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; const l = Math.hypot(...n) || 1; n = n.map((q) => q / l);
    const lit = 0.62 + 0.38 * Math.max(0, n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]), c = m.mats[m.mat[t]].color;
    const area = (v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[1][1] - v[0][1]) * (v[2][0] - v[0][0]); if (Math.abs(area) < 1e-9) continue;
    for (let y = Math.max(0, Math.floor(Math.min(v[0][1], v[1][1], v[2][1]))); y <= Math.min(H - 1, Math.max(v[0][1], v[1][1], v[2][1])); y++) for (let x = Math.max(0, Math.floor(Math.min(v[0][0], v[1][0], v[2][0]))); x <= Math.min(W - 1, Math.max(v[0][0], v[1][0], v[2][0])); x++) {
      const X = x + 0.5, Y = y + 0.5, a = ((v[1][0] - X) * (v[2][1] - Y) - (v[1][1] - Y) * (v[2][0] - X)) / area, b = ((v[2][0] - X) * (v[0][1] - Y) - (v[2][1] - Y) * (v[0][0] - X)) / area, g = 1 - a - b;
      if (a < 0 || b < 0 || g < 0) continue; const d = a * v[0][2] + b * v[1][2] + g * v[2][2], i = x + y * W; if (d < z[i]) { z[i] = d; rgb.set(c.map((q) => q * lit), i * 3); }
    }
  }
  const truth = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (z[x * S + 1 + (y * S + 1) * W] < 1e8) truth[x + y * w] = 1;
  const { hi } = bounds(P), rad = Math.max(hi[0], hi[2]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = x + y * W; if (z[i] < 1e8) continue;
    const d = ray(big, x + 0.5, y + 0.5); let c = [104, 128, 140];
    if (scene) {
      const s = d[1] < 0 ? -C[1] / d[1] : 0, u = C[0] + d[0] * s, q = C[2] + d[2] * s, on = s ? scene.ground(u, q) : null, r = Math.hypot(u, q) / rad;
      rgb.set(on ? on.map((v) => v * (r < 1.6 ? 0.72 + (0.28 * Math.max(0, r - 0.9)) / 0.7 : 1)) : scene.far(C, d), i * 3); continue;
    }
    if (d[1] < 0) { const s = -C[1] / d[1], u = C[0] + d[0] * s, q = C[2] + d[2] * s, p = printedAt(u, q), r = Math.hypot(u, q) / rad, sh = r < 1.6 ? 0.72 + 0.28 * Math.max(0, r - 0.9) / 0.7 : 1; c = (p === 1 || (p === 4 && Math.abs(q) < 143) ? paper : p >= 2 && Math.abs(u) < 105 ? [232, 229, 222] : p === 0 ? [32, 33, 36] : [104, 128, 140]).map((v) => v * Math.min(1, sh) * (1 - 0.0006 * Math.max(-190, Math.min(190, u + 95)))); }
    rgb.set(c, i * 3);
  }
  const data = new Uint8ClampedArray(w * h * 4); let r = seed * 7919 + 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { r = (r * 1103515245 + 12345) & 0x7fffffff; const noise = ((r >> 8) % 9) - 4; for (let c = 0; c < 3; c++) { let s = 0; for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) s += rgb[((y * S + a) * W + x * S + b) * 3 + c]; data[(x + y * w) * 4 + c] = (s / (S * S)) * gain + noise; } data[(x + y * w) * 4 + 3] = 255; }
  return { w, h, data, truth };
}
