export interface Pixels { w: number; h: number; data: Uint8ClampedArray }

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
