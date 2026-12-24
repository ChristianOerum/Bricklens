import { COLORS } from '../catalog/colors.ts';
import { PARTS, turn, turned } from '../catalog/parts.ts';
import type { PackResult } from '../engine/types.ts';
import type { Step } from '../instructions/steps.ts';

/** Plan of one step seen from above, with stud numbers along the edges. */
export function drawMap(cv: HTMLCanvasElement, r: PackResult, colors: Int16Array, steps: Step[], stepOf: Int32Array, at: number, width: number, maxH: number, dpr: number) {
  const s = steps[at], { W, D } = r;
  let x0 = W, z0 = D, x1 = 0, z1 = 0;
  for (const i of s.parts) { const p = r.parts[i], t = turned(p.part, p.rot); x0 = Math.min(x0, p.x); z0 = Math.min(z0, p.z); x1 = Math.max(x1, p.x + t.w); z1 = Math.max(z1, p.z + t.d); }
  // Show the area being worked on with some of its surroundings.
  const grow = (a: number, b: number, lim: number, min: number) => { a -= 2; b += 2; while (b - a < min) { a--; b++; } if (a < 0) { b -= a; a = 0; } if (b > lim) { a -= b - lim; b = lim; } return [Math.max(0, a), b]; };
  [x0, x1] = grow(x0, x1, W, 12); [z0, z1] = grow(z0, z1, D, 10);
  const w = x1 - x0, d = z1 - z0, m = 22, u = Math.min((width - m - 4) / w, (maxH - m - 4) / d, 34);
  const cw = Math.ceil(w * u + m + 4), ch = Math.ceil(d * u + m + 4);
  cv.width = cw * dpr; cv.height = ch * dpr; cv.style.width = `${cw}px`; cv.style.height = `${ch}px`;
  const g = cv.getContext('2d')!; g.scale(dpr, dpr); g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, cw, ch);
  const X = (x: number) => m + (x - x0) * u, Z = (z: number) => m + (z - z0) * u;

  g.strokeStyle = '#DFE6E3'; g.lineWidth = 1; g.beginPath();
  for (let x = x0; x <= x1; x++) { g.moveTo(X(x), Z(z0)); g.lineTo(X(x), Z(z1)); }
  for (let z = z0; z <= z1; z++) { g.moveTo(X(x0), Z(z)); g.lineTo(X(x1), Z(z)); }
  g.stroke();
  // What is already there, from above.
  const top = new Map<number, [number, number, boolean]>();
  r.parts.forEach((p, i) => {
    if (stepOf[i] >= at) return; const t = turned(p.part, p.rot);
    for (let k = 0; k < t.n; k++) { const key = p.x + t.dx[k] + (p.z + t.dz[k]) * W, y = p.y + t.dy[k], e = top.get(key); if (!e || e[0] <= y) top.set(key, [y, i, t.studs.some(([a, b]) => a === t.dx[k] && b === t.dz[k])]); }
  });
  const disc = (x: number, z: number, line: string) => { g.beginPath(); g.arc(X(x + 0.5), Z(z + 0.5), u * 0.29, 0, 7); g.strokeStyle = line; g.lineWidth = 1; g.stroke(); };
  for (const [key, [, i, stud]] of top) {
    const x = key % W, z = (key / W) | 0; if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;
    g.fillStyle = mix(COLORS[colors[i]].hex, 0.72); g.fillRect(X(x), Z(z), u, u);
    if (stud && u > 6) disc(x, z, 'rgba(20,38,59,.18)');
  }
  // The new parts.
  const under = new Set(s.under);
  for (const i of s.parts.slice().sort((a, b) => r.parts[a].y - r.parts[b].y)) {
    const p = r.parts[i], t = turned(p.part, p.rot), hex = COLORS[colors[i]].hex, dark = lum(hex) < 0.3, cells = new Set<number>();
    for (let k = 0; k < t.n; k++) cells.add(t.dx[k] + t.dz[k] * 32);
    g.fillStyle = hex; for (const c of cells) g.fillRect(X(p.x + (c % 32)) - 0.3, Z(p.z + (c >> 5)) - 0.3, u + 0.6, u + 0.6);
    g.beginPath();
    for (const c of cells) {
      const a = c % 32, b = c >> 5, x = X(p.x + a), z = Z(p.z + b);
      if (!a || !cells.has(c - 1)) { g.moveTo(x, z); g.lineTo(x, z + u); } if (!cells.has(c + 1)) { g.moveTo(x + u, z); g.lineTo(x + u, z + u); }
      if (!b || !cells.has(c - 32)) { g.moveTo(x, z); g.lineTo(x + u, z); } if (!cells.has(c + 32)) { g.moveTo(x, z + u); g.lineTo(x + u, z + u); }
    }
    g.setLineDash(under.has(i) ? [4, 3] : []); g.strokeStyle = under.has(i) ? '#D3480B' : '#13201C'; g.lineWidth = Math.max(1.4, u * 0.09); g.stroke(); g.setLineDash([]);
    const line = dark ? 'rgba(255,255,255,.55)' : 'rgba(20,38,59,.45)';
    if (u > 5) for (const [a, b] of t.studs) disc(p.x + a, p.z + b, line);
    // Arrow towards the low side of slopes.
    const def = PARTS[p.part], sh = def.shape;
    if (sh.kind === 'profile' && !['93273', '49307', '35464', '3044', '3043', '3041'].includes(def.id)) {
      const [ax, az] = turn(def.w, def.d, p.rot, def.w / 2, def.d > 1 ? def.d - 1.1 : 0.2), [bx, bz] = turn(def.w, def.d, p.rot, def.w / 2, def.d - 0.2);
      arrow(g, X(p.x + ax), Z(p.z + az), X(p.x + bx), Z(p.z + bz), u, dark ? '#FFFFFF' : '#13201C');
    }
  }
  g.fillStyle = '#56645F'; g.font = '500 11px "Rubik Variable", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const every = u < 8 ? 10 : u < 16 ? 5 : 2;
  for (let x = x0; x < x1; x++) if ((x + 1) % every === 0 || x === x0) g.fillText(String(x + 1), X(x + 0.5), m / 2);
  for (let z = z0; z < z1; z++) if ((z + 1) % every === 0 || z === z0) g.fillText(String(z + 1), m / 2, Z(z + 0.5));
}
function arrow(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, u: number, c: string) {
  const a = Math.atan2(y1 - y0, x1 - x0), k = u * 0.24; g.strokeStyle = c; g.lineWidth = Math.max(1, u * 0.07);
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.moveTo(x1 - k * Math.cos(a - 0.6), y1 - k * Math.sin(a - 0.6)); g.lineTo(x1, y1); g.lineTo(x1 - k * Math.cos(a + 0.6), y1 - k * Math.sin(a + 0.6)); g.stroke();
}
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const lum = (h: string) => { const [r, g, b] = rgb(h); return (0.3 * r + 0.59 * g + 0.11 * b) / 255; };
const mix = (h: string, k: number) => `rgb(${rgb(h).map((v, i) => Math.round(v + ([238, 242, 246][i] - v) * k)).join(',')})`;
