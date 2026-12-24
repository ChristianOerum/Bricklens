import aruco from 'js-aruco2';
import { MARKERS } from './mat.ts';
import type { Shot } from './solve.ts';

export interface Pixels { w: number; h: number; data: Uint8ClampedArray }
let detector: InstanceType<typeof aruco.AR.Detector> | null = null;

export function toGrey(p: Pixels): Float32Array {
  const g = new Float32Array(p.w * p.h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * p.data[j] + 0.587 * p.data[j + 1] + 0.114 * p.data[j + 2];
  return g;
}

/** Shrink a photo by averaging, so its long side is at most `side` pixels. */
export function shrink(p: Pixels, side: number): Pixels {
  const f = Math.max(p.w, p.h) / side; if (f <= 1) return p;
  const w = Math.round(p.w / f), h = Math.round(p.h / f), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) { const y0 = Math.floor((y * p.h) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * p.h) / h)); for (let x = 0; x < w; x++) {
    const x0 = Math.floor((x * p.w) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * p.w) / w)), n = (y1 - y0) * (x1 - x0), q = (x + y * w) * 4; let r = 0, g = 0, b = 0;
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const k = (i + j * p.w) * 4; r += p.data[k]; g += p.data[k + 1]; b += p.data[k + 2]; }
    data[q] = r / n; data[q + 1] = g / n; data[q + 2] = b / n; data[q + 3] = 255;
  } }
  return { w, h, data };
}

/** Find the sheet's markers. `sharp` is about 1 for crisp photos and near 0 for blurred ones. */
export function detect(p: Pixels): { marks: Shot['marks']; sharp: number } {
  detector ??= new aruco.AR.Detector({ dictionaryName: 'ARUCO_MIP_36h12', maxHammingDistance: 4 });
  const found = detector.detectImage(p.w, p.h, p.data).filter((m) => m.id < MARKERS.length && m.hammingDistance <= 3);
  const grey = toGrey(p), seen = new Map<number, { marks: Shot['marks'][0]; d: number }>(), crisp: number[] = [];
  for (const m of found) {
    const r = refine(grey, p.w, p.h, m.corners.map((c): [number, number] => [c.x + 0.5, c.y + 0.5]));
    if (!r) continue; crisp.push(r.sharp);
    const old = seen.get(m.id); if (!old || old.d > m.hammingDistance) seen.set(m.id, { marks: { id: m.id, corners: r.corners }, d: m.hammingDistance });
  }
  crisp.sort((a, b) => a - b);
  return { marks: [...seen.values()].map((s) => s.marks), sharp: crisp.length ? crisp[crisp.length >> 1] : 0 };
}

/** Sharpen corner positions: fit a line to each black-white edge and cross neighbours. */
function refine(g: Float32Array, w: number, h: number, c: [number, number][]) {
  const at = (x: number, y: number) => {
    x -= 0.5; y -= 0.5; const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= w - 1 || j >= h - 1) return NaN;
    const a = x - i, b = y - j, k = i + j * w; return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + w] * (1 - a) + g[k + w + 1] * a) * b;
  };
  const lines: [number, number, number][] = [], steep: number[] = [];
  for (let e = 0; e < 4; e++) {
    const [ax, ay] = c[e], [bx, by] = c[(e + 1) % 4], len = Math.hypot(bx - ax, by - ay); if (len < 8) return null;
    const nx = (by - ay) / len, ny = -(bx - ax) / len, R = Math.min(5, len * 0.1), pts: [number, number][] = [];
    // Look inwards no further than the black border is thick, or the pattern inside gets in the way.
    const [px, py] = c[(e + 2) % 4], [qx, qy] = c[(e + 3) % 4], deep = Math.abs(((px + qx - ax - bx) / 2) * nx + ((py + qy - ay - by) / 2) * ny), In = Math.max(0.5, Math.min(R, deep * 0.1)) + 0.5;
    for (let k = 0; k < 16; k++) {
      const s = 0.1 + (0.8 * k) / 15, x = ax + (bx - ax) * s, y = ay + (by - ay) * s, prof: number[] = [];
      for (let d = -In; d <= R + 0.5; d += 0.5) prof.push(at(x + nx * d, y + ny * d));
      if (prof.some(Number.isNaN)) continue;
      let sum = 0, pos = 0, top = 0;
      // Outside is white, inside black: take the middle of the rise.
      for (let i = 1; i < prof.length; i++) { const v = prof[i] - prof[i - 1]; if (v > top) top = v; }
      for (let i = 1; i < prof.length; i++) { const v = prof[i] - prof[i - 1]; if (v > top * 0.35) { sum += v; pos += v * (-In + (i - 0.5) * 0.5); } }
      const range = Math.max(...prof) - Math.min(...prof); if (range < 25 || !sum) continue;
      steep.push((top * 2) / range); const d = pos / sum; pts.push([x + nx * d, y + ny * d]);
    }
    if (pts.length < 6) return null;
    let keep = pts, line: [number, number, number] = [0, 0, 0];
    for (let pass = 0; pass < 2; pass++) {
      const mx = keep.reduce((q, v) => q + v[0], 0) / keep.length, my = keep.reduce((q, v) => q + v[1], 0) / keep.length;
      let xx = 0, xy = 0, yy = 0; for (const [x, y] of keep) { xx += (x - mx) ** 2; xy += (x - mx) * (y - my); yy += (y - my) ** 2; }
      const a = 0.5 * Math.atan2(2 * xy, xx - yy), n0 = -Math.sin(a), n1 = Math.cos(a); line = [n0, n1, n0 * mx + n1 * my];
      const near = pts.filter(([x, y]) => Math.abs(n0 * x + n1 * y - line[2]) < 0.8); if (near.length < 6) break; keep = near;
    }
    lines.push(line);
  }
  const corners = [0, 1, 2, 3].map((i): [number, number] => { const [a, b, d] = lines[(i + 3) % 4], [p, q, r] = lines[i], k = a * q - b * p; return [(d * q - b * r) / k, (a * r - d * p) / k]; });
  if (corners.some(([x, y], i) => !(Math.hypot(x - c[i][0], y - c[i][1]) < 8))) return null;
  steep.sort((a, b) => a - b);
  return { corners, sharp: Math.min(1, steep[steep.length >> 1] * 2) };
}
