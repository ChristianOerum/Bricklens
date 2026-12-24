/**
 * Part catalogue. Adding a part means adding one row here.
 *
 * Local part space: x = width (studs), z = depth (studs), y = up (plates).
 * Slopes keep their high side at z = 0 and fall towards +z.
 */
export type Shape =
  | { kind: 'box' }
  /** Side outline (z in studs, y in plates) stretched across the width. */
  | { kind: 'profile'; outline: [number, number][] }
  /** Footprint outline (x, z in studs) stretched up the full height. */
  | { kind: 'prism'; outline: [number, number][] }
  /** Two 45 degree slopes meeting on a corner. */
  | { kind: 'cornerOut' }
  | { kind: 'cornerIn' };

export type GroupId =
  | 'brick' | 'tall' | 'plate' | 'bigplate' | 'cornerplate' | 'tile'
  | 'slope' | 'steep' | 'invslope' | 'cheese' | 'curve' | 'round';

export interface PartDef {
  /** Design number, as printed inside the part. */
  id: string;
  name: string;
  group: GroupId;
  w: number; d: number; h: number;
  shape: Shape;
  /** Which cells have a stud on top (indexed x + z*w). */
  studs: boolean[];
  /** Which cells can sit on a stud below. */
  sockets: boolean[];
  /** BrickLink item number and LDraw file. */
  bl: string; ld: string;
  /** Part of the "common parts" preset. */
  common: boolean;
  /** LDraw origin in local space (studs, plates, studs). */
  origin: [number, number, number];
  /** Extra quarter turns between this catalogue and the LDraw file. */
  ldTurn: number;
}

export const GROUPS: { id: GroupId; name: string; note: string }[] = [
  { id: 'brick', name: 'Bricks', note: 'The basic building blocks' },
  { id: 'tall', name: 'Tall bricks', note: '2 to 3 bricks high' },
  { id: 'plate', name: 'Plates', note: 'A third of a brick high' },
  { id: 'bigplate', name: 'Large plates', note: 'Tie big models together' },
  { id: 'cornerplate', name: 'Corner and cut plates', note: 'Rounder outlines' },
  { id: 'tile', name: 'Tiles', note: 'Smooth tops without studs' },
  { id: 'slope', name: 'Slopes', note: '18° to 45° roofs and sides' },
  { id: 'steep', name: 'Steep slopes', note: '65° and 75°' },
  { id: 'invslope', name: 'Upside-down slopes', note: 'Undersides and bellies' },
  { id: 'cheese', name: 'Mini slopes', note: 'One stud deep, fine detail' },
  { id: 'curve', name: 'Curved slopes', note: 'Soft, round surfaces' },
  { id: 'round', name: 'Round parts', note: 'Posts, dots and tips' },
];

const all = (n: number, v = true) => Array<boolean>(n).fill(v);
/** Lowest edge of a slope, in plates (1.6 mm). */
const LIP = 0.5;

type Extra = Partial<Pick<PartDef, 'studs' | 'sockets' | 'bl' | 'ld' | 'common' | 'origin' | 'ldTurn'>>;

function part(id: string, name: string, group: GroupId, w: number, d: number, h: number, shape: Shape, x: Extra = {}): PartDef {
  return {
    id, name, group, w, d, h, shape,
    studs: x.studs ?? all(w * d), sockets: x.sockets ?? all(w * d),
    bl: x.bl ?? id, ld: x.ld ?? id, common: x.common ?? false,
    origin: x.origin ?? [w / 2, h, d / 2], ldTurn: x.ldTurn ?? 0,
  };
}
const BOX: Shape = { kind: 'box' };
const box = (group: GroupId, h: number, rows: [string, number, number, boolean?, Extra?][], label: string) =>
  rows.map(([id, w, d, common, x]) =>
    part(id, `${label} ${d}×${w}${group === 'tall' ? `×${h / 3}` : ''}`, group, w, d, h, BOX, { common, ...x }));

/** Slope with `flat` stud rows at the back, then a straight fall to the lip. */
function slope(id: string, w: number, d: number, h: number, flat: number, group: GroupId, label: string, x: Extra = {}) {
  const outline: [number, number][] = [[0, 0], [d, 0], [d, LIP], [flat, h], [0, h]];
  const studs = Array.from({ length: w * d }, (_, i) => Math.floor(i / w) < flat);
  return part(id, label, group, w, d, h, { kind: 'profile', outline }, { studs, origin: [w / 2, flat ? h : 0, 0.5], ...x });
}
function inverted(id: string, w: number, d: number, h: number, label: string, x: Extra = {}) {
  const outline: [number, number][] = [[0, 0], [1, 0], [d, h - LIP], [d, h], [0, h]];
  const sockets = Array.from({ length: w * d }, (_, i) => Math.floor(i / w) < 1);
  return part(id, label, 'invslope', w, d, h, { kind: 'profile', outline }, { sockets, origin: [w / 2, h, 0.5], ...x });
}
function ridge(id: string, w: number, d: number, h: number, group: GroupId, label: string, x: Extra = {}) {
  const outline: [number, number][] = [[0, 0], [d, 0], [d, LIP], [d / 2, h], [0, LIP]];
  return part(id, label, group, w, d, h, { kind: 'profile', outline }, { studs: all(w * d, false), ...x });
}
/**
 * Curved top: a circular (or stretched) arc that starts level at the high edge
 * and reaches the lip at `sweep` degrees, as on the real moulds.
 */
function curve(id: string, w: number, d: number, h: number, label: string, sweep: number, both = false, x: Extra = {}) {
  const n = 8, run = both ? d / 2 : d, max = (sweep * Math.PI) / 180;
  const arc = Array.from({ length: n + 1 }, (_, i): [number, number] => {
    const a = (i / n) * max;
    return [(both ? run : 0) + (run * Math.sin(a)) / Math.sin(max), h - ((h - LIP) * (1 - Math.cos(a))) / (1 - Math.cos(max))];
  });
  const outline: [number, number][] = both
    ? [[0, 0], [d, 0], ...arc.slice().reverse(), ...arc.slice(1).map(([z, y]) => [d - z, y] as [number, number])]
    : [[0, 0], [d, 0], ...arc.slice().reverse()];
  // The two-plate curves are drawn from their base in LDraw, the brick-high ones from their top.
  return part(id, label, 'curve', w, d, h, { kind: 'profile', outline },
    { studs: all(w * d, false), origin: [w / 2, h === 2 ? 0 : h, d / 2], ...x });
}
function disc(id: string, s: number, h: number, name: string, studs: boolean, x: Extra = {}) {
  const outline: [number, number][] = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    outline.push([s / 2 + (s / 2) * Math.cos(a), s / 2 - (s / 2) * Math.sin(a)]);
  }
  return part(id, name, 'round', s, s, h, { kind: 'prism', outline }, { studs: all(s * s, studs), ...x });
}
/** Square plate with the corner at +x, +z cut away. */
function cut(id: string, name: string, s: number, h: number, group: GroupId, outline: [number, number][], open: (x: number, z: number) => boolean, x: Extra = {}) {
  const mask = Array.from({ length: s * s }, (_, i) => open(i % s, Math.floor(i / s)));
  return part(id, name, group, s, s, h, { kind: 'prism', outline }, { studs: mask, sockets: mask, ...x });
}

export const PARTS: PartDef[] = [
  ...box('brick', 3, [
    ['3005', 1, 1, true], ['3004', 2, 1, true], ['3622', 3, 1, true], ['3010', 4, 1, true],
    ['3009', 6, 1, true], ['3008', 8, 1, true], ['6111', 10, 1], ['3003', 2, 2, true],
    ['3002', 3, 2, true], ['3001', 4, 2, true], ['2456', 6, 2, true], ['3007', 8, 2],
  ], 'Brick'),
  cut('2357', 'Brick 2×2 corner', 2, 3, 'brick', [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], (x, z) => !(x && z), { common: true, origin: [0.5, 3, 0.5], ldTurn: 3 }),
  ...box('tall', 6, [['3245', 2, 1, false, { ld: '3245c', bl: '3245c' }]], 'Brick'),
  ...box('tall', 9, [['14716', 1, 1], ['22886', 2, 1]], 'Brick'),
  ...box('plate', 1, [
    ['3024', 1, 1, true], ['3023', 2, 1, true], ['3623', 3, 1, true], ['3710', 4, 1, true],
    ['78329', 5, 1], ['3666', 6, 1, true], ['3460', 8, 1, true], ['4477', 10, 1], ['60479', 12, 1],
    ['3022', 2, 2, true], ['3021', 3, 2, true], ['3020', 4, 2, true], ['3795', 6, 2, true],
    ['3034', 8, 2, true], ['3832', 10, 2], ['2445', 12, 2], ['11212', 3, 3], ['3031', 4, 4, true],
  ], 'Plate'),
  ...box('bigplate', 1, [
    ['3032', 6, 4, true], ['3035', 8, 4, true], ['3030', 10, 4], ['3029', 12, 4],
    ['3958', 6, 6, true], ['3036', 8, 6], ['3033', 10, 6], ['3028', 12, 6], ['41539', 8, 8],
  ], 'Plate'),
  cut('2420', 'Plate 2×2 corner', 2, 1, 'cornerplate', [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], (x, z) => !(x && z), { common: true, origin: [0.5, 1, 0.5], ldTurn: 3 }),
  cut('26601', 'Plate 2×2 cut corner', 2, 1, 'cornerplate', [[0, 0], [2, 0], [2, 1], [1, 2], [0, 2]], (x, z) => !(x && z)),
  cut('2450', 'Plate 3×3 cut corner', 3, 1, 'cornerplate', [[0, 0], [3, 0], [3, 1], [1, 3], [0, 3]], (x, z) => x + z < 3),
  cut('30503', 'Plate 4×4 cut corner', 4, 1, 'cornerplate', [[0, 0], [4, 0], [4, 1], [1, 4], [0, 4]], (x, z) => x + z < 4),
  ...box('tile', 1, ([
    ['3070', 1, 1, true, { ld: '3070b' }], ['3069', 2, 1, true, { ld: '3069b' }], ['63864', 3, 1, true],
    ['2431', 4, 1, true], ['6636', 6, 1, true], ['4162', 8, 1], ['3068', 2, 2, true, { ld: '3068b' }],
    ['26603', 3, 2], ['87079', 4, 2, true], ['69729', 6, 2],
  ] as [string, number, number, boolean?, Extra?][]).map(([i, w, d, c, x]) => [i, w, d, c, { ...x, studs: all(w * d, false) }]), 'Tile'),
  slope('3040', 1, 2, 3, 1, 'slope', 'Slope 45° 2×1', { ld: '3040b', common: true }),
  slope('3039', 2, 2, 3, 1, 'slope', 'Slope 45° 2×2', { common: true }),
  slope('3038', 3, 2, 3, 1, 'slope', 'Slope 45° 2×3'),
  slope('3037', 4, 2, 3, 1, 'slope', 'Slope 45° 2×4', { common: true }),
  slope('4286', 1, 3, 3, 1, 'slope', 'Slope 33° 3×1', { common: true }),
  slope('3298', 2, 3, 3, 1, 'slope', 'Slope 33° 3×2', { common: true }),
  slope('4161', 3, 3, 3, 1, 'slope', 'Slope 33° 3×3'),
  slope('3297', 4, 3, 3, 1, 'slope', 'Slope 33° 3×4'),
  slope('60477', 1, 4, 3, 1, 'slope', 'Slope 18° 4×1'),
  slope('30363', 2, 4, 3, 1, 'slope', 'Slope 18° 4×2'),
  ridge('3044', 1, 2, 3, 'slope', 'Slope 45° 2×1 double', { ld: '3044b', bl: '3044c' }),
  ridge('3043', 2, 2, 3, 'slope', 'Slope 45° 2×2 double'),
  ridge('3041', 4, 2, 3, 'slope', 'Slope 45° 2×4 double'),
  part('3045', 'Slope 45° 2×2 outside corner', 'slope', 2, 2, 3, { kind: 'cornerOut' }, { studs: [true, false, false, false], origin: [0.5, 3, 0.5] }),
  part('3046', 'Slope 45° 2×2 inside corner', 'slope', 2, 2, 3, { kind: 'cornerIn' }, { studs: [true, true, true, false], origin: [0.5, 3, 0.5] }),
  slope('60481', 1, 2, 6, 1, 'steep', 'Slope 65° 2×1×2'),
  slope('3678', 2, 2, 6, 1, 'steep', 'Slope 65° 2×2×2', { ld: '3678b', bl: '3678b' }),
  slope('4460', 1, 2, 9, 1, 'steep', 'Slope 75° 2×1×3', { ld: '4460b', bl: '4460b' }),
  slope('3684', 2, 2, 9, 1, 'steep', 'Slope 75° 2×2×3', { bl: '3684c' }),
  inverted('3665', 1, 2, 3, 'Upside-down slope 45° 2×1', { common: true }),
  inverted('3660', 2, 2, 3, 'Upside-down slope 45° 2×2', { common: true }),
  inverted('4287', 1, 3, 3, 'Upside-down slope 33° 3×1'),
  inverted('3747', 2, 3, 3, 'Upside-down slope 33° 3×2', { bl: '3747b' }),
  inverted('2449', 1, 2, 9, 'Upside-down slope 75° 2×1×3'),
  slope('54200', 1, 1, 2, 0, 'cheese', 'Mini slope 1×1', { common: true }),
  slope('85984', 2, 1, 2, 0, 'cheese', 'Mini slope 1×2', { common: true }),
  ridge('35464', 1, 1, 2, 'cheese', 'Mini slope 1×1 double', { origin: [0.5, 0, 0.5] }),
  curve('11477', 1, 2, 2, 'Curved slope 2×1', 45, false, { common: true }),
  curve('15068', 2, 2, 2, 'Curved slope 2×2', 45, false, { common: true }),
  curve('88930', 4, 2, 2, 'Curved slope 2×4', 45),
  curve('50950', 1, 3, 3, 'Curved slope 3×1', 45, false, { common: true }),
  curve('24309', 2, 3, 3, 'Curved slope 3×2', 45),
  curve('61678', 1, 4, 3, 'Curved slope 4×1', 30, false, { common: true }),
  curve('93606', 2, 4, 3, 'Curved slope 4×2', 30),
  curve('37352', 2, 1, 3, 'Curved slope 1×2×1', 90),
  curve('93273', 1, 4, 2, 'Curved slope 4×1 double', 45, true),
  curve('49307', 1, 1, 2, 'Curved top 1×1', 90, true, {}),
  disc('3062', 1, 3, 'Round brick 1×1', true, { ld: '3062b', common: true }),
  disc('3941', 2, 3, 'Round brick 2×2', true),
  disc('4073', 1, 1, 'Round plate 1×1', true, { ld: '6141', common: true }),
  disc('4032', 2, 1, 'Round plate 2×2', true, { ld: '4032a' }),
  disc('98138', 1, 1, 'Round tile 1×1', false, { common: true }),
  disc('14769', 2, 1, 'Round tile 2×2', false),
  part('25269', 'Quarter tile 1×1', 'round', 1, 1, 1, {
    kind: 'prism',
    outline: [[0, 0], ...Array.from({ length: 9 }, (_, i) => {
      const a = (i / 8) * (Math.PI / 2);
      return [Math.cos(a), Math.sin(a)] as [number, number];
    })],
  }, { studs: [false] }),
];

export const partIndex = new Map(PARTS.map((p, i) => [p.id, i]));

/** Is a local point (studs, plates, studs) inside the solid part? */
export function insidePart(p: PartDef, x: number, y: number, z: number): boolean {
  if (x < 0 || z < 0 || y < 0 || x > p.w || z > p.d || y > p.h) return false;
  const s = p.shape;
  switch (s.kind) {
    case 'box': return true;
    case 'profile': return inPoly(s.outline, z, y);
    case 'prism': return inPoly(s.outline, x, z);
    case 'cornerOut': return y <= cornerFall(p.h, Math.max(x, z));
    case 'cornerIn': return y <= cornerFall(p.h, Math.min(x, z));
  }
}
const cornerFall = (h: number, t: number) => (t <= 1 ? h : h - (h - LIP) * (t - 1));

function inPoly(poly: [number, number][], u: number, v: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ui, vi] = poly[i], [uj, vj] = poly[j];
    if (vi > v !== vj > v && u < ((uj - ui) * (v - vi)) / (vj - vi) + ui) inside = !inside;
  }
  return inside;
}

/** Samples per cell: 4 across, 4 deep, 2 up = 32 bits. */
export const SX = 4, SY = 2, SZ = 4;

/** A part turned to one of four directions, ready for the grid. */
export interface Turned {
  part: number; rot: number;
  w: number; d: number; h: number;
  /** Cells this part takes up: offsets, sample bits, stud and socket flags. */
  n: number;
  dx: Int8Array; dy: Int8Array; dz: Int8Array;
  bits: Uint32Array;
  /** Bottom-layer sockets and top-layer studs as [dx, dz] pairs. */
  sockets: [number, number][];
  studs: [number, number][];
  /** True when every cell it takes up is completely full. */
  solid: boolean;
}

/** Turn a local point by r quarter turns about y; footprint becomes d by w when r is odd. */
export function turn(w: number, d: number, r: number, x: number, z: number): [number, number] {
  switch (r & 3) {
    case 1: return [z, w - x];
    case 2: return [w - x, d - z];
    case 3: return [d - z, x];
    default: return [x, z];
  }
}
/** Inverse of `turn`. */
export function unturn(w: number, d: number, r: number, X: number, Z: number): [number, number] {
  switch (r & 3) {
    case 1: return [w - Z, X];
    case 2: return [w - X, d - Z];
    case 3: return [Z, d - X];
    default: return [X, Z];
  }
}

/** Finer look at a cell with no samples, so thin slivers still count as taken. */
function grazes(p: PartDef, rot: number, x: number, y: number, z: number): boolean {
  for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) for (let c = 0; c < 8; c++) {
    const [lx, lz] = unturn(p.w, p.d, rot, x + (a + 0.5) / 8, z + (b + 0.5) / 8);
    if (insidePart(p, lx, y + (c + 0.5) / 8, lz)) return true;
  }
  return false;
}

function makeTurned(pi: number, rot: number): Turned {
  const p = PARTS[pi];
  const W = rot & 1 ? p.d : p.w, D = rot & 1 ? p.w : p.d;
  const dx: number[] = [], dy: number[] = [], dz: number[] = [], bits: number[] = [];
  let solid = true;
  for (let y = 0; y < p.h; y++) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    let b = 0;
    for (let sy = 0; sy < SY; sy++) for (let sz = 0; sz < SZ; sz++) for (let sx = 0; sx < SX; sx++) {
      const [lx, lz] = unturn(p.w, p.d, rot, x + (sx + 0.5) / SX, z + (sz + 0.5) / SZ);
      if (insidePart(p, lx, y + (sy + 0.5) / SY, lz)) b |= 1 << (sx + sz * SX + sy * SX * SZ);
    }
    b >>>= 0;
    if (!b && !grazes(p, rot, x, y, z)) continue;
    if (b !== 0xffffffff) solid = false;
    dx.push(x); dy.push(y); dz.push(z); bits.push(b);
  }
  const pick = (flags: boolean[]) => {
    const out: [number, number][] = [];
    for (let z = 0; z < p.d; z++) for (let x = 0; x < p.w; x++) if (flags[x + z * p.w]) {
      const [X, Z] = turn(p.w, p.d, rot, x + 0.5, z + 0.5);
      out.push([Math.floor(X), Math.floor(Z)]);
    }
    return out;
  };
  return {
    part: pi, rot, w: W, d: D, h: p.h, n: dx.length, solid,
    dx: Int8Array.from(dx), dy: Int8Array.from(dy), dz: Int8Array.from(dz), bits: Uint32Array.from(bits),
    sockets: pick(p.sockets), studs: pick(p.studs),
  };
}

const sameMask = (a: Turned, b: Turned) =>
  a.w === b.w && a.d === b.d && a.n === b.n &&
  a.bits.every((v, i) => v === b.bits[i] && a.dx[i] === b.dx[i] && a.dy[i] === b.dy[i] && a.dz[i] === b.dz[i]) &&
  JSON.stringify(a.sockets.slice().sort()) === JSON.stringify(b.sockets.slice().sort()) &&
  JSON.stringify(a.studs.slice().sort()) === JSON.stringify(b.studs.slice().sort());

/** Every part in every direction that makes a difference. */
export const TURNED: Turned[][] = PARTS.map((_, i) => {
  const out: Turned[] = [];
  for (let r = 0; r < 4; r++) {
    const t = makeTurned(i, r);
    if (!out.some((o) => sameMask(o, t))) out.push(t);
  }
  return out;
});
export const turned = (part: number, rot: number) => TURNED[part].find((t) => t.rot === rot)!;

export type PresetId = 'all' | 'common' | 'basic';
export const PRESETS: { id: PresetId; name: string; test: (p: PartDef) => boolean }[] = [
  { id: 'all', name: 'Everything', test: () => true },
  { id: 'common', name: 'Common parts', test: (p) => p.common },
  { id: 'basic', name: 'Bricks and plates', test: (p) => ['brick', 'plate', 'bigplate'].includes(p.group) },
];
