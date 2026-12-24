import { PARTS, turned } from '../src/catalog/parts.ts';
import { COLORS } from '../src/catalog/colors.ts';
import type { PackResult, PackSettings, SoupMesh } from '../src/engine/types.ts';
import { voxelize } from '../src/engine/voxelize.ts';
import { pack } from '../src/engine/pack.ts';

export const everyPart = PARTS.map((_, i) => i);
export const everyColor = COLORS.map((_, i) => i);
export const settings = (o: Partial<PackSettings> = {}): PackSettings => ({
  parts: everyPart, colors: everyColor, smoothing: 0.4, maxColors: 0, hollow: 'auto', dropLoose: true, seed: 1, ...o,
});
export const build = async (m: SoupMesh, size: number, o: Partial<PackSettings> = {}) => {
  const grid = voxelize(m, { size, keepThin: true, brightness: 1, saturation: 1 });
  return { grid, result: await pack(grid, settings(o)) };
};
/** Independent check of the rules every model must obey. */
export function problems(r: PackResult, s: PackSettings): string[] {
  const out: string[] = [], used = new Map<string, number>();
  r.parts.forEach((p, i) => {
    if (!s.parts.includes(p.part)) out.push(`part ${PARTS[p.part].id} is switched off`);
    if (!s.colors.includes(p.color)) out.push(`colour ${p.color} is switched off`);
    const t = turned(p.part, p.rot);
    for (let k = 0; k < t.n; k++) {
      const x = p.x + t.dx[k], y = p.y + t.dy[k], z = p.z + t.dz[k], key = `${x},${y},${z}`;
      if (x < 0 || y < 0 || z < 0 || x >= r.W || y >= r.H || z >= r.D) out.push(`outside at ${key}`);
      if (used.has(key)) out.push(`overlap at ${key}`);
      used.set(key, i);
    }
  });
  for (const g of r.gaps) if (used.has(`${g[0]},${g[1]},${g[2]}`)) out.push('gap that is filled');
  // A stud must never poke into something without a socket.
  const sockets = new Set<string>();
  for (const p of r.parts) for (const [a, b] of turned(p.part, p.rot).sockets) sockets.add(`${p.x + a},${p.y},${p.z + b}`);
  for (const p of r.parts) { const t = turned(p.part, p.rot); for (const [a, b] of t.studs) { const k = `${p.x + a},${p.y + t.h},${p.z + b}`; if (used.has(k) && !sockets.has(k)) out.push(`stud blocked at ${k}`); } }
  return out;
}
export function signedVolume(m: SoupMesh) {
  let v = 0; const p = m.pos;
  for (let i = 0; i < p.length; i += 9) v += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) + p[i + 1] * (p[i + 5] * p[i + 6] - p[i + 3] * p[i + 8]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
  return v;
}
