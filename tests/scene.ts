/** A lived-in place for simulated photos without the marker sheet: a cloth on a table in a furnished room. */
export interface Scene { ground: (x: number, z: number) => number[] | null; far: (from: number[], dir: number[]) => number[] }

const hash = (a: number, b: number, s: number) => { let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Smooth random pattern between 0 and 1. */
function noise(x: number, y: number, s: number): number {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  return (hash(i, j, s) * (1 - u) + hash(i + 1, j, s) * u) * (1 - v) + (hash(i, j + 1, s) * (1 - u) + hash(i + 1, j + 1, s) * u) * v;
}
/** Flowery cloth: patches in a few related shades with finer print on top. */
const cloth = (x: number, z: number): number[] => {
  const n = noise(x / 14, z / 14, 1), m = noise(x / 5, z / 5, 2), base = n > 0.62 ? [150, 62, 58] : n > 0.4 ? [214, 201, 178] : [70, 88, 120], k = 0.8 + 0.4 * m, dot = noise(x / 2.6, z / 2.6, 3) > 0.72 ? 0.7 : 1;
  return base.map((v) => v * k * dot);
};
/** Plain wooden table: hardly any pattern. */
const plain = (x: number, z: number): number[] => { const k = 0.98 + 0.04 * noise(x / 60, z / 9, 5); return [186 * k, 158 * k, 122 * k]; };
/** Ordinary wooden table: long soft grain, fine pores, a few knots. */
const wood = (x: number, z: number): number[] => {
  const bend = 14 * noise(x / 160, z / 60, 21), g = noise(x / 110, (z + bend) / 4.2, 22), f = noise(x / 26, (z + bend) / 1.3, 23), t = noise(x / 240, z / 70, 24), pore = noise(x / 9, z / 0.9, 25) > 0.86 ? 0.88 : 1;
  const i = Math.floor(x / 170), j = Math.floor(z / 120), kx = (i + 0.2 + 0.6 * hash(i, j, 26)) * 170, kz = (j + 0.2 + 0.6 * hash(i, j, 27)) * 120, r = Math.hypot((x - kx) / 1.8, z - kz), knot = hash(i, j, 28) > 0.6 && r < 9 ? 0.62 + 0.04 * r : 1;
  const k = (0.84 + 0.16 * g + 0.09 * f + 0.1 * t) * pore * knot; return [172 * k, 128 * k, 84 * k];
};
/** White laminate table with a few crumbs and scratches. */
const white = (x: number, z: number): number[] => { const i = Math.floor(x / 40), j = Math.floor(z / 40), r = Math.hypot(x - (i + hash(i, j, 31)) * 40, z - (j + hash(i, j, 32)) * 40), k = (0.985 + 0.02 * noise(x / 50, z / 50, 33)) * (hash(i, j, 34) > 0.75 && r < 1.4 ? 0.7 : 1); return [226 * k, 224 * k, 218 * k]; };
/** Room of 3 × 3 m with shelves, pictures and a window. */
const room = (C: number[], d: number[]): number[] => {
  const wall = [[0, 1500], [0, -1500], [2, 1500], [2, -1500]], floor = -720; let best = Infinity, side = -1;
  wall.forEach(([a, at], i) => { const s = (at - C[a]) / d[a]; if (s > 0 && s < best) { best = s; side = i; } }); const f = (floor - C[1]) / d[1], c = (1500 - C[1]) / d[1];
  if (f > 0 && f < best) { best = f; side = 4; } if (c > 0 && c < best) { best = c; side = 5; }
  const p = d.map((v, i) => C[i] + v * best), u = side < 2 ? p[2] : p[0], v = side > 3 ? p[2] : p[1]; if (side === 5) return [226, 224, 218];
  const i = Math.floor(u / 260), j = Math.floor(v / 210), r = hash(i, j, 11 + side), g = 0.75 + 0.35 * noise(u / 40, v / 40, 12 + side);
  const shade = r > 0.8 ? [92, 70, 52] : r > 0.62 ? [60, 84, 92] : r > 0.5 ? [168, 140, 70] : side === 4 ? [128, 112, 98] : [200, 194, 182]; return shade.map((q) => q * g);
};
/** The hard case: bare walls that give nothing to go by. */
const bare = (C: number[], d: number[]): number[] => { const l = Math.hypot(...d), k = 0.86 + 0.08 * (d[1] / l) + 0.05 * (d[0] / l) + 0.02 * noise((d[0] / l) * 3 + C[0] / 900, (d[1] / l) * 3, 41); return [214 * k, 208 * k, 198 * k]; };
const top = (f: (x: number, z: number) => number[]) => (x: number, z: number) => (Math.abs(x) < 420 && Math.abs(z) < 420 ? f(x, z) : null);
export const SCENES = { woodbare: { ground: top(wood), far: bare }, wood: { ground: top(wood), far: room }, white: { ground: top(white), far: room }, cloth: { ground: (x, z) => (Math.abs(x) < 420 && Math.abs(z) < 420 ? cloth(x, z) : null), far: room }, plain: { ground: (x, z) => (Math.abs(x) < 420 && Math.abs(z) < 420 ? plain(x, z) : null), far: room } } satisfies Record<string, Scene>;
