import { COLORS, hexToRgb } from '../catalog/colors.ts';

const lin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const R = lin(r), G = lin(g), B = lin(b);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047);
  const y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** CIEDE2000 colour difference; about 2 is just noticeable side by side. */
export function deltaE(a: readonly number[], b: readonly number[]): number {
  const [L1, a1, b1] = a, [L2, a2, b2] = b, rad = Math.PI / 180;
  const Cm = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const p1 = a1 * (1 + G), p2 = a2 * (1 + G);
  const C1 = Math.hypot(p1, b1), C2 = Math.hypot(p2, b2);
  const hue = (y: number, x: number) => (x === 0 && y === 0 ? 0 : (Math.atan2(y, x) / rad + 360) % 360);
  const h1 = hue(b1, p1), h2 = hue(b2, p2);
  let dh = h2 - h1;
  if (C1 * C2 === 0) dh = 0; else if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dL = L2 - L1, dC = C2 - C1, dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh / 2) * rad);
  const L = (L1 + L2) / 2, C = (C1 + C2) / 2;
  let h = h1 + h2;
  if (C1 * C2 !== 0) h = Math.abs(h1 - h2) <= 180 ? h / 2 : h < 360 ? (h + 360) / 2 : (h - 360) / 2;
  const T = 1 - 0.17 * Math.cos((h - 30) * rad) + 0.24 * Math.cos(2 * h * rad) + 0.32 * Math.cos((3 * h + 6) * rad) - 0.2 * Math.cos((4 * h - 63) * rad);
  const Sl = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2), Sc = 1 + 0.045 * C, Sh = 1 + 0.015 * C * T;
  const Rt = -2 * Math.sqrt(C ** 7 / (C ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh));
}

export const COLOR_LAB = COLORS.map((c) => rgbToLab(...hexToRgb(c.hex)));
const N = COLORS.length;
/** Difference between any two brick colours. */
export const COLOR_DIFF = new Float32Array(N * N);
for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) COLOR_DIFF[i * N + j] = deltaE(COLOR_LAB[i], COLOR_LAB[j]);
export const colorDiff = (a: number, b: number) => COLOR_DIFF[a * N + b];

/** Nearest enabled brick colour, remembered per rounded colour. */
export function makeMatcher(enabled: number[]) {
  const cache = new Int16Array(32768).fill(-1);
  return (r: number, g: number, b: number): number => {
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    if (cache[k] >= 0) return cache[k];
    const lab = rgbToLab((r & 248) + 4, (g & 248) + 4, (b & 248) + 4);
    let best = enabled[0], bd = Infinity;
    for (const c of enabled) { const d = deltaE(lab, COLOR_LAB[c]); if (d < bd) { bd = d; best = c; } }
    return (cache[k] = best);
  };
}
