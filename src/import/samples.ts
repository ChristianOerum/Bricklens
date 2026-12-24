import type { SoupMesh } from '../engine/types.ts';
import { both, box, Clay, egg, flipX, flipZ, lathe, limb, slab, type Solid } from './sculpt.ts';

/** Example models, sculpted at about one unit per stud and in real brick colours. */
const C = {
  white: '#F4F4F4', grey: '#969696', dark: '#646464', black: '#1B2A34', red: '#B40000', orange: '#D67923', amber: '#FCAC00', yellow: '#FAC80A', pale: '#FFEC6C', green: '#58AB41', forest: '#00852B', lime: '#A5CA18',
  pine: '#00451A', sky: '#68C3E2', azure: '#469BC3', blue: '#1E5AA8', brown: '#5F3109', wood: '#91501C', tan: '#D7BA8C', pink: '#FF9ECD', rose: '#D3359D', cream: '#FFC995',
};
const pairX = (s: Solid) => [s, flipX(s)], pairZ = (s: Solid) => [s, flipZ(s)];
/** Cylinder lying along z. */
const wheel = (x: number, y: number, z: number, r: number, half: number): Solid => ({ d: (a, b, c) => Math.max(Math.hypot(a - x, b - y) - r, Math.abs(c - z) - half), lo: [x - r, y - r, z - half], hi: [x + r, y + r, z + half] });
const chain = (pts: [number, number, number, number][]) => pts.slice(1).map((p, i) => limb([pts[i][0], pts[i][1], pts[i][2]], [p[0], p[1], p[2]], pts[i][3], p[3]));

function lighthouse() {
  const m = new Clay([-14, 0, -14], [14, 40, 14], 0.33), T = [-3, -2] as const;
  const wave = (r: number, k: number): Solid => ({ d: (x, _y, z) => { const a = Math.atan2(z, x); return Math.abs(Math.hypot(x, z) - r - 0.7 * Math.sin(a * 5 + k)) - 0.55; }, lo: [-14, 0, -14], hi: [14, 3, 14] });
  m.add(C.blue, 0, lathe([0, 0, 0], [[13.4, 0], [13.4, 1.3]])).paint(C.azure, lathe([0, 0, 0], [[11.8, 0], [11.8, 2]])).paint(C.white, wave(11, 0));
  m.add(C.dark, 1.2, egg([-2.5, 1, -1.5], [8, 6, 7.5]), egg([5, 1, 2.5], [5.6, 4.4, 5]), egg([-6.5, 1, 4.5], [3, 3, 2.6]), egg([4, 0.5, -6], [3.4, 3.2, 3]));
  m.paint(C.grey, egg([-8, 3, 0], [3, 2.6, 4]), egg([2, 2, 7], [4, 2, 3]), egg([5, 2, -6], [3, 2.4, 2.6]), egg([10, 2.5, 2], [2.2, 2.2, 3]));
  m.cut(null, box([-2.5, 11, -1.5], [9, 5, 9]), box([6, 9.4, 3], [6, 4.8, 6])).add(C.green, 0.6, egg([-2.5, 5.3, -1.3], [5.8, 1.4, 5.4]), egg([5.6, 4.2, 2.6], [4.5, 1.1, 4]));
  m.add(C.white, 0, lathe([T[0], 0, T[1]], [[4.3, 5], [3.9, 9], [3.5, 14], [3.1, 20], [2.9, 27]])).paint(C.red, ...[10.4, 17.6, 24.6].map((y) => box([T[0], y, T[1]], [5, 1.8, 5])));
  m.add(C.dark, 0, lathe([T[0], 0, T[1]], [[3, 26], [4.3, 27.4], [4.3, 28.6]])).add(C.yellow, 0, lathe([T[0], 0, T[1]], [[2.4, 28], [2.4, 32.2]]));
  m.paint(C.black, ...[0, 1, 2, 3].map((i) => { const a = Math.PI / 4 + (i * Math.PI) / 2; return box([T[0] + 2 * Math.cos(a), 30.4, T[1] + 2 * Math.sin(a)], [0.6, 1.8, 0.6]); }));
  m.add(C.red, 0, lathe([T[0], 0, T[1]], [[3.4, 32], [3.3, 32.8], [1.4, 35], [0.7, 36.2], [0.7, 37.4]]));
  m.paint(C.brown, box([T[0], 7.4, T[1] + 4], [1.1, 1.9, 2])).paint(C.black, box([T[0], 14.2, T[1] + 4], [0.6, 1, 2]), box([T[0], 21, T[1] + 4], [0.6, 1, 2]), box([T[0] + 4, 14.2, T[1]], [2, 1, 0.6]), box([T[0] + 4, 21, T[1]], [2, 1, 0.6]));
  m.add(C.white, 0, box([6, 6.5, 2.4], [2.6, 2.4, 3.4])).add(C.blue, 0, slab([[2.6, 8.6], [9.4, 8.6], [6, 11.8]], 2.4, 3.9));
  m.add(C.dark, 0, box([7.4, 11, 0.6], [0.6, 1.6, 0.6])).paint(C.brown, box([6, 6.2, 5.8], [0.7, 1.5, 0.5])).paint(C.yellow, box([8.6, 6.9, 1.2], [0.5, 0.8, 0.7]), box([8.6, 6.9, 3.9], [0.5, 0.8, 0.7]));
  return m.build();
}

function fox() {
  const m = new Clay([-9, 0, -9], [12, 28, 12], 0.28), O = C.orange;
  m.add(O, 1.4, egg([0, 7.8, -0.4], [4.9, 7.6, 4.9]), limb([0, 12, 0.6], [0, 17, 1.6], 3.4, 3.2), ...pairX(egg([4, 3.5, 0.6], [2.7, 3.7, 3.9])), ...pairX(limb([2, 9.4, 3.2], [2, 1.2, 4.6], 1.7, 1.4)));
  m.add(C.brown, 0.4, ...pairX(egg([2, 0.9, 5.3], [1.6, 1.3, 2])), ...pairX(egg([4.4, 0.8, 4], [1.6, 1.2, 1.9]))).paint(C.brown, ...pairX(egg([2, 1.4, 4.8], [1.9, 3, 2.4])));
  m.add(C.white, 0.6, egg([0, 10.4, 3.1], [2.7, 5, 2.3]));
  m.add(O, 0.8, egg([0, 18.8, 2], [5.2, 4.3, 4.5]), limb([0, 17.7, 5], [0, 17.3, 8.9], 2.2, 1.25));
  m.add(C.white, 0.5, ...pairX(egg([3.6, 17.2, 3.8], [2.3, 2, 2.7]))).paint(C.white, { d: (_x, y, z) => Math.max(y - 17.2, 4.2 - z), lo: [-5, 14.6, 4.2], hi: [5, 17.2, 12] });
  m.add(O, 0.5, ...pairX(limb([3, 21.2, 1.2], [4.3, 26, 0.8], 2, 0.6))).paint(C.black, ...pairX(egg([4.4, 26.2, 0.8], [1.8, 1.9, 1.8]))).paint(C.cream, ...pairX(egg([3.5, 23.2, 2.6], [0.9, 1.7, 1.1])));
  m.add(C.black, 0, egg([0, 18.1, 10], [1.05, 0.85, 0.85]), ...pairX(egg([2.3, 19.7, 5.9], [0.8, 1, 0.8])));
  m.add(O, 1, ...chain([[0.5, 2.6, -3.6, 1.8], [5.5, 2.7, -5, 2.4], [8.8, 2.9, -1.6, 2.9], [9.2, 2.9, 2.8, 2.7]])).add(C.white, 0.4, limb([9, 2.9, 4.2], [7.9, 2.6, 8], 2.4, 0.8));
  return m.build();
}

/** Cylinder lying along x. */
const tube = (x0: number, x1: number, y: number, z: number, r: number): Solid => ({ d: (a, b, c) => Math.max(Math.hypot(b - y, c - z) - r, x0 - a, a - x1), lo: [x0, y - r, z - r], hi: [x1, y + r, z + r] });
const within = (lo: Solid['lo'], hi: Solid['hi'], d: Solid['d']): Solid => ({ d, lo, hi });

function train() {
  const m = new Clay([-23, 0, -7], [19, 29, 7], 0.32), G = C.pine;
  // Track
  m.add(C.grey, 0, box([-2, 0, 0], [20.5, 1.1, 6.4], 0.3)).add(C.brown, 0, ...Array.from({ length: 10 }, (_, i) => box([-20 + i * 4, 1.2, 0], [0.95, 0.7, 5.6])));
  m.add(C.dark, 0, ...pairZ(box([-2, 2, 3.7], [20.5, 0.6, 0.55])));
  // Frame, wheels and rods
  m.add(C.black, 0, box([-0.5, 5.2, 0], [14, 1.6, 2.8]), box([-17, 5, 0], [4.6, 1.4, 2.8]), box([-12.6, 4.8, 0], [1.6, 0.7, 1]));
  for (const x of [-8, -1.4, 5.2]) m.add(C.red, 0, ...pairZ(wheel(x, 5.3, 3.9, 3, 0.9))).paint(C.black, ...pairZ(within([x - 3, 2, 3], [x + 3, 9, 5], (a, b) => 2.45 - Math.hypot(a - x, b - 5.3)))).paint(C.red, ...pairZ(wheel(x, 5.3, 3.9, 0.9, 1)));
  for (const x of [10.4, 13.6, -19.4, -14.8]) m.add(C.red, 0, ...pairZ(wheel(x, 4.1, 3.9, 1.8, 0.8))).paint(C.black, ...pairZ(wheel(x, 4.1, 3.9, 0.8, 1)));
  m.add(C.grey, 0, ...pairZ(box([-1.4, 5.3, 5], [6.8, 0.45, 0.5])), ...pairZ(tube(7.6, 12, 6, 4.8, 1.2)));
  m.add(C.red, 0, box([0.6, 8.3, 0], [14.6, 0.6, 5]));
  // Boiler
  m.add(G, 0, tube(-5, 11.4, 12, 0, 3.7)).add(C.black, 0, tube(11.2, 15, 12, 0, 3.95)).add(C.dark, 0, tube(14.8, 15.7, 12, 0, 2.7)).add(C.amber, 0, egg([15.8, 12, 0], [0.8, 0.9, 0.9]));
  m.paint(C.amber, ...[-1.6, 3.2, 8].map((x) => box([x, 12, 0], [0.5, 5, 5])));
  m.add(C.black, 0, lathe([12.8, 0, 0], [[1.5, 14], [1.3, 18], [2.3, 20], [2.3, 21.2]])).paint(C.amber, box([12.8, 20.9, 0], [3, 0.6, 3]));
  m.add(C.amber, 0, lathe([5.6, 0, 0], [[1.8, 14.4], [1.8, 16.6], [1.3, 17.6], [0.5, 18]])).add(G, 0, lathe([0.8, 0, 0], [[1.7, 14.4], [1.7, 16.2], [1, 17.1]]));
  m.add(C.pale, 0, tube(14.6, 16.4, 17, 0, 1.2)).add(C.black, 0, box([14.4, 16.2, 0], [0.8, 1.8, 0.8]));
  // Cab
  m.add(G, 0, box([-8.4, 13, 0], [3.9, 5, 5])).add(C.black, 0, within([-13.4, 17.6, -6], [-3.4, 20.6, 6], (x, y, z) => Math.max(Math.abs(x + 8.4) - 5, y - 20.3 + 0.055 * z * z, 17.8 - y, Math.abs(z) - 5.8)));
  m.paint(C.pale, ...pairZ(box([-8.4, 14.6, 5], [2.2, 1.8, 1])), ...pairZ(box([-4.6, 15.2, 3.2], [1, 1.5, 1.1]))).paint(C.amber, ...pairZ(box([-8.4, 10, 5], [4, 0.45, 1])));
  m.add(C.red, 0, box([15.2, 7.4, 0], [0.7, 1.4, 5]), within([15, 2.4, -5], [19, 7, 5], (x, y, z) => Math.max(15 - x, x - 18.6 + (y - 2.6) * 0.75 + Math.abs(z) * 0.35, 2.5 - y, y - 6.8, Math.abs(z) - 4.6)));
  // Tender with coal
  m.add(G, 0, box([-17.4, 9.2, 0], [4.4, 3.4, 4.8])).paint(C.amber, box([-17.4, 12, 0], [5, 0.45, 5])).add(C.black, 0.4, egg([-17.4, 12.2, 0], [3.7, 2.4, 3.9]), egg([-15.8, 13, 1.4], [1.6, 1.4, 1.6]), egg([-19, 12.8, -1.2], [1.7, 1.4, 1.8]));
  // Smoke
  m.add(C.white, 0.6, egg([12.4, 22.2, 0], [2.3, 1.9, 2.2]), egg([10, 24.4, 0.5], [3, 2.5, 2.8]), egg([5.8, 25.2, -0.5], [2.9, 2.2, 2.6]), egg([2, 25.6, 0.3], [1.9, 1.5, 1.8]));
  return m.build();
}

function ship() {
  const m = new Clay([-19, 0, -10], [20, 36, 10], 0.33);
  const oval = (rx: number, rz: number, h: number) => within([-rx, 0, -rz], [rx, h, rz], (x, y, z) => Math.max((Math.hypot(x / rx, z / rz) - 1) * rz, y - h));
  // Sea
  m.add(C.blue, 0, oval(18.4, 9.6, 1.4)).paint(C.azure, oval(16.6, 8, 2));
  m.add(C.azure, 0.6, ...[[13, 5, 2.4], [-13, -5, 2.2], [-6, 7, 2.6], [5, -7.2, 2.6], [4, 7.2, 2]].map(([x, z, r]) => egg([x, 1, z], [r, 1.5, 1.2])));
  // Hull: fuller in the middle, with a raised bow and stern
  const rim = (x: number) => 8.2 + (x > 0 ? 0.017 : 0.012) * x * x, half = (x: number, y: number) => { const t = (x + 0.5) / (x > -0.5 ? 14.6 : 13); return t * t >= 1 ? -1 : 4.9 * (1 - Math.abs(t) ** (t > 0 ? 2.2 : 4)) ** 0.7 * (0.62 + 0.38 * Math.min(1, y / 8)); };
  const hull = (grow: number, lo: number, hi: number, up = 0) => within([-14, 0, -6], [15, 14, 6], (x, y, z) => Math.max(Math.abs(z) - half(x, y) - grow, lo - y + (lo > 0 ? rim(x) - 8.2 : 0), y - (hi || rim(x) + up)));
  m.add(C.wood, 0, hull(0, 0, 0)).paint(C.white, oval(17, 6.6, 1.9)).add(C.white, 0, both(oval(15.6, 5.9, 1.9), box([0, 0, 0], [16, 2, 7])));
  m.paint(C.brown, hull(1, 0, 4.4)).paint(C.white, oval(17, 6.6, 1.9)).paint(C.amber, within([-14, 4, -7], [15, 13, 7], (x, y) => Math.abs(y - rim(x) + 2.7) - 0.45));
  m.cut(C.tan, within([-7.4, 6, -5], [9, 14, 5], (x, y, z) => Math.max(Math.abs(z) - half(x, y) + 1.1, rim(x) - 1.3 - y, -7.4 - x, x - 9)));
  m.paint(C.black, ...[-5.2, -1.4, 2.4, 6.2].flatMap((x) => pairZ(box([x, 5.9, 4.6], [0.75, 0.75, 1.8]))));
  // Stern cabin
  m.add(C.wood, 0, box([-10.4, 11, 0], [3, 2.6, 4])).paint(C.amber, box([-10.4, 13.2, 0], [4, 0.45, 5])).paint(C.pale, ...[-2.2, 0, 2.2].map((z) => box([-13.4, 11.3, z], [0.8, 0.8, 0.65])), ...pairZ(box([-10.4, 11.3, 4], [1, 0.8, 0.7]))).add(C.brown, 0, box([-10.4, 14.1, 0], [3.4, 0.6, 4.4]));
  m.add(C.pale, 0, egg([-13.4, 15.6, 0], [0.9, 1.1, 0.9])).add(C.brown, 0, box([-13.2, 14.2, 0], [0.6, 0.8, 0.6]));
  // Masts and sails
  m.add(C.brown, 0, limb([0, 6, 0], [0, 33, 0], 1.15, 0.85), limb([8, 6, 0], [8, 28.6, 0], 1.1, 0.85), limb([-8.2, 12, 0], [-8.2, 25.4, 0], 1.05, 0.85), limb([12, 10.4, 0], [19, 14.6, 0], 0.9, 0.55));
  const sail = (x: number, y: number, h: number, w: number, belly: number) => within([x - 1, y - h, -w - 0.6], [x + belly + 1.6, y + h, w + 0.6], (a, b, c) => { const v = (b - y) / h, k = c / w; return Math.max(Math.abs(a - x - 0.5 - belly * (1 - k * k) * (1 - v * v * 0.7)) - 0.78, Math.abs(b - y) - h, Math.abs(c) - w * (1 - 0.1 * (v + 1))); });
  const rig: [number, number, number, number, number][] = [[0, 16.2, 4, 7.2, 2.2], [0, 25.6, 3.7, 5.8, 1.7], [8, 15.4, 3.4, 6, 1.9], [8, 23.2, 3, 4.8, 1.4], [-8.2, 20, 3.2, 4.6, 1.3]];
  for (const [x, y, h, w, b] of rig) m.add(C.white, 0, sail(x, y, h, w, b)).add(C.brown, 0, box([x, y + h + 0.3, 0], [0.7, 0.5, w * 0.86]), box([x, y - h - 0.2, 0], [0.7, 0.45, w * 0.95]));
  m.paint(C.red, ...rig.map(([x, y, h, w, b]) => both(sail(x, y, h, w, b), box([x + 1, y, 0], [5, h * 0.3, w + 1]))));
  m.add(C.white, 0, slab([[9.4, 13], [17.8, 14.8], [9.2, 21.6]], 0, 0.75));
  m.add(C.red, 0, slab([[0, 32.2], [-4.6, 33.4], [0, 34.8]], 0, 0.7), slab([[8, 27.6], [4.6, 28.6], [8, 29.8]], 0, 0.7), slab([[-8.2, 24.6], [-11.6, 25.6], [-8.2, 26.8]], 0, 0.7));
  return m.build();
}

function toucan() {
  const m = new Clay([-12, 0, -9], [16, 30, 9], 0.29), B = C.black;
  // Mossy log
  m.add(C.brown, 0, limb([0, 3, -7.4], [0, 3, 7.4], 3)).add(C.brown, 0.5, limb([-2, 3, 4.4], [-5.4, 5, 5.6], 1.3, 0.9), box([0, 0.5, 0], [3.4, 0.6, 7]));
  m.paint(C.tan, ...pairZ(wheel(0, 3, 10, 2.5, 2))).paint(C.wood, ...pairZ(wheel(0, 3, 10, 1.5, 2))).paint(C.tan, ...pairZ(wheel(0, 3, 10, 0.7, 2)));
  m.add(C.green, 0.5, egg([-0.6, 5.5, 4.6], [2.5, 1.1, 2]), egg([0.4, 5.6, -4.8], [2.4, 1, 2.1])).add(C.lime, 0.3, egg([-1.6, 5.9, -3.6], [1.2, 0.9, 1.2]));
  m.add(C.green, 0, egg([3.4, 1, 5], [3.2, 1.3, 1.5]), egg([-3.8, 1.2, 1], [3, 1.4, 1.6]), egg([3.6, 1, -4.6], [3, 1.2, 1.5])).add(C.pink, 0, ...[0, 1, 2, 3, 4].map((i) => egg([2.6 + 1.1 * Math.cos(i * 1.257), 3.4 + 1.1 * Math.sin(i * 1.257), 6], [0.85, 0.85, 1.2]))).add(C.yellow, 0, egg([2.6, 3.4, 6.6], [0.75, 0.75, 1]));
  // Bird
  m.add(B, 0, limb([-3.4, 10, 0], [-8.4, 2.6, 0], 2.1, 1.5)).paint(C.red, egg([-5.6, 7, 0], [1.9, 1.7, 3]));
  m.add(B, 1.6, egg([-0.8, 12.8, 0], [4.3, 6.8, 4]), egg([1.2, 21.4, 0], [4.2, 4.3, 3.9]));
  m.add(B, 0.5, ...pairZ(egg([-2, 12.2, 3.4], [3, 5, 1.3])));
  m.paint(C.white, within([0.4, 14.4, -5], [8, 22, 5], (x, y, z) => Math.max(14.4 - y, (Math.hypot((x - 5) / 4.4, (y - 18.6) / 4.6, z / 4.4) - 1) * 4.4))).paint(C.yellow, within([1.4, 13.2, -5], [8, 16, 5], (_x, y) => Math.max(13.2 - y, y - 16))).paint(C.red, within([1.4, 11.8, -5], [8, 13.2, 5], (_x, y) => Math.max(11.8 - y, y - 13.2)));
  m.paint(C.sky, ...pairZ(box([2.4, 22.6, 3.4], [1.5, 1.3, 1.6]))).paint(B, ...pairZ(box([2.4, 22.6, 3.4], [0.6, 0.65, 1.8])));
  m.add(C.azure, 0, ...pairZ(limb([0.6, 8, 1.9], [1.2, 5.9, 1.9], 0.9, 0.8)), ...pairZ(box([1.9, 6.1, 1.9], [1.7, 0.55, 1.1], 0.2)));
  // Beak: tall at the face, curving down to a dark tip
  const mid = (x: number) => 21.6 - 0.032 * (x - 4) ** 2, tall = (x: number) => 2.75 * Math.sqrt(Math.max(0, 1 - ((x - 4) / 11.4) ** 2)) + 0.15;
  const beak = within([4, 13, -2], [15.4, 25, 2], (x, y, z) => { const h = tall(x), w = 1.75 * (h / 2.9); return Math.max((Math.hypot((y - mid(x)) / h, z / w) - 1) * w, 4 - x); });
  m.add(C.orange, 0, beak).paint(C.yellow, both(beak, within([4, 13, -2], [15.4, 25, 2], (x, y) => mid(x) + tall(x) * 0.42 - y))).paint(C.red, both(beak, within([4, 13, -2], [12.6, 25, 2], (x, y) => y - mid(x) + tall(x) * 0.45)));
  m.paint(B, both(beak, box([15, 18, 0], [2.4, 6, 3])), both(beak, box([4.4, 21, 0], [0.55, 5, 3])));
  return m.build();
}

function cherry() {
  const m = new Clay([-15, 0, -11], [15, 32, 11], 0.31);
  // Glazed pot
  m.add(C.dark, 0, ...pairX(box([5.6, 0.8, 4], [1.6, 0.8, 1.2])), ...pairX(box([5.6, 0.8, -4], [1.6, 0.8, 1.2])));
  m.add(C.blue, 0, within([-9, 1.2, -7], [9, 6, 7], (x, y, z) => { const g = 0.22 * (y - 1.2); return Math.max(Math.abs(x) - 7.5 - g, Math.abs(z) - 5 - g, 1.2 - y, y - 5.6); })).add(C.blue, 0, box([0, 6.2, 0], [9.4, 0.8, 6.8], 0.3)).paint(C.azure, box([0, 6.4, 0], [10, 0.7, 7]), box([0, 3, 0], [10, 0.45, 8]));
  m.add(C.green, 0, egg([0, 6.6, 0], [8.4, 1.6, 5.8])).paint(C.forest, egg([-5, 8, 2], [2.4, 2, 2]), egg([5.4, 7.6, -1.6], [2.2, 2, 2.2])).add(C.grey, 0, egg([4.8, 7.4, 3], [1.9, 1.4, 1.5]), egg([6.8, 7.1, 1.6], [1.1, 0.9, 1]));
  m.paint(C.pink, ...[[-3, 4.4], [1.6, 4.8], [-6, -1], [2.6, 1.8], [7, -0.6]].map(([x, z]) => egg([x, 8, z], [0.7, 2, 0.7])));
  // Leaning trunk and branches
  m.add(C.brown, 0.8, ...chain([[-1.5, 7, 0, 2.8], [-3.4, 10.6, 0.4, 2.2], [-1.8, 14.6, 0.2, 1.8], [1.6, 18, -0.4, 1.6], [1.8, 22, -0.4, 1.3], [-0.6, 25.6, 0, 1.1]]), limb([-3.4, 7.6, 1.2], [-5.4, 7, 3], 1.3, 0.8), limb([0, 7.6, -1], [2.2, 7, -2.8], 1.3, 0.8));
  m.add(C.brown, 0.6, limb([-3, 11.6, 0.4], [-9, 14, 1.2], 1.3, 1), limb([0.8, 17, 0], [8.4, 16.4, 1], 1.3, 1), limb([1.4, 18.6, 0], [-6, 21, -1.4], 1.2, 0.9), limb([1.8, 21, 0], [6.8, 22.8, -0.8], 1.1, 0.9), limb([0.6, 16.4, 0], [1, 17.4, 5], 1, 0.9));
  // Blossom: [x, y, z, half width, half height, half depth]
  const pads: [number, number, number, number, number, number][] = [[-9.4, 15.4, 1.2, 4.4, 1.9, 4], [9.2, 17.6, 1, 4.6, 2, 4.2], [-6.6, 22.4, -1.4, 4.4, 2, 4], [7, 24.2, -0.8, 4, 1.9, 3.8], [-0.4, 27.8, 0, 5, 2.6, 4.6], [1, 18.8, 5.6, 3.2, 1.6, 2.6]];
  pads.forEach(([x, y, z, a, b, c]) => {
    const ring = (n: number, turn: number, f: (u: number, v: number, i: number) => Solid) => Array.from({ length: n }, (_, i) => { const t = (i / n) * Math.PI * 2 + turn; return f(Math.cos(t), Math.sin(t), i); });
    m.add(C.pink, 0.5, egg([x, y, z], [a, b, c]), ...ring(6, x, (u, v, i) => egg([x + a * 0.66 * u, y + b * (i % 2 ? 0.1 : 0.4), z + c * 0.66 * v], [a * 0.42, b * 0.72, c * 0.42])), egg([x + 0.6, y + b * 0.7, z], [a * 0.5, b * 0.7, c * 0.5]));
    m.paint(C.rose, box([x, y - b, z], [a * 1.2, b * 0.55, c * 1.2]));
    m.paint(C.white, ...ring(5, x + 0.5, (u, v) => egg([x + a * 0.7 * u, y + b * 0.8, z + c * 0.7 * v], [0.8, 1.6, 0.8])), egg([x + 0.6, y + b * 1.3, z + 0.4], [0.9, 1, 0.9]));
  });
  return m.build();
}

export const SAMPLES: { id: string; name: string; size: number; make: () => SoupMesh }[] = [
  { id: 'lighthouse', name: 'Lighthouse', size: 44, make: lighthouse },
  { id: 'train', name: 'Steam train', size: 44, make: train },
  { id: 'fox', name: 'Fox', size: 32, make: fox },
  { id: 'ship', name: 'Sailing ship', size: 43, make: ship },
  { id: 'toucan', name: 'Toucan', size: 36, make: toucan },
  { id: 'cherry', name: 'Cherry tree', size: 37, make: cherry },
];
