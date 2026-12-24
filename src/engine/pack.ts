import { PARTS, TURNED, turned, type Turned } from '../catalog/parts.ts';
import { COLORS } from '../catalog/colors.ts';
import { isMade } from '../catalog/availability.ts';
import { colorDiff, makeMatcher } from './colorMatch.ts';
import { popcount, type CellGrid, type PackResult, type PackSettings, type PlacedPart } from './types.ts';
import { analyse } from './stability.ts';

/** Largest colour difference a single part may cover without looking wrong. */
const TOLERANCE = 5;
const NONE = -1;

type Breath = (fraction: number, label: string) => Promise<void> | void;

const isPlain = (t: Turned) => t.solid && PARTS[t.part].studs.every((s, i) => s || !PARTS[t.part].sockets[i]);
const isTile = (t: Turned) => t.solid && !PARTS[t.part].studs.some(Boolean);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Packer {
  W: number; D: number; H: number; L: number; n: number;
  /** Cell must be filled. */
  solid: Uint8Array;
  /** Cell deliberately left empty inside the model. */
  hollow: Uint8Array;
  /** Wanted colour, NONE = hidden, any colour will do. */
  want: Int16Array;
  owner: Int32Array;
  /** Part has a stud on top of / a socket under this cell. */
  stud: Uint8Array; sock: Uint8Array;
  parts: (PlacedPart | null)[] = [];
  parent: Int32Array = new Int32Array(1024);
  plain: Turned[] = []; tiles: Turned[] = []; shaped: Turned[] = [];
  /** Vertical step: 1 with plates, 3 when only full bricks are on. */
  unit = 1;
  hollowed = false;
  dropped = 0;
  rand: () => number;
  run: Uint8Array; beside: Uint8Array;

  g: CellGrid; s: PackSettings;

  constructor(g: CellGrid, s: PackSettings) {
    this.g = g; this.s = s;
    const { W, D, H } = g;
    this.W = W; this.D = D; this.H = H; this.L = W * D; this.n = W * D * H;
    this.solid = new Uint8Array(this.n); this.hollow = new Uint8Array(this.n);
    this.want = new Int16Array(this.n).fill(NONE); this.owner = new Int32Array(this.n).fill(NONE);
    this.stud = new Uint8Array(this.n); this.sock = new Uint8Array(this.n); this.run = new Uint8Array(this.n); this.beside = new Uint8Array(this.n);
    this.rand = rng(s.seed);
    for (const p of s.parts) for (const t of TURNED[p]) {
      if (isPlain(t)) this.plain.push(t); else if (isTile(t)) this.tiles.push(t); else this.shaped.push(t);
    }
    // Work in whole bricks when plates cannot fill the small spots.
    const least = (h: number) => Math.min(Infinity, ...this.plain.filter((t) => t.h === h).map((t) => t.n / h));
    if (least(3) < least(1)) {
      this.unit = 3;
      this.plain = this.plain.filter((t) => t.h % 3 === 0);
      this.tiles = [];
      this.shaped = this.shaped.filter((t) => t.h % 3 === 0);
      this.H = Math.ceil(H / 3) * 3;
      if (this.H !== H) this.growTo(this.H);
    }
  }

  /** Pad the grid upward so its height is a whole number of bricks. */
  growTo(H: number) {
    const n = this.L * H, grow = <T extends Uint8Array | Uint32Array | Int16Array | Int32Array>(a: T, k = 1, v = 0): T => {
      const b = new (a.constructor as new (n: number) => T)(n * k); if (v) b.fill(v as never); b.set(a as never); return b;
    };
    this.g = { ...this.g, H, bits: grow(this.g.bits), rgb: grow(this.g.rgb, 3), has: grow(this.g.has) };
    this.solid = grow(this.solid); this.hollow = grow(this.hollow); this.stud = grow(this.stud); this.sock = grow(this.sock); this.run = grow(this.run); this.beside = grow(this.beside);
    this.want = grow(this.want, 1, NONE); this.owner = grow(this.owner, 1, NONE); this.n = n;
  }

  // ---------------------------------------------------------------- set-up

  prepare() {
    const { L, W, D, unit } = this;
    for (let y = 0, g = this.g; y < this.H; y += unit) for (let i = 0; i < L; i++) {
      let c = 0;
      for (let k = 0; k < unit; k++) c += popcount(g.bits[i + (y + k) * L]);
      if (c >= 16 * unit) for (let k = 0; k < unit; k++) this.solid[i + (y + k) * L] = 1;
    }
    this.settle();
    const { g, n, H } = this;
    // Wanted colours.
    const match = makeMatcher(this.s.colors);
    const queue: number[] = [];
    for (let c = 0; c < n; c++) if (g.has[c]) { this.want[c] = match(g.rgb[c * 3], g.rgb[c * 3 + 1], g.rgb[c * 3 + 2]); }
    const visible = new Uint8Array(n);
    for (let c = 0; c < n; c++) if (this.solid[c] && this.exposed(c)) { visible[c] = 1; if (this.want[c] !== NONE) queue.push(c); }
    if (!queue.length) for (let c = 0; c < n; c++) if (visible[c]) { this.want[c] = match(150, 150, 150); queue.push(c); }
    // Spread colour to visible cells the surface samples missed.
    const seen = new Uint8Array(n), near = new Int16Array(n).fill(NONE);
    for (const c of queue) { seen[c] = 1; near[c] = this.want[c]; }
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      this.around(c, (d) => { if (!seen[d] && this.solid[d]) { seen[d] = 1; near[d] = near[c]; queue.push(d); } });
    }
    const fallback = match(150, 150, 150);
    for (let c = 0; c < n; c++) {
      if (visible[c]) { if (this.want[c] === NONE) this.want[c] = near[c] === NONE ? fallback : near[c]; }
      else if (this.solid[c]) this.want[c] = NONE;
    }
    if (this.s.smoothing > 0) for (let i = 0; i < 2; i++) this.smooth(visible);
    if (this.s.maxColors > 0) this.limitColors(visible);
    if (unit === 3) for (let y = 0; y < H; y += 3) for (let i = 0; i < L; i++) {
      const a = [0, 1, 2].map((k) => this.want[i + (y + k) * L]).filter((v) => v !== NONE);
      if (!this.solid[i + y * L] || !a.length) continue;
      const v = a.sort((p, q) => a.filter((t) => t === q).length - a.filter((t) => t === p).length)[0];
      for (let k = 0; k < 3; k++) this.want[i + (y + k) * L] = v;
    }
    this.carveInside(W, D, H);
  }

  /** Thin tips can leave the lowest layers empty: stand the model on its first real layer. */
  settle() {
    const { L, unit } = this, first = this.solid.indexOf(1);
    const up = first < 0 ? 0 : Math.floor(((first / L) | 0) / unit) * unit;
    if (!up) return;
    const H = this.H - up, cut = <T extends Uint8Array | Uint32Array>(a: T, k = 1) => a.slice(up * L * k) as T;
    this.g = { ...this.g, H, bits: cut(this.g.bits), rgb: cut(this.g.rgb, 3), has: cut(this.g.has) };
    this.solid = cut(this.solid); this.H = H; this.n = L * H;
    for (const k of ['hollow', 'stud', 'sock', 'run', 'beside'] as const) this[k] = new Uint8Array(this.n);
    this.want = new Int16Array(this.n).fill(NONE); this.owner = new Int32Array(this.n).fill(NONE);
  }

  around(c: number, f: (d: number) => void) {
    const { W, D, H, L } = this, x = c % W, y = (c / L) | 0, z = ((c % L) / W) | 0;
    if (x > 0) f(c - 1); if (x < W - 1) f(c + 1);
    if (z > 0) f(c - W); if (z < D - 1) f(c + W);
    if (y > 0) f(c - L); if (y < H - 1) f(c + L);
  }
  exposed(c: number): boolean {
    const { W, D, H, L } = this, x = c % W, y = (c / L) | 0, z = ((c % L) / W) | 0;
    if (x === 0 || x === W - 1 || z === 0 || z === D - 1 || y === H - 1) return true;
    let open = false;
    this.around(c, (d) => { if (!this.solid[d] || (this.shaped.length && popcount(this.g.bits[d]) < 28)) open = true; });
    return open;
  }

  smooth(visible: Uint8Array) {
    const { W, D, H, L, want } = this, k = this.s.smoothing, next = want.slice(), count = new Uint8Array(COLORS.length);
    const limit = 8 + 27 * k, keep = k > 0.6 ? 2 : 1;
    for (let c = 0; c < this.n; c++) if (visible[c]) {
      const x = c % W, y = (c / L) | 0, z = ((c % L) / W) | 0;
      count.fill(0);
      for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) for (let a = -1; a <= 1; a++) {
        const X = x + a, Y = y + b, Z = z + d;
        if ((!a && !b && !d) || X < 0 || Y < 0 || Z < 0 || X >= W || Y >= H || Z >= D) continue;
        const e = X + Z * W + Y * L;
        if (visible[e] && want[e] !== NONE) count[want[e]]++;
      }
      let best = want[c];
      for (let i = 0; i < count.length; i++) if (count[i] > count[best]) best = i;
      if (count[want[c]] <= keep && count[best] >= 4 && colorDiff(want[c], best) <= limit) next[c] = best;
    }
    this.want = next;
  }

  limitColors(visible: Uint8Array) {
    const use = new Map<number, number>();
    for (let c = 0; c < this.n; c++) if (visible[c]) use.set(this.want[c], (use.get(this.want[c]) ?? 0) + 1);
    const map = new Map<number, number>([...use.keys()].map((k) => [k, k]));
    while (use.size > this.s.maxColors) {
      let from = -1, to = -1, cost = Infinity;
      for (const [a, m] of use) for (const b of use.keys()) if (a !== b) {
        const v = m * colorDiff(a, b); if (v < cost) { cost = v; from = a; to = b; }
      }
      use.set(to, use.get(to)! + use.get(from)!); use.delete(from);
      for (const [k, v] of map) if (v === from) map.set(k, to);
    }
    const left = [...use.keys()];
    for (let c = 0; c < this.n; c++) if (this.want[c] !== NONE) {
      let v = map.get(this.want[c]);
      if (v === undefined) { v = left.reduce((p, q) => (colorDiff(this.want[c], q) < colorDiff(this.want[c], p) ? q : p), left[0]); map.set(this.want[c], v); }
      this.want[c] = v;
    }
  }

  /** Leave the middle empty: walls two studs thick, floors six plates, with pillars. */
  carveInside(W: number, D: number, H: number) {
    if (this.s.hollow === 'off') return;
    const { L, n, solid, unit } = this, far = new Uint8Array(n).fill(255);
    const side = 3, up = 1, wall = 6;
    // Two sweeps give the distance to the outside; the ground does not count as outside.
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
      const c = pass ? n - 1 - i : i;
      if (!solid[c]) { far[c] = 0; continue; }
      const x = c % W, y = (c / L) | 0, z = ((c % L) / W) | 0;
      let m = far[c];
      m = Math.min(m, (x ? far[c - 1] : 0) + side, (x < W - 1 ? far[c + 1] : 0) + side, (z ? far[c - W] : 0) + side, (z < D - 1 ? far[c + W] : 0) + side,
        (y < H - 1 ? far[c + L] : 0) + up, y ? far[c - L] + up : 255);
      far[c] = m;
    }
    const cut: number[] = [];
    for (let c = 0; c < n; c++) {
      if (!solid[c] || far[c] <= wall) continue;
      const x = c % W, y = (c / L) | 0, z = ((c % L) / W) | 0;
      if (x % 6 < 2 && z % 6 < 2) continue; // pillar
      if (y < 3) continue; // keep a floor
      if (unit === 3 && [0, 1, 2].some((k) => far[(c % L) + (y - (y % 3) + k) * L] <= wall)) continue;
      cut.push(c);
    }
    if (this.s.hollow === 'auto' && cut.length < 600) return;
    for (const c of cut) { solid[c] = 0; this.hollow[c] = 1; }
    this.hollowed = cut.length > 0;
  }

  // ---------------------------------------------------------------- placing

  find(a: number): number { const p = this.parent; while (p[a] !== a) { p[a] = p[p[a]]; a = p[a]; } return a; }
  join(a: number, b: number) { a = this.find(a); b = this.find(b); if (a !== b) this.parent[a] = b; }

  place(t: Turned, x: number, y: number, z: number, color: number): number {
    const id = this.parts.length, base = x + z * this.W + y * this.L;
    this.parts.push({ part: t.part, rot: t.rot, x, y, z, color });
    if (id >= this.parent.length) { const p = new Int32Array(this.parent.length * 2); p.set(this.parent); this.parent = p; }
    this.parent[id] = id;
    this.stamp(t, base, id);
    for (const [a, b] of t.sockets) { const c = base + a + b * this.W; if (y > 0 && this.stud[c - this.L]) this.join(id, this.owner[c - this.L]); }
    for (const [a, b] of t.studs) { const c = base + a + b * this.W + t.h * this.L; if (y + t.h < this.H && this.sock[c]) this.join(id, this.owner[c]); }
    return id;
  }
  stamp(t: Turned, base: number, id: number) {
    const on = id === NONE ? 0 : 1, { W, L } = this;
    for (let i = 0; i < t.n; i++) this.owner[base + t.dx[i] + t.dz[i] * W + t.dy[i] * L] = id;
    for (const [a, b] of t.sockets) this.sock[base + a + b * W] = on;
    for (const [a, b] of t.studs) this.stud[base + a + b * W + (t.h - 1) * L] = on;
  }
  remove(id: number): PlacedPart {
    const p = this.parts[id]!;
    this.stamp(turned(p.part, p.rot), p.x + p.z * this.W + p.y * this.L, NONE);
    this.parts[id] = null;
    return p;
  }

  /** Best colour for a part over these cells, or -2 when the colours clash. */
  private hues = new Int16Array(12); private hueN = new Uint16Array(12);
  pickColor(t: Turned, base: number, tol: number): number {
    const { W, L, want } = this; let k = 0;
    for (let i = 0; i < t.n; i++) {
      const v = want[base + t.dx[i] + t.dz[i] * W + t.dy[i] * L];
      if (v === NONE) continue;
      let j = 0; while (j < k && this.hues[j] !== v) j++;
      if (j === k) {
        if (k && colorDiff(this.hues[0], v) > tol) return -2;
        if (k === 12) return -2;
        this.hues[k] = v; this.hueN[k++] = 0;
      }
      this.hueN[j]++;
    }
    if (!k) return NONE;
    let best = -2, cost = Infinity;
    for (let a = 0; a < k; a++) {
      if (!isMade(t.part, this.hues[a])) continue;
      let c = 0, worst = 0;
      for (let b = 0; b < k; b++) { const d = colorDiff(this.hues[a], this.hues[b]); c += d * this.hueN[b]; if (d > worst) worst = d; }
      if (worst <= tol && c < cost) { cost = c; best = this.hues[a]; }
    }
    return best;
  }

  /** Slopes, curves, rounds: placed wherever they follow the surface better than steps do. */
  async placeShapes(breath: Breath) {
    const { g, W, D, H, L, n, solid, owner, hollow } = this;
    if (!this.shaped.length) return;
    const baseErr = new Uint8Array(n), edge: number[] = [];
    for (let c = 0; c < n; c++) {
      const p = popcount(g.bits[c]);
      baseErr[c] = solid[c] ? 32 - p : hollow[c] ? 0 : p;
      if (baseErr[c] > 2 && !hollow[c]) edge.push(c);
    }
    const cand: { s: number; t: Turned; x: number; y: number; z: number }[] = [];
    let done = 0;
    for (const t of this.shaped) {
      // Anchor on the least-full cell: it has to land on a partly filled one.
      let key = 0; for (let i = 1; i < t.n; i++) if (popcount(t.bits[i]) < popcount(t.bits[key])) key = i;
      for (let i = 1; i < t.n; i++) if (popcount(t.bits[key]) < 4 && popcount(t.bits[i]) >= 4 && Math.abs(popcount(t.bits[i]) - 16) < Math.abs(popcount(t.bits[key]) - 16)) key = i;
      const area = t.w * t.d, need = 5 + area * 2.5;
      for (const c of edge) {
        const x = (c % W) - t.dx[key], y = ((c / L) | 0) - t.dy[key], z = (((c % L) / W) | 0) - t.dz[key];
        if (x < 0 || y < 0 || z < 0 || x + t.w > W || z + t.d > D || y + t.h > H || (this.unit === 3 && y % 3)) continue;
        const base = x + z * W + y * L;
        let gain = 0, ok = true;
        for (let i = 0; i < t.n; i++) {
          const e = base + t.dx[i] + t.dz[i] * W + t.dy[i] * L;
          if (hollow[e]) { ok = false; break; }
          gain += baseErr[e] - popcount((g.bits[e] ^ t.bits[i]) >>> 0);
          if (gain < -40) { ok = false; break; }
        }
        if (!ok || gain < need || !this.shapeFits(t, x, y, z, base)) continue;
        if (this.pickColor(t, base, TOLERANCE) === -2) continue;
        cand.push({ s: gain + area * 0.5, t, x, y, z });
      }
      if (++done % 12 === 0) await breath(done / this.shaped.length, 'Fitting slopes and curves');
    }
    cand.sort((a, b) => b.s - a.s);
    for (const { t, x, y, z } of cand) {
      const base = x + z * W + y * L;
      let free = true;
      for (let i = 0; i < t.n && free; i++) if (owner[base + t.dx[i] + t.dz[i] * W + t.dy[i] * L] !== NONE) free = false;
      if (free && this.shapeFits(t, x, y, z, base)) this.place(t, x, y, z, this.pickColor(t, base, TOLERANCE));
    }
  }

  /** Would this shaped part be held, and not trap its neighbours? */
  shapeFits(t: Turned, _x: number, y: number, _z: number, base: number): boolean {
    const { W, L, H, solid, owner } = this;
    const taken = (c: number) => solid[c] === 1 || owner[c] !== NONE;
    let held = 0;
    const top = columnTops(t);
    for (const col of top) {
      const under = base + col.dx + col.dz * W + (col.lo - 1) * L, over = base + col.dx + col.dz * W + (col.hi + 1) * L;
      const hasUnder = y + col.lo > 0, hasOver = y + col.hi + 1 < H;
      if (col.sock) {
        // The table does not hold anything: a part on the ground needs something on its studs.
        if (!hasUnder) { /* free */ }
        else if (owner[under] !== NONE) { if (!this.stud[under]) return false; held++; }
        else if (solid[under]) held++;
      } else if (hasUnder && taken(under)) return false;
      if (hasOver) {
        if (col.stud) { if (owner[over] !== NONE) { if (!this.sock[over]) return false; held++; } }
        else if (taken(over)) return false;
        if (col.stud && owner[over] === NONE && solid[over]) held++;
      }
    }
    return held > 0;
  }

  /** Smooth, stud-free finish on flat tops. */
  placeTiles() {
    if (!this.tiles.length) return;
    const { W, D, H, L, solid, owner, stud } = this;
    const order = this.tiles.slice().sort((a, b) => b.w * b.d - a.w * a.d);
    const ok = (c: number, y: number) => {
      if (!solid[c] || owner[c] !== NONE || y === 0) return false;
      if (y + 1 < H && (solid[c + L] || owner[c + L] !== NONE)) return false;
      const b = c - L;
      if (owner[b] !== NONE ? !stud[b] : !solid[b]) return false;
      return y < 2 || solid[b - L] === 1 || owner[b - L] !== NONE;
    };
    for (let y = 1; y < H; y++) for (const t of order) for (let z = 0; z + t.d <= D; z++) for (let x = 0; x + t.w <= W; x++) {
      const base = x + z * W + y * L;
      let good = true;
      for (let i = 0; i < t.n && good; i++) good = ok(base + t.dx[i] + t.dz[i] * W, y);
      if (!good) continue;
      const col = this.pickColor(t, base, TOLERANCE);
      if (col !== -2) this.place(t, x, y, z, col);
    }
  }

  /**
   * Fill every free solid cell, bottom to top. Big parts first, but parts that tie
   * separate pieces together or carry an overhang jump the queue.
   */
  async fill(yLo: number, yHi: number, box: [number, number, number, number], tol: number, noise: number, thin: number, breath?: Breath) {
    const { W, L, H, solid, owner, stud, sock, run } = this, [x0, z0, x1, z1] = box;
    let cap = 4096, cT = new Uint16Array(cap), cB = new Uint32Array(cap), cC = new Int16Array(cap), cS = new Uint16Array(cap);
    const order = this.plain.map((t, i) => ({ t, i })).sort((a, b) => b.t.n - a.t.n);
    const seenC: number[] = [], seenP: number[] = [];
    const rowEnd = (y: number) => {
      for (let z = z0; z <= z1; z++) for (let x = x1, r = 0; x >= x0; x--) {
        const c = x + z * W + y * L; r = solid[c] && owner[c] === NONE ? r + 1 : 0; run[c] = r;
      }
    };
    // Ledges start in mid-air. A tall brick right beside one would leave it with nothing to share a
    // plate with, so mark the cells next to ledges and use lower parts there.
    const beside = this.beside;
    beside.fill(0, yLo * L, Math.min(H, yHi + 10) * L);
    for (let y = Math.max(1, yLo); y <= Math.min(H - 1, yHi + 9); y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const c = x + z * W + y * L;
      if (!solid[c] || owner[c] !== NONE || solid[c - L] || stud[c - L]) continue;
      if (x > 0) beside[c - 1] = 1; if (x < W - 1) beside[c + 1] = 1;
      if (z > 0) beside[c - W] = 1; if (z < this.D - 1) beside[c + W] = 1;
    }
    const maxH = Math.max(1, ...this.plain.map((t) => t.h));
    for (let y = yLo; y <= yHi; y += this.unit) {
      for (let k = 0; k < maxH && y + k < H; k++) rowEnd(y + k);
      let m = 0;
      const alongX = ((y / 3) | 0) % 2 === 0;
      for (const { t, i } of order) {
        if (y + t.h > H) continue;
        // Tall posts are strong but tie nothing together, so extra height counts for little.
        const vol = t.h === 1 ? t.n * 0.42 : (t.n / t.h) * 3 * (1 + (t.h - 3) * 0.05) * (1 - thin), boxy = t.n === t.w * t.d * t.h;
        for (let z = z0; z + t.d - 1 <= z1; z++) for (let x = x0; x + t.w - 1 <= x1; x++) {
          const base = x + z * W + y * L;
          if (boxy) {
            if (run[base] < t.w) { if (run[base] === 0) continue; x += run[base] - 1; continue; }
            let fits = true;
            for (let k = 0; k < t.h && fits; k++) for (let j = 0; j < t.d; j++) if (run[base + j * W + k * L] < t.w) { fits = false; break; }
            if (!fits) continue;
          } else {
            let fits = true;
            for (let q = 0; q < t.n && fits; q++) fits = run[base + t.dx[q] + t.dz[q] * W + t.dy[q] * L] > 0;
            if (!fits) continue;
          }
          const col = this.pickColor(t, base, tol);
          if (col === -2) continue;
          // What would this part hold on to?
          let below = 0, above = 0, loose = 0; seenC.length = 0; seenP.length = 0;
          for (const [a, b] of t.sockets) {
            const c = base + a + b * W;
            const u = c + t.h * L;
            let grip = y + t.h < H && (solid[u] === 1 || sock[u] === 1);
            if (y === 0) below++;
            else if (stud[c - L]) {
              below++; grip = true;
              const p = owner[c - L];
              if (!seenP.includes(p)) { seenP.push(p); const r = this.find(p); if (!seenC.includes(r)) seenC.push(r); }
            }
            if (!grip) loose++;
            if (y + t.h < H && sock[u]) { above++; const p = owner[u]; if (!seenP.includes(p)) { seenP.push(p); const r = this.find(p); if (!seenC.includes(r)) seenC.push(r); } }
          }
          const area = t.sockets.length;
          let s = vol + 5 * Math.max(0, seenC.length - 1) + 0.8 * Math.max(0, seenP.length - 1) + (below && below < area ? 30 + 4 * Math.min(6, area - below) : 0);
          // Columns with nothing above or below hold on only through their neighbours in this part.
          if (loose === area) s *= 0.35; else if (loose) s += 30 + 4 * Math.min(6, loose);
          if (!below) s *= 0.5;
          if (t.h > 1 && this.unit === 1) {
            let blocks = 0;
            for (let q = 0; q < t.n && blocks < 6; q++) if (t.dy[q] && beside[base + t.dx[q] + t.dz[q] * W + t.dy[q] * L]) blocks++;
            s -= blocks * 7;
          }
          if (t.w !== t.d && t.w > t.d === alongX) s += 0.6;
          s += this.rand() * (0.4 + noise * 6);
          if (m === cap) {
            cap *= 2;
            const a = new Uint16Array(cap); a.set(cT); cT = a; const b = new Uint32Array(cap); b.set(cB); cB = b;
            const c = new Int16Array(cap); c.set(cC); cC = c; const d = new Uint16Array(cap); d.set(cS); cS = d;
          }
          cT[m] = i; cB[m] = base; cC[m] = col; cS[m++] = Math.max(0, Math.min(4095, s * 16));
        }
      }
      // Counting sort, best score first.
      const heads = new Uint32Array(4097);
      for (let i = 0; i < m; i++) heads[4095 - cS[i] + 1]++;
      for (let i = 0; i < 4096; i++) heads[i + 1] += heads[i];
      const idx = new Uint32Array(m);
      for (let i = 0; i < m; i++) idx[heads[4095 - cS[i]]++] = i;
      for (let k = 0; k < m; k++) {
        const i = idx[k], t = this.plain[cT[i]], base = cB[i];
        let free = true;
        for (let q = 0; q < t.n; q++) if (owner[base + t.dx[q] + t.dz[q] * W + t.dy[q] * L] !== NONE) { free = false; break; }
        if (free) this.place(t, base % W, y, ((base % L) / W) | 0, cC[i]);
      }
      if (breath) await breath((y + 1) / H, 'Placing bricks');
    }
  }

  // ---------------------------------------------------------------- joining

  label(): number {
    for (let i = 0; i < this.parts.length; i++) this.parent[i] = i;
    const { L, W, H, sock, owner } = this;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]; if (!p) continue;
      const t = turned(p.part, p.rot); if (p.y + t.h >= H) continue;
      const base = p.x + p.z * W + (p.y + t.h) * L;
      for (const [a, b] of t.studs) { const c = base + a + b * W; if (sock[c]) this.join(i, owner[c]); }
    }
    let k = 0;
    for (let i = 0; i < this.parts.length; i++) if (this.parts[i] && this.find(i) === i) k++;
    return k;
  }

  /** Parts above the ground with no stud under them; they have to be pushed on from below. */
  unheld(): number[] {
    const { W, L, stud } = this, out: number[] = [];
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]; if (!p || p.y === 0) continue;
      const base = p.x + p.z * W + (p.y - 1) * L;
      if (!turned(p.part, p.rot).sockets.some(([a, b]) => stud[base + a + b * W])) out.push(i);
    }
    return out;
  }

  /**
   * Take a small area apart around cell c and fill it again a little differently.
   * Keeps the new version only when `score` drops and nothing is left unfilled.
   */
  private async rework(c: number, level: number, old: number, score: () => number): Promise<number> {
    const { W, D, H, L, owner } = this;
    const rx = 2 + level + ((this.rand() * 2) | 0), ry = 2 + level * 2;
    const x = c % W, y = (c / L) | 0, z = ((c % L) / W) | 0, lost = new Set<number>();
    for (let b = Math.max(0, y - ry); b <= Math.min(H - 1, y + ry); b++) for (let e = Math.max(0, z - rx); e <= Math.min(D - 1, z + rx); e++) for (let a = Math.max(0, x - rx); a <= Math.min(W - 1, x + rx); a++) {
      const p = owner[a + e * W + b * L]; if (p === NONE) continue;
      const q = this.parts[p]!, t = turned(q.part, q.rot);
      if (isPlain(t) || isTile(t) || level >= 1) lost.add(p);
    }
    const before = this.parts.length, saved: [number, PlacedPart][] = [];
    let lo = H, hi = 0, bx: [number, number, number, number] = [W, D, 0, 0];
    for (const p of lost) {
      const o = this.remove(p), t = turned(o.part, o.rot); saved.push([p, o]);
      lo = Math.min(lo, o.y); hi = Math.max(hi, o.y + t.h - 1);
      bx = [Math.min(bx[0], o.x), Math.min(bx[1], o.z), Math.max(bx[2], o.x + t.w - 1), Math.max(bx[3], o.z + t.d - 1)];
    }
    this.label();
    const tol = level >= 2 ? 200 : TOLERANCE + level * 6;
    if (this.rand() < 0.8) this.bridge(c, tol);
    await this.fill(lo, hi, bx, tol, 0.3 + this.rand() * 0.7, this.rand() * 0.9);
    const now = score();
    let holes = 0;
    for (const [, o] of saved) { const t = turned(o.part, o.rot); for (let i = 0; i < t.n; i++) { const e = o.x + t.dx[i] + (o.z + t.dz[i]) * W + (o.y + t.dy[i]) * L; if (this.solid[e] && owner[e] === NONE) holes++; } }
    if (now < old && holes === 0) return now;
    for (let i = before; i < this.parts.length; i++) if (this.parts[i]) this.remove(i);
    this.parts.length = before;
    for (const [p, o] of saved) { this.parts[p] = o; this.stamp(turned(o.part, o.rot), o.x + o.z * W + o.y * L, p); }
    return old;
  }
  /** Cells of the given parts that touch any part outside their own set. */
  private contacts(mine: (part: number) => number, skip: number): number[] {
    const { W, L, owner } = this, out: number[] = [];
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]; if (!p) continue;
      const r = mine(i); if (r === skip) continue;
      const t = turned(p.part, p.rot);
      for (let q = 0; q < t.n; q++) {
        const c = p.x + t.dx[q] + (p.z + t.dz[q]) * W + (p.y + t.dy[q]) * L;
        let hit = false;
        this.around(c, (d) => { if (!hit && owner[d] !== NONE && mine(owner[d]) !== r) hit = true; });
        if (hit) out.push(c);
      }
    }
    return out;
  }

  /** Rebuild small areas around breaks until everything holds together. */
  async repair(breath: Breath) {
    let comps = this.label(), stuck = 0;
    const first = comps, end = performance.now() + 6000;
    while (comps > 1 && performance.now() < end && stuck < 160) {
      const size = new Map<number, number>();
      for (let i = 0; i < this.parts.length; i++) if (this.parts[i]) { const r = this.find(i); size.set(r, (size.get(r) ?? 0) + 1); }
      const main = [...size].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
      const touch = this.contacts((i) => this.find(i), main);
      if (!touch.length) break;
      for (let q = 0; q < 24; q++) {
        const now = await this.rework(touch[(this.rand() * touch.length) | 0], Math.min(3, (stuck / 24) | 0), comps, () => this.label());
        this.label();
        if (now < comps) { comps = now; stuck = 0; break; }
        stuck++;
      }
      await breath(first > 1 ? 1 - (comps - 1) / (first - 1) : 1, 'Making it hold together');
    }
  }

  /** Same idea for parts with nothing under them: tie them to something that stands. */
  async ground(breath: Breath) {
    const { W, L } = this, pieces = this.label(), end = performance.now() + 2500;
    let bad = this.unheld(), stuck = 0;
    const first = bad.length;
    // Fewer hanging parts, but not at the price of crumbling everything into small ones.
    const score = () => { if (this.label() > pieces) return Infinity; let n = 0; for (const p of this.parts) if (p) n++; return this.unheld().length + n * 0.25; };
    let now = score();
    while (bad.length && performance.now() < end && stuck < 150) {
      const p = this.parts[bad[(this.rand() * bad.length) | 0]]!, t = turned(p.part, p.rot), k = (this.rand() * t.n) | 0;
      const got = await this.rework(p.x + t.dx[k] + (p.z + t.dz[k]) * W + (p.y + t.dy[k]) * L, 0, now, score);
      if (got < now) { now = got; stuck = 0; } else stuck++;
      bad = this.unheld();
      await breath(1 - bad.length / first, 'Making it easy to build');
    }
  }

  /** Place one part that covers cell c and a neighbour that has something above or below it. */
  bridge(c: number, tol: number) {
    const { W, D, H, L, solid, owner, stud, sock } = this;
    const x = c % W, y = (c / L) | 0, z = ((c % L) / W) | 0;
    let best: { t: Turned; b: number; col: number } | null = null, top = 0;
    for (let k = 0; k < 60; k++) {
      const t = this.plain[(this.rand() * this.plain.length) | 0];
      if (t.n / t.h < 2 || t.n / t.h > 8) continue;
      const q = (this.rand() * t.n) | 0, X = x - t.dx[q], Y = y - t.dy[q], Z = z - t.dz[q];
      if (X < 0 || Y < 0 || Z < 0 || X + t.w > W || Z + t.d > D || Y + t.h > H || (this.unit === 3 && Y % 3)) continue;
      const b = X + Z * W + Y * L;
      let ok = true;
      for (let i = 0; i < t.n && ok; i++) { const e = b + t.dx[i] + t.dz[i] * W + t.dy[i] * L; ok = solid[e] === 1 && owner[e] === NONE; }
      if (!ok) continue;
      let grip = 0;
      for (const [u, v] of t.sockets) {
        const e = b + u + v * W, up = e + t.h * L;
        if ((Y > 0 && (stud[e - L] || (solid[e - L] && owner[e - L] === NONE))) || (Y + t.h < H && (sock[up] || (solid[up] && owner[up] === NONE)))) grip++;
      }
      const col = grip ? this.pickColor(t, b, tol) : -2;
      const s = grip + this.rand() * 2;
      if (col !== -2 && s > top) { top = s; best = { t, b, col }; }
    }
    if (best) this.place(best.t, best.b % W, (best.b / L) | 0, ((best.b % L) / W) | 0, best.col);
  }

  /**
   * A piece that only grazes the model (a fin, a handle) gets a short run of extra
   * cells to reach it. Returns true when something was added.
   */
  async glue(): Promise<boolean> {
    const { W, D, H, L, n, solid, owner, want, unit } = this;
    if (this.label() < 2) return false;
    const size = new Map<number, number>();
    for (let i = 0; i < this.parts.length; i++) if (this.parts[i]) { const r = this.find(i); size.set(r, (size.get(r) ?? 0) + 1); }
    const main = [...size].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    const cells = new Map<number, number[]>();
    for (let c = 0; c < n; c++) if (solid[c] && owner[c] !== NONE) { const r = this.find(owner[c]); if (r !== main) (cells.get(r) ?? cells.set(r, []).get(r)!).push(c); }
    const fix: number[] = [];
    for (const [r, list] of [...cells].sort((a, b) => b[1].length - a[1].length).slice(0, 12)) {
      const prev = new Map<number, number>(list.map((c) => [c, NONE]));
      let edge = list, hit = NONE;
      for (let step = 0; step < 4 && hit === NONE && edge.length; step++) {
        const next: number[] = [];
        for (const c of edge) this.around(c, (d) => {
          if (hit !== NONE || prev.has(d) || this.hollow[d]) return;
          if (solid[d] && owner[d] !== NONE && this.find(owner[d]) !== r) { hit = c; return; }
          if (!solid[d]) { prev.set(d, c); next.push(d); }
        });
        edge = next;
      }
      for (let c = hit; c !== NONE && !solid[c]; c = prev.get(c)!) fix.push(c);
      if (hit !== NONE) { let c = hit; while (prev.get(c) !== NONE) c = prev.get(c)!; const col = want[c]; for (const f of fix) if (want[f] === NONE) want[f] = col; }
    }
    if (!fix.length) return false;
    for (const f of fix) {
      const y = (f / L) | 0, lo = unit === 3 ? y - (y % 3) : y;
      for (let k = 0; k < unit; k++) { const c = (f % L) + (lo + k) * L; if (want[c] === NONE) want[c] = want[f]; if (owner[c] !== NONE && !solid[c]) this.remove(owner[c]); solid[c] = 1; }
      // Anything smooth right next to the new cells may now be in the way.
      for (const d of [f - L, f + L]) if (d >= 0 && d < n && owner[d] !== NONE && this.shaped.length + this.tiles.length) {
        const t = turned(this.parts[owner[d]]!.part, this.parts[owner[d]]!.rot); if (!isPlain(t)) this.remove(owner[d]);
      }
    }
    this.label();
    await this.fill(0, H - 1, [0, 0, W - 1, D - 1], TOLERANCE, 0, 0);
    return true;
  }

  /** Leave out bits that touch nothing; with `crumbs` also slivers that touch the model but cannot be attached. */
  dropLoose(crumbs = false) {
    if (!this.s.dropLoose || this.label() < 2) return;
    const vol = new Map<number, number>();
    let total = 0;
    for (let i = 0; i < this.parts.length; i++) { const p = this.parts[i]; if (!p) continue; const v = turned(p.part, p.rot).n, r = this.find(i); vol.set(r, (vol.get(r) ?? 0) + v); total += v; }
    const main = [...vol].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    const touching = new Set<number>();
    for (let c = 0; c < this.n; c++) if (this.owner[c] !== NONE) {
      const r = this.find(this.owner[c]); if (r === main) continue;
      this.around(c, (d) => { if (this.owner[d] !== NONE && this.find(this.owner[d]) !== r) touching.add(r); });
    }
    for (let i = 0; i < this.parts.length; i++) {
      if (!this.parts[i]) continue;
      const r = this.find(i);
      if (r === main || (touching.has(r) ? !crumbs || vol.get(r)! > Math.min(36, total * 0.004) : vol.get(r)! > total * 0.05)) continue;
      const p = this.parts[i]!, t = turned(p.part, p.rot);
      for (let k = 0; k < t.n; k++) this.solid[p.x + t.dx[k] + (p.z + t.dz[k]) * this.W + (p.y + t.dy[k]) * this.L] = 0;
      this.remove(i); this.dropped++;
    }
  }

  finish(): PackResult {
    const use = new Map<number, number>();
    for (const p of this.parts) if (p && p.color >= 0) use.set(p.color, (use.get(p.color) ?? 0) + 1);
    const ranked = [...use].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
    const palette = [...ranked, ...this.s.colors.filter((c) => !use.has(c))];
    const parts = this.parts.filter((p): p is PlacedPart => !!p).sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
    for (const p of parts) if (p.color < 0) p.color = palette.find((c) => isMade(p.part, c)) ?? palette[0];
    const gaps: [number, number, number][] = [];
    for (let c = 0; c < this.n; c++) if (this.solid[c] && this.owner[c] === NONE) gaps.push([c % this.W, (c / this.L) | 0, ((c % this.L) / this.W) | 0]);
    const suggestions: string[] = [];
    if (gaps.length) {
      const on = new Set(this.s.parts.map((i) => PARTS[i].id));
      for (const id of this.unit === 3 ? ['3005', '3024'] : ['3024', '3023', '3005']) if (!on.has(id)) suggestions.push(id);
    }
    const { W, D, H } = this, checks = analyse(parts, W, D, H);
    if (checks.pieces > 1 && this.unit === 3) suggestions.push('3023');
    return { W, D, H, parts, gaps, dropped: this.dropped, hollowed: this.hollowed, suggestions: [...new Set(suggestions)], ...checks };
  }
}

interface Column { dx: number; dz: number; lo: number; hi: number; stud: boolean; sock: boolean }
const colCache = new WeakMap<Turned, Column[]>();
function columnTops(t: Turned): Column[] {
  let r = colCache.get(t);
  if (r) return r;
  const m = new Map<number, Column>();
  for (let i = 0; i < t.n; i++) {
    const k = t.dx[i] + t.dz[i] * 64, c = m.get(k);
    if (!c) m.set(k, { dx: t.dx[i], dz: t.dz[i], lo: t.dy[i], hi: t.dy[i], stud: t.studs.some(([a, b]) => a === t.dx[i] && b === t.dz[i]), sock: t.sockets.some(([a, b]) => a === t.dx[i] && b === t.dz[i]) });
    else { c.lo = Math.min(c.lo, t.dy[i]); c.hi = Math.max(c.hi, t.dy[i]); }
  }
  r = [...m.values()]; colCache.set(t, r);
  return r;
}

export async function pack(g: CellGrid, s: PackSettings, breath: Breath = () => {}): Promise<PackResult> {
  if (!s.colors.length) throw new Error('Switch on at least one colour.');
  const p = new Packer(g, s);
  if (!p.plain.length) throw new Error('Switch on at least one brick or plate.');
  p.prepare();
  await breath(0.05, 'Matching colours');
  await p.placeShapes((f, l) => breath(0.05 + f * 0.25, l));
  p.placeTiles();
  await p.fill(0, p.H - 1, [0, 0, p.W - 1, p.D - 1], TOLERANCE, 0, 0, (f, l) => breath(0.3 + f * 0.5, l));
  p.dropLoose();
  await p.repair((f, l) => breath(0.8 + f * 0.15, l));
  for (let i = 0; i < 2 && (await p.glue()); i++) await p.repair((f, l) => breath(0.95 + f * 0.04, l));
  p.dropLoose(true);
  await p.ground((f, l) => breath(0.97 + f * 0.03, l));
  return p.finish();
}
