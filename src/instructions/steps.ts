import { turned } from '../catalog/parts.ts';
import { buildOrder } from '../engine/stability.ts';
import type { PackResult } from '../engine/types.ts';

export interface Step {
  /** Layer number for people, counted from 1, and its height in plates. */
  layer: number; y: number;
  /** All parts added in this step (indexes into result.parts). */
  parts: number[];
  /** Those that must be pushed on from below. */
  under: number[];
}

/** Layer by layer, bottom to top. Busy layers are split into areas. */
export function makeSteps(r: PackResult, perStep: number): Step[] {
  const { level, order, under, after } = buildOrder(r.parts, r.W, r.D);
  // Parts that depend on each other inside one layer stay together, in order.
  const root = new Int32Array(r.parts.length), groups = new Map<number, number[]>();
  for (const i of order) { root[i] = after[i] >= 0 ? root[after[i]] : i; (groups.get(root[i]) ?? groups.set(root[i], []).get(root[i])!).push(i); }
  const layers = new Map<number, number[]>();
  for (const k of groups.keys()) (layers.get(level[k]) ?? layers.set(level[k], []).get(level[k])!).push(k);

  const steps: Step[] = [];
  [...layers.keys()].sort((a, b) => a - b).forEach((y, n) => {
    const count = (g: number[]) => g.reduce((s, k) => s + groups.get(k)!.length, 0);
    const split = (g: number[]): number[][] => {
      if (count(g) <= perStep || g.length < 2) return [g];
      const c = (k: number, ax: 'x' | 'z') => { const p = r.parts[k], t = turned(p.part, p.rot); return ax === 'x' ? p.x + t.w / 2 : p.z + t.d / 2; };
      const span = (ax: 'x' | 'z') => { const v = g.map((k) => c(k, ax)); return Math.max(...v) - Math.min(...v); };
      const ax = span('x') >= span('z') ? 'x' : 'z', s = g.slice().sort((a, b) => c(a, ax) - c(b, ax)), m = s.length >> 1;
      return [...split(s.slice(0, m)), ...split(s.slice(m))];
    };
    for (const g of split(layers.get(y)!)) {
      const all = g.flatMap((k) => groups.get(k)!), size = Math.min(all.length, Math.max(perStep, 4));
      for (let k = 0; k < all.length; k += size) { const parts = all.slice(k, k + size); steps.push({ layer: n + 1, y, parts, under: parts.filter((i) => under[i]) }); }
    }
  });
  return steps;
}

export interface PartCount { part: number; color: number; n: number }
export function countParts(r: PackResult, which?: number[]): PartCount[] {
  const m = new Map<number, PartCount>();
  for (const i of which ?? r.parts.keys()) { const p = r.parts[i], k = p.part * 1000 + p.color, e = m.get(k); if (e) e.n++; else m.set(k, { part: p.part, color: p.color, n: 1 }); }
  return [...m.values()].sort((a, b) => b.n - a.n || a.part - b.part);
}
