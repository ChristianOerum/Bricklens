import { deltaE, rgbToLab } from '../src/engine/colorMatch.ts';
import { voxelize } from '../src/engine/voxelize.ts';
import { popcount, type SoupMesh } from '../src/engine/types.ts';

/** Overlap over union of two models that share one millimetre space. */
export function overlap(a: SoupMesh, b: SoupMesh): number {
  const [g, h] = grids(a, b); let i = 0, u = 0;
  for (let c = 0; c < g.bits.length; c++) { i += popcount((g.bits[c] & h.bits[c]) >>> 0); u += popcount((g.bits[c] | h.bits[c]) >>> 0); }
  return i / u;
}
/** Typical and near-worst colour difference over the shared surface (about 10 is a clearly visible shade, 40 another colour). */
export function colorGap(a: SoupMesh, b: SoupMesh): { mid: number; high: number } {
  const [g, h] = grids(a, b), d: number[] = [];
  for (let c = 0; c < g.bits.length; c++) if (g.has[c] && h.has[c]) d.push(deltaE(rgbToLab(g.rgb[c * 3], g.rgb[c * 3 + 1], g.rgb[c * 3 + 2]), rgbToLab(h.rgb[c * 3], h.rgb[c * 3 + 1], h.rgb[c * 3 + 2])));
  d.sort((x, y) => x - y); return { mid: d[d.length >> 1], high: d[Math.floor(d.length * 0.9)] };
}
/** Volume enclosed by a surface; negative when it is inside out. */
export function volume({ pos: p }: SoupMesh): number {
  let v = 0; for (let i = 0; i < p.length; i += 9) v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]); return v / 6;
}
function grids(a: SoupMesh, b: SoupMesh) {
  // Far marker triangles in both keep the grids aligned. They stand outside both models, however wrong a scan is.
  let low = 0, wide = 80, high = 159.98; for (const m of [a, b]) for (let i = 0; i < m.pos.length; i++) { const v = m.pos[i]; if (i % 3 === 1) { low = Math.min(low, v); high = Math.max(high, v); } else wide = Math.max(wide, Math.abs(v)); }
  const pin = (m: SoupMesh): SoupMesh => {
    const e: number[] = []; for (const [s, y] of [[-wide, low], [wide, high]]) for (const [dx, dy] of [[0, 0], [0.01, 0], [0, 0.01]]) e.push(s + dx, y + dy, s);
    return { mats: m.mats, pos: Float32Array.from([...m.pos, ...e]), mat: Uint16Array.from([...m.mat, 0, 0]), ...(m.col && { col: Uint8Array.from([...m.col, ...Array(18).fill(0)]) }) };
  };
  const o = { size: Math.round((60 * Math.max(2 * wide, high - low)) / 160), keepThin: false, brightness: 1, saturation: 1 }, g = voxelize(pin(a), o), h = voxelize(pin(b), o);
  if (g.W !== h.W || g.H !== h.H || g.D !== h.D) throw new Error('Grids do not line up');
  return [g, h] as const;
}
