import { match, type Features } from './features.ts';
import { centre, cholesky, mul, project, spin, type Camera } from './solve.ts';

/** One frame for the solver. Frames of the same `group` share a lens. */
export interface Frame { w: number; h: number; group: string; feats: Features }
export interface Spot { p: number[]; seen: [number, number][] }
export interface Motion { cams: (Camera | null)[]; spots: Spot[]; error: number }
type V3 = number[];

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const turn = (R: number[], p: V3): V3 => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2], R[3] * p[0] + R[4] * p[1] + R[5] * p[2], R[6] * p[0] + R[7] * p[1] + R[8] * p[2]];
/** Repeatable random numbers, so the same photos always give the same result. */
const dice = (s: number) => () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };

/** Real roots of a polynomial, highest power last. */
function roots(c: number[]): number[] {
  let n = c.length - 1; const big = Math.max(...c.map(Math.abs)); while (n > 0 && Math.abs(c[n]) < big * 1e-12) n--; if (n < 1) return [];
  const a = c.slice(0, n + 1).map((v) => v / c[n]), R = 1 + Math.max(...a.slice(0, n).map((v, i) => Math.abs(v) ** (1 / (n - i)))), re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { const t = (2 * Math.PI * i) / n + 0.4; re[i] = R * 0.6 * Math.cos(t); im[i] = R * 0.6 * Math.sin(t); }
  for (let it = 0; it < 60; it++) {
    let move = 0;
    for (let i = 0; i < n; i++) {
      let x = 1, y = 0; for (let k = n - 1; k >= 0; k--) { const t = x * re[i] - y * im[i] + a[k]; y = x * im[i] + y * re[i]; x = t; }
      let p = 1, q = 0; for (let k = 0; k < n; k++) if (k !== i) { const u = re[i] - re[k], v = im[i] - im[k], t = p * u - q * v; q = p * v + q * u; p = t; }
      const d = p * p + q * q || 1e-300, u = (x * p + y * q) / d, v = (y * p - x * q) / d; re[i] -= u; im[i] -= v; move = Math.max(move, Math.abs(u) + Math.abs(v));
    }
    if (move < 1e-11 * R) break;
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (Math.abs(im[i]) < 1e-5 * (1 + Math.abs(re[i]))) {
    let x = re[i]; for (let k = 0; k < 3; k++) { let f = 0, g = 0; for (let j = n; j >= 0; j--) { g = g * x + f; f = f * x + a[j]; } if (!g) break; x -= f / g; } out.push(x);
  }
  return out;
}

// Polynomials in x, y, z up to the third power, as 20 numbers in the order the five-point method wants.
const POW = [[3, 0, 0], [0, 3, 0], [2, 1, 0], [1, 2, 0], [2, 0, 1], [2, 0, 0], [0, 2, 1], [0, 2, 0], [1, 1, 1], [1, 1, 0], [1, 0, 2], [1, 0, 1], [1, 0, 0], [0, 1, 2], [0, 1, 1], [0, 1, 0], [0, 0, 3], [0, 0, 2], [0, 0, 1], [0, 0, 0]];
const AT = new Map(POW.map((p, i) => [p.join(), i])), TIMES = POW.map((a) => POW.map((b) => AT.get(a.map((v, i) => v + b[i]).join()) ?? -1));
type Poly = Float64Array;
const times = (a: Poly, b: Poly, o: Poly, f = 1) => { for (let i = 0; i < 20; i++) if (a[i]) for (let j = 0; j < 20; j++) if (b[j] && TIMES[i][j] >= 0) o[TIMES[i][j]] += f * a[i] * b[j]; return o; };

/** All essential matrices that fit five matching directions (Nistér's method). */
function fivePoint(a: V3[], b: V3[]): number[][] {
  const M = a.map((p, i) => [0, 1, 2].flatMap((r) => p.map((v) => v * b[i][r]))), piv: number[] = [];
  for (let r = 0; r < 5; r++) {
    let best = 0, pr = r, pc = 0; for (let i = r; i < 5; i++) for (let c = 0; c < 9; c++) if (!piv.includes(c) && Math.abs(M[i][c]) > best) { best = Math.abs(M[i][c]); pr = i; pc = c; } if (best < 1e-9) return [];
    [M[r], M[pr]] = [M[pr], M[r]]; piv.push(pc); const d = M[r][pc]; for (let c = 0; c < 9; c++) M[r][c] /= d;
    for (let i = 0; i < 5; i++) if (i !== r) { const f = M[i][pc]; if (f) for (let c = 0; c < 9; c++) M[i][c] -= f * M[r][c]; }
  }
  const N: number[][] = [];
  for (let c = 0; c < 9; c++) if (!piv.includes(c)) {
    let v = Array<number>(9).fill(0); v[c] = 1; piv.forEach((p, r) => { v[p] = -M[r][c]; });
    for (const u of N) { const d = u.reduce((s, q, i) => s + q * v[i], 0); v = v.map((q, i) => q - d * u[i]); } const l = Math.hypot(...v); N.push(v.map((q) => q / l));
  }
  const E = Array.from({ length: 9 }, (_, i) => { const p = new Float64Array(20); p[12] = N[0][i]; p[15] = N[1][i]; p[18] = N[2][i]; p[19] = N[3][i]; return p; }), zero = () => new Float64Array(20);
  const EE = Array.from({ length: 9 }, (_, q) => { const r = (q / 3) | 0, c = q % 3, o = zero(); for (let k = 0; k < 3; k++) times(E[r * 3 + k], E[c * 3 + k], o); return o; });
  const tr = zero(); for (let i = 0; i < 20; i++) tr[i] = (EE[0][i] + EE[4][i] + EE[8][i]) / 2; for (const d of [0, 4, 8]) for (let i = 0; i < 20; i++) EE[d][i] -= tr[i];
  const A: Poly[] = []; for (let q = 0; q < 9; q++) { const r = (q / 3) | 0, c = q % 3, o = zero(); for (let k = 0; k < 3; k++) times(EE[r * 3 + k], E[k * 3 + c], o); A.push(o); }
  const det = zero(); for (const [i, j, k, s] of [[0, 4, 8, 1], [1, 5, 6, 1], [2, 3, 7, 1], [2, 4, 6, -1], [1, 3, 8, -1], [0, 5, 7, -1]]) times(times(E[i], E[j], zero()), E[k], det, s); A.push(det);
  for (let r = 0; r < 10; r++) {
    let p = r; for (let i = r + 1; i < 10; i++) if (Math.abs(A[i][r]) > Math.abs(A[p][r])) p = i; if (Math.abs(A[p][r]) < 1e-14) return []; [A[r], A[p]] = [A[p], A[r]];
    const d = A[r][r]; for (let c = r; c < 20; c++) A[r][c] /= d; for (let i = 0; i < 10; i++) if (i !== r) { const f = A[i][r]; if (f) for (let c = r; c < 20; c++) A[i][c] -= f * A[r][c]; }
  }
  const row = (e: Poly, f: Poly) => { const g = (i: number) => e[10 + i], q = (i: number) => f[10 + i]; return [[g(2), g(1) - q(2), g(0) - q(1), -q(0)], [g(5), g(4) - q(5), g(3) - q(4), -q(3)], [g(9), g(8) - q(9), g(7) - q(8), g(6) - q(7), -q(6)]]; };
  const B = [row(A[4], A[5]), row(A[6], A[7]), row(A[8], A[9])], pm = (a: number[], b: number[]) => { const o = Array<number>(a.length + b.length - 1).fill(0); a.forEach((u, i) => b.forEach((v, j) => { o[i + j] += u * v; })); return o; };
  const P = Array<number>(11).fill(0); for (const [i, j, k, s] of [[0, 1, 2, 1], [1, 2, 0, 1], [2, 0, 1, 1], [2, 1, 0, -1], [1, 0, 2, -1], [0, 2, 1, -1]]) pm(pm(B[i][0], B[j][1]), B[k][2]).forEach((v, q) => { P[q] += s * v; });
  const val = (c: number[], z: number) => c.reduceRight((s, v) => s * z + v, 0);
  return roots(P).flatMap((z) => {
    const m = B.map((r) => r.map((c) => val(c, z))), u = [cross(m[0], m[1]), cross(m[1], m[2]), cross(m[0], m[2])].sort((p, q) => dot(q, q) - dot(p, p))[0]; if (Math.abs(u[2]) < 1e-12) return [];
    const x = u[0] / u[2], y = u[1] / u[2]; return [N[0].map((v, i) => x * v + y * N[1][i] + z * N[2][i] + N[3][i])];
  });
}
/** The four camera moves behind an essential matrix. */
function moves(E: number[]): { R: number[]; t: V3 }[] {
  const r = [E.slice(0, 3), E.slice(3, 6), E.slice(6, 9)], G = r.map((a) => r.map((b) => dot(a, b))), T = (G[0][0] + G[1][1] + G[2][2]) / 2, B = G.map((q, i) => q.map((v, j) => (i === j ? T : 0) - v));
  const k = [0, 1, 2].sort((a, b) => B[b][b] - B[a][a])[0], t = B[k].map((v) => v / Math.sqrt(B[k][k])), l = dot(t, t); if (!(l > 0)) return [];
  const C = [...cross(r[1], r[2]), ...cross(r[2], r[0]), ...cross(r[0], r[1])], X = mul([0, -t[2], t[1], t[2], 0, -t[0], -t[1], t[0], 0], E), n = unit(t), back = n.map((v) => -v);
  return [C.map((v, i) => (v - X[i]) / l), C.map((v, i) => (v + X[i]) / l)].flatMap((R) => [{ R, t: n }, { R, t: back }]);
}
/** Where two rays pass closest, as depths along each; the second camera is moved by R, t. */
function meet(R: number[], t: V3, a: V3, b: V3): [number, number] {
  const u = turn(R, a), aa = dot(u, u), bb = dot(b, b), ab = dot(u, b), D = aa * bb - ab * ab; if (D < 1e-12) return [-1, -1];
  return [(ab * dot(b, t) - bb * dot(u, t)) / D, (aa * dot(b, t) - ab * dot(u, t)) / D];
}

/** How a camera moved between two photos, from matching directions. `slack` is the allowed error in the image plane. */
function relative(a: V3[], b: V3[], slack: number, rnd: () => number): { R: number[]; t: V3; ok: number[]; angle: number } | null {
  const n = a.length; if (n < 12) return null; let best: number[] | null = null, top = 0, tries = 400;
  const fit = (E: number[], i: number) => { const p = a[i], q = b[i], l = turn(E, p), m0 = E[0] * q[0] + E[3] * q[1] + E[6] * q[2], m1 = E[1] * q[0] + E[4] * q[1] + E[7] * q[2], e = dot(q, l); return (e * e) / (l[0] * l[0] + l[1] * l[1] + m0 * m0 + m1 * m1); }, lim = slack * slack;
  for (let it = 0; it < tries; it++) {
    const s = new Set<number>(); while (s.size < 5) s.add(Math.floor(rnd() * n)); const five = [...s];
    for (const E of fivePoint(five.map((i) => a[i]), five.map((i) => b[i]))) {
      let score = 0; for (let i = 0; i < n; i++) { const e = fit(E, i); if (e < lim) score += 1 - e / lim / 2; if (score + n - i < top) break; }
      if (score > top) { top = score; best = E; tries = Math.min(tries, Math.max(30, Math.ceil(Math.log(0.001) / Math.log(1 - Math.min(0.98, (score / n) ** 5))))); }
    }
  }
  if (!best) return null; const ok: number[] = []; for (let i = 0; i < n; i++) if (fit(best, i) < lim) ok.push(i);
  let win: { R: number[]; t: V3; ok: number[]; angle: number } | null = null;
  for (const m of moves(best)) { const front = ok.filter((i) => { const [u, v] = meet(m.R, m.t, a[i], b[i]); return u > 0 && v > 0; }); if (!win || front.length > win.ok.length) { const an = front.map((i) => { const u = unit(turn(m.R, a[i])), v = unit(b[i]); return Math.acos(Math.min(1, dot(u, v))); }).sort((p, q) => p - q); win = { ...m, ok: front, angle: an[an.length >> 1] ?? 0 }; } }
  return win && win.ok.length >= 12 ? win : null;
}

/** Camera positions from three known points (Grunert's method). */
function threePoint(P: V3[], d: V3[]): { R: number[]; t: V3 }[] {
  const D2 = (p: V3, q: V3) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2, a = D2(P[1], P[2]), b = D2(P[0], P[2]), c = D2(P[0], P[1]); if (Math.min(a, b, c) < 1e-12) return [];
  const j = d.map(unit), ca = dot(j[1], j[2]), cb = dot(j[0], j[2]), cg = dot(j[0], j[1]), k = (a - c) / b, m = (a + c) / b;
  const out: { R: number[]; t: V3 }[] = [], frame = (p: V3[]) => { const x = unit(p[1].map((v, i) => v - p[0][i])), z = unit(cross(x, p[2].map((v, i) => v - p[0][i]))); return [x, cross(z, x), z]; }, W = frame(P);
  const A = [(1 + k) ** 2 - ((4 * a) / b) * cg * cg, 4 * (-k * (1 + k) * cb + ((2 * a) / b) * cg * cg * cb - (1 - m) * ca * cg), 2 * (k * k - 1 + 2 * k * k * cb * cb + 2 * ((b - c) / b) * ca * ca - 4 * m * ca * cb * cg + 2 * ((b - a) / b) * cg * cg), 4 * (k * (1 - k) * cb - (1 - m) * ca * cg + ((2 * c) / b) * ca * ca * cb), (k - 1) ** 2 - ((4 * c) / b) * ca * ca];
  for (const v of roots(A)) {
    const den = 2 * (cg - v * ca); if (v <= 0 || Math.abs(den) < 1e-9) continue; const u = ((k - 1) * v * v - 2 * k * cb * v + 1 + k) / den; if (u <= 0) continue;
    const s = Math.sqrt(b / (1 + v * v - 2 * v * cb)); if (!(s > 0)) continue; const Q = [s, u * s, v * s].map((l, i) => j[i].map((q) => q * l)), F = frame(Q);
    const R = [0, 1, 2].flatMap((r) => [0, 1, 2].map((q) => F[0][r] * W[0][q] + F[1][r] * W[1][q] + F[2][r] * W[2][q])), g = turn(R, P[0]); out.push({ R, t: Q[0].map((q, i) => q - g[i]) });
  }
  return out;
}

const lift = (c: Camera, u: number, v: number): V3 => { const p = (u - c.cx) / c.f, q = (v - c.cy) / c.f; let a = p, b = q; for (let i = 0; i < 4; i++) { const d = 1 + c.k * (a * a + b * b); a = p / d; b = q / d; } return [a, b, 1]; };

/** Everything found so far: cameras, points and which photo saw which point. */
class World {
  cams: (Camera | null)[]; pts: (V3 | null)[]; frames: Frame[]; tracks: [number, number][][]; f0: number[]; group: number[]; groups: number; rnd = dice(7);
  constructor(frames: Frame[], tracks: [number, number][][], f0: number[], group: number[]) { this.frames = frames; this.tracks = tracks; this.f0 = f0; this.group = group; this.groups = Math.max(...group) + 1; this.cams = frames.map(() => null); this.pts = tracks.map(() => null); }
  uv(i: number, f: number): [number, number] { const F = this.frames[i].feats; return [F.x[f], F.y[f]]; }
  camera(i: number, R: number[], t: V3): Camera { const s = this.frames[i], mate = this.cams.find((c, j) => c && this.group[j] === this.group[i]); return { R, t, f: mate?.f ?? this.f0[this.group[i]], k: mate?.k ?? 0, cx: s.w / 2, cy: s.h / 2 }; }
  off(c: Camera, p: V3, uv: [number, number]) { const [u, v, z] = project(c, p[0], p[1], p[2]); return z > 0 ? Math.hypot(u - uv[0], v - uv[1]) : 1e9; }

  /** Place one more photo using points that are already known, or the given pairs of point and spot. */
  place(i: number, slack: number, given?: [number, number][]): boolean {
    const known: { p: V3; uv: [number, number]; d: V3 }[] = [], base = this.camera(i, [], []), add = (k: number, f: number) => { const uv = this.uv(i, f); known.push({ p: this.pts[k]!, uv, d: lift(base, ...uv) }); };
    if (given) for (const [k, f] of given) add(k, f); else this.tracks.forEach((t, k) => { if (!this.pts[k]) return; const o = t.find(([c]) => c === i); if (o) add(k, o[1]); });
    const n = known.length; if (n < 12) return false; let best: Camera | null = null, top = 0, tries = 600;
    for (let it = 0; it < tries; it++) {
      const s = new Set<number>(); while (s.size < 3) s.add(Math.floor(this.rnd() * n)); const three = [...s].map((q) => known[q]);
      for (const m of threePoint(three.map((q) => q.p), three.map((q) => q.d))) { const c = { ...base, ...m }; let score = 0; for (const q of known) { const e = this.off(c, q.p, q.uv); if (e < slack) score += 1 - e / slack / 2; } if (score > top) { top = score; best = c; tries = Math.min(tries, Math.max(40, Math.ceil(Math.log(0.001) / Math.log(1 - Math.min(0.98, (score / n) ** 3))))); } }
    }
    if (!best || top < 10 || top < n * (given ? 0.06 : 0.2) || (given && top < 14)) return false; this.cams[i] = best; return true;
  }
  /** Work out new points from photos that are placed. */
  fill(slack: number) {
    this.tracks.forEach((t, k) => {
      if (this.pts[k]) return; const see = t.filter(([c]) => this.cams[c]).map(([c, f]) => { const cam = this.cams[c]!, uv = this.uv(c, f), d = lift(cam, ...uv), R = cam.R; return { cam, uv, C: centre(cam), d: unit([0, 1, 2].map((q) => R[q] * d[0] + R[q + 3] * d[1] + R[q + 6] * d[2])) }; }); if (see.length < 2) return;
      let wide = 1, a = 0, b = 1; for (let i = 0; i < see.length; i++) for (let j = i + 1; j < see.length; j++) { const c = dot(see[i].d, see[j].d); if (c < wide) { wide = c; a = i; b = j; } } if (wide > Math.cos(0.03)) return;
      // Least squares over all rays that agree with the widest pair.
      const solve = (l: typeof see) => { const A = new Float64Array(9), r = new Float64Array(3); for (const { C, d } of l) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const m = (i === j ? 1 : 0) - d[i] * d[j]; A[i * 3 + j] += m; r[i] += m * C[j]; } const x = cholesky(A, r, 3); return x && [...x]; };
      let p = solve([see[a], see[b]]); if (!p) return; const good = see.filter((s) => this.off(s.cam, p!, s.uv) < slack * 1.5); if (good.length < 2) return; p = solve(good); if (!p) return;
      if (good.filter((s) => this.off(s.cam, p!, s.uv) < slack).length >= Math.max(2, see.length * 0.5)) this.pts[k] = p;
    });
  }
  /** Second chance for a photo: compare it with every placed photo and gather all pairs with known points. */
  rescue(i: number, slack: number): boolean {
    const own = this.cams.map(() => new Map<number, number>()), votes = new Map<number, Map<number, number>>(); this.tracks.forEach((t, k) => { if (this.pts[k]) for (const [c, f] of t) own[c].set(f, k); });
    this.cams.forEach((c, j) => { if (!c) return; const m = match(this.frames[i].feats, this.frames[j].feats, 1e9, 0.85); for (let q = 0; q < m.length; q += 2) { const k = own[j].get(m[q + 1]); if (k === undefined) continue; const v = votes.get(k) ?? new Map<number, number>(); v.set(m[q], (v.get(m[q]) ?? 0) + 1); votes.set(k, v); } });
    return this.place(i, slack, [...votes].map(([k, v]) => [k, [...v].sort((a, b) => b[1] - a[1])[0][0]]));
  }
  /** Look for known points in photos that missed them, right where they should appear. */
  gather(reach: number) {
    this.cams.forEach((cam, i) => {
      if (!cam) return; const { feats: F, w, h } = this.frames[i], G = 24, W = Math.ceil(w / G), grid = new Map<number, number[]>(), taken = new Set<number>(), has = new Set<number>();
      for (let f = 0; f < F.n; f++) { const k = Math.floor(F.x[f] / G) + Math.floor(F.y[f] / G) * W; const g = grid.get(k); if (g) g.push(f); else grid.set(k, [f]); }
      this.tracks.forEach((t, k) => { for (const [c, f] of t) if (c === i) { taken.add(f); has.add(k); } }); const C = centre(cam);
      this.pts.forEach((p, k) => {
        if (!p || has.has(k)) return; const [u, v, z] = project(cam, p[0], p[1], p[2]); if (z <= 0 || u < 0 || v < 0 || u >= w || v >= h) return;
        // Compare with the sighting from the most similar direction.
        const to = unit(C.map((q, a) => q - p[a])); let near = -1, from: [number, number] | null = null; for (const o of this.tracks[k]) { const c = this.cams[o[0]]; if (!c) continue; const d = dot(to, unit(centre(c).map((q, a) => q - p[a]))); if (d > near) { near = d; from = o; } } if (!from || near < 0.6) return;
        const D = this.frames[from[0]].feats.desc, at = from[1] * 128; let one = 1e9, two = 1e9, hit = -1;
        for (let y = Math.floor((v - reach) / G); y <= (v + reach) / G; y++) for (let x = Math.floor((u - reach) / G); x <= (u + reach) / G; x++) for (const f of grid.get(x + y * W) ?? []) {
          if (Math.hypot(F.x[f] - u, F.y[f] - v) > reach) continue; let d = 0; for (let q = 0; q < 128; q++) { const e = F.desc[f * 128 + q] - D[at + q]; d += e * e; } if (d < one) { two = one; one = d; hit = f; } else if (d < two) two = d;
        }
        if (hit >= 0 && one < 75000 && one < two * 0.75 && !taken.has(hit)) { this.tracks[k].push([i, hit]); taken.add(hit); }
      });
    });
  }
  /** Drop sightings that do not fit; points left with too little support are forgotten. */
  clean(slack: number) {
    this.tracks.forEach((t, k) => { const p = this.pts[k]; if (!p) return; const keep = t.filter(([c, f]) => !this.cams[c] || this.off(this.cams[c]!, p, this.uv(c, f)) < slack); if (keep.length !== t.length) this.tracks[k] = keep; const see = keep.filter(([c]) => this.cams[c]).map(([c]) => unit(centre(this.cams[c]!).map((v, i) => v - p[i]))); let w = 1; for (const a of see) for (const b of see) w = Math.min(w, dot(a, b)); if (see.length < 2 || w > Math.cos(0.02)) this.pts[k] = null; });
  }
  /** For a recording: where a frame should be, judging by the frames before and after it. */
  between(i: number, skip: Set<number>): { C: V3; R: number[] } | null {
    const side = (d: number) => { for (let j = i + d, n = 0; j >= 0 && j < this.cams.length && n < 6; j += d, n++) if (this.cams[j] && !skip.has(j)) return j; return -1; }, a = side(-1), b = side(1); if (a < 0 || b < 0) return null;
    const A = this.cams[a]!, B = this.cams[b]!, f = (i - a) / (b - a), CA = centre(A), CB = centre(B), z = unit([6, 7, 8].map((k) => A.R[k] * (1 - f) + B.R[k] * f)), y0 = [3, 4, 5].map((k) => A.R[k] * (1 - f) + B.R[k] * f), x = unit(cross(y0, z));
    return { C: CA.map((v, k) => v * (1 - f) + CB[k] * f), R: [...x, ...cross(z, x), ...z] };
  }
  /** How well each frame is tied to the others: the number of known points that it sees in the right place. */
  ties(): number[] {
    const n = this.cams.map(() => 0); this.tracks.forEach((t, k) => { const p = this.pts[k]; if (!p) return; const fit = t.filter(([c, f]) => this.cams[c] && this.off(this.cams[c]!, p, this.uv(c, f)) < 3); if (fit.length > 2) for (const [c] of fit) n[c]++; }); return n;
  }
  /** Frames of a recording that jump away from the path of the others, worst first. Nobody walks perfectly evenly, so well tied frames may stray much further than others. */
  odd(): number[] {
    const skip = new Set<number>(), on = this.cams.flatMap((c, i) => (c ? [i] : [])), slack = this.ties().map((n) => Math.max(1, Math.min(8, n / 12))); if (on.length < 12) return [];
    const mid = [0, 1, 2].map((a) => on.reduce((s, i) => s + centre(this.cams[i]!)[a], 0) / on.length), size = on.map((i) => Math.hypot(...centre(this.cams[i]!).map((v, a) => v - mid[a]))).sort((a, b) => a - b)[on.length >> 1];
    for (;;) {
      const off = on.filter((i) => !skip.has(i)).flatMap((i) => { const e = this.between(i, skip); return e ? [{ i, d: Math.hypot(...centre(this.cams[i]!).map((v, a) => v - e.C[a])) / slack[i] }] : []; }).sort((a, b) => b.d - a.d); if (!off.length || skip.size > on.length * 0.3) break;
      if (off[0].d < Math.max(size * 0.035, off[off.length >> 1].d * 3.5)) break; skip.add(off[0].i);
    }
    // The first and last frames have a neighbour on one side only: continue the path from there, and allow for its bend.
    for (const d of [1, -1]) { const good = (d > 0 ? on : [...on].reverse()).filter((i) => !skip.has(i)); while (good.length > 6) { const [a, b, c] = good.slice(0, 3).map((i) => centre(this.cams[i]!)), f = (good[1] - good[0]) / (good[2] - good[1]); if (Math.abs(f) > 3 || Math.hypot(...a.map((v, k) => v - b[k] - (b[k] - c[k]) * f)) < size * 0.07 * slack[good[0]] * Math.max(1, Math.abs(f))) break; skip.add(good.shift()!); } }
    return [...skip];
  }
  /** Put such frames back on the path and let them settle again; leave out those that will not. */
  smooth() {
    const bad = this.odd(); if (!bad.length) return; const skip = new Set(bad), aim = new Map(bad.map((i) => [i, this.between(i, skip)])); for (const i of bad) this.cams[i] = null; this.fill(3); this.adjust(6); this.clean(3);
    for (const [i, e] of aim) { const p = this.between(i, skip) ?? e; if (p) this.cams[i] = this.camera(i, p.R, turn(p.R, p.C).map((v) => -v)); } this.adjust(10, 3); for (const i of this.odd()) this.cams[i] = null; this.adjust(5);
  }
  /** Improve all cameras, lenses and points together. */
  adjust(rounds: number, soft = 1.5): number {
    const on = this.cams.map((c, i) => (c ? i : -1)).filter((i) => i >= 0), at = new Map(on.map((i, m) => [i, m])), G = this.groups * 2, n = G + on.length * 6, use: { k: number; s: [number, number, number, number][] }[] = [];
    this.tracks.forEach((t, k) => { if (!this.pts[k]) return; const s = t.filter(([c]) => this.cams[c]).map(([c, f]): [number, number, number, number] => [c, at.get(c)!, ...this.uv(c, f)]); if (s.length > 1) use.push({ k, s }); });
    const L = this.frames.map((f) => Math.max(f.w, f.h)), sum = (cams: (Camera | null)[], pts: (V3 | null)[]) => { let e = 0; for (const { k, s } of use) { const p = pts[k]!; for (const [c, , u, v] of s) { const q = project(cams[c]!, p[0], p[1], p[2]), r = q[2] > 0 ? Math.hypot(q[0] - u, q[1] - v) : 1e3; e += r < soft ? r * r : 2 * soft * r - soft * soft; } } return e; };
    let lam = 1e-4, cost = sum(this.cams, this.pts); const J = new Float64Array(22), few = use.reduce((s, u) => s + u.s.length, 0) || 1;
    for (let it = 0; it < rounds; it++) {
      const A = new Float64Array(n * n), b = new Float64Array(n), blocks: { V: Float64Array; r: Float64Array; W: Float64Array; ids: Int32Array }[] = [];
      for (const { k, s } of use) {
        const [x, y, z] = this.pts[k]!, gs = [...new Set(s.map(([c]) => this.group[c]))], m = gs.length * 2 + s.length * 6, W = new Float64Array(m * 3), V = new Float64Array(9), r = new Float64Array(3), ids = new Int32Array(m);
        gs.forEach((g, i) => { ids[i * 2] = g * 2; ids[i * 2 + 1] = g * 2 + 1; });
        s.forEach(([c, slot, u, v], q) => {
          const { R, t, f, k: kk, cx, cy } = this.cams[c]!, X = R[0] * x + R[1] * y + R[2] * z, Y = R[3] * x + R[4] * y + R[5] * z, Z = R[6] * x + R[7] * y + R[8] * z, iz = 1 / (Z + t[2]), a = (X + t[0]) * iz, e = (Y + t[1]) * iz, rr = a * a + e * e, d = 1 + kk * rr;
          const du = u - cx - f * a * d, dv = v - cy - f * e * d, h = Math.hypot(du, dv), w = h < soft ? 1 : soft / h, aa = f * (d + 2 * kk * a * a), ab = f * 2 * kk * a * e, bb = f * (d + 2 * kk * e * e);
          // How the image spot moves with a shift of the point in front of the camera.
          const ux = aa * iz, uy = ab * iz, uz = -(aa * a + ab * e) * iz, vx = ab * iz, vy = bb * iz, vz = -(ab * a + bb * e) * iz;
          J[0] = L[c] * a * d; J[1] = f * a * rr; J[2] = uz * Y - uy * Z; J[3] = ux * Z - uz * X; J[4] = uy * X - ux * Y; J[5] = ux; J[6] = uy; J[7] = uz;
          J[11] = L[c] * e * d; J[12] = f * e * rr; J[13] = vz * Y - vy * Z; J[14] = vx * Z - vz * X; J[15] = vy * X - vx * Y; J[16] = vx; J[17] = vy; J[18] = vz;
          for (let i = 0; i < 3; i++) { J[8 + i] = ux * R[i] + uy * R[i + 3] + uz * R[i + 6]; J[19 + i] = vx * R[i] + vy * R[i + 3] + vz * R[i + 6]; }
          const g = gs.indexOf(this.group[c]) * 2, o = gs.length * 2 + q * 6; for (let i = 0; i < 6; i++) ids[o + i] = G + slot * 6 + i;
          for (let i = 0; i < 3; i++) { r[i] += w * (J[8 + i] * du + J[19 + i] * dv); for (let j = 0; j < 3; j++) V[i * 3 + j] += w * (J[8 + i] * J[8 + j] + J[19 + i] * J[19 + j]); }
          for (let i = 0; i < 8; i++) {
            const li = i < 2 ? g + i : o + i - 2, gi = ids[li]; b[gi] += w * (J[i] * du + J[11 + i] * dv); for (let j = 0; j < 3; j++) W[li * 3 + j] += w * (J[i] * J[8 + j] + J[11 + i] * J[19 + j]);
            for (let j = 0; j < 8; j++) A[gi * n + ids[j < 2 ? g + j : o + j - 2]] += w * (J[i] * J[j] + J[11 + i] * J[11 + j]);
          }
        });
        blocks.push({ V, r, W, ids });
      }
      // Lenses may only wander far from the expected one if the photos clearly say so.
      for (let g = 0; g < this.groups; g++) { const c = this.cams.find((q, i) => q && this.group[i] === g), i = this.group.indexOf(g); if (!c) { A[g * 2 * n + g * 2] += 1; A[(g * 2 + 1) * n + g * 2 + 1] += 1; continue; } const wf = few * 2, wk = few * 0.5; A[g * 2 * n + g * 2] += wf; b[g * 2] -= (wf * (c.f - this.f0[g])) / L[i]; A[(g * 2 + 1) * n + g * 2 + 1] += wk; b[g * 2 + 1] -= wk * c.k; }
      let done = true;
      for (let q = 0; q < 6; q++) {
        const M = A.slice(), y = b.slice(), inv: Float64Array[] = [];
        for (let i = 0; i < n; i++) M[i * n + i] = M[i * n + i] * (1 + lam) + 1e-9;
        for (const { V, r, W, ids } of blocks) {
          const [a, B, c, , d, e] = V, a1 = a * (1 + lam) + 1e-12, d1 = d * (1 + lam) + 1e-12, f1 = V[8] * (1 + lam) + 1e-12, D = a1 * (d1 * f1 - e * e) - B * (B * f1 - e * c) + c * (B * e - d1 * c), I = Float64Array.of((d1 * f1 - e * e) / D, (c * e - B * f1) / D, (B * e - c * d1) / D, 0, (a1 * f1 - c * c) / D, (B * c - a1 * e) / D, 0, 0, (a1 * d1 - B * B) / D); I[3] = I[1]; I[6] = I[2]; I[7] = I[5]; inv.push(I);
          for (let i = 0; i < ids.length; i++) {
            const w0 = W[i * 3], w1 = W[i * 3 + 1], w2 = W[i * 3 + 2], p0 = w0 * I[0] + w1 * I[3] + w2 * I[6], p1 = w0 * I[1] + w1 * I[4] + w2 * I[7], p2 = w0 * I[2] + w1 * I[5] + w2 * I[8], gi = ids[i], R = gi * n;
            y[gi] -= p0 * r[0] + p1 * r[1] + p2 * r[2]; for (let j = 0; j < ids.length; j++) if (ids[j] <= gi) M[R + ids[j]] -= p0 * W[j * 3] + p1 * W[j * 3 + 1] + p2 * W[j * 3 + 2];
          }
        }
        const s = cholesky(M, y, n);
        if (s) {
          const cams = this.cams.slice(), pts = this.pts.slice();
          on.forEach((i, m) => { const c = cams[i]!, o = G + m * 6, g = this.group[i] * 2; cams[i] = { ...c, f: c.f + s[g] * L[i], k: c.k + s[g + 1], R: mul(spin([s[o], s[o + 1], s[o + 2]]), c.R), t: c.t.map((v, a) => v + s[o + 3 + a]) }; });
          use.forEach(({ k }, u) => { const { r, W, ids } = blocks[u], I = inv[u], e = [r[0], r[1], r[2]]; for (let i = 0; i < ids.length; i++) for (let a = 0; a < 3; a++) e[a] -= W[i * 3 + a] * s[ids[i]]; pts[k] = turn(I as unknown as number[], e).map((v, a) => v + this.pts[k]![a]); });
          const now = sum(cams, pts); if (now < cost) { done = 1 - now / cost < 1e-4; cost = now; this.cams = cams; this.pts = pts; lam = Math.max(1e-9, lam / 6); break; }
        }
        lam *= 8;
      }
      if (done) break;
    }
    // Keep the numbers near one: only the shape matters, not its size.
    const C = on.map((i) => centre(this.cams[i]!)), mid = [0, 1, 2].map((a) => C.reduce((s, c) => s + c[a], 0) / C.length), size = Math.max(1e-9, C.reduce((s, c) => s + Math.hypot(...c.map((v, a) => v - mid[a])), 0) / C.length);
    this.cams = this.cams.map((c) => { if (!c) return c; const m = turn(c.R, mid); return { ...c, t: c.t.map((v, a) => (v + m[a]) / size) }; }); this.pts = this.pts.map((p) => p && p.map((v, a) => (v - mid[a]) / size));
    return Math.sqrt(cost / few);
  }
}

/** Recover where every frame of a recording was taken from what the frames have in common. Each one overlaps with the next. */
export function solveMotion(frames: Frame[], progress: (step: 'compare' | 'place', f: number, note?: string) => void = () => {}): Motion {
  const N = frames.length, names = [...new Set(frames.map((f) => f.group))], group = frames.map((f) => names.indexOf(f.group)), rnd = dice(3);
  // Compare all pairs quickly, then the promising ones in full.
  const near: { i: number; j: number; c: number }[] = []; for (let i = 0; i < N; i++) { progress('compare', 0.6 * (1 - ((N - i) * (N - i - 1)) / (N * (N - 1))), `picture ${i + 1} of ${N}`); for (let j = i + 1; j < N; j++) near.push({ i, j, c: match(frames[i].feats, frames[j].feats, 450, 0.85).length / 2 }); }
  const want = new Set<string>(); for (let i = 0; i < N; i++) near.filter((p) => p.i === i || p.j === i).sort((a, b) => b.c - a.c).slice(0, 7).forEach((p) => want.add(`${p.i},${p.j}`));
  for (let i = 0; i < N; i++) for (let j = i + 1; j < Math.min(N, i + 5); j++) want.add(`${i},${j}`);
  const pairs = near.filter((p) => want.has(`${p.i},${p.j}`)).map((p, q) => { if (q % 6 === 0) progress('compare', 0.6 + (0.4 * q) / want.size, 'a closer look at the best matches'); return { ...p, m: match(frames[p.i].feats, frames[p.j].feats) }; });
  const tryWith = (guess: number): Motion => {
    const f0 = names.map((_, g) => { const s = frames[group.indexOf(g)]; return guess * Math.max(s.w, s.h); }), dir = (i: number, f: number): V3 => { const s = frames[i], q = f0[group[i]]; return [(s.feats.x[f] - s.w / 2) / q, (s.feats.y[f] - s.h / 2) / q, 1]; };
    const links = pairs.flatMap((p, q) => {
      if (q % 10 === 0) progress('place', (0.15 * q) / pairs.length, 'lining up neighbouring pictures');
      const a: V3[] = [], b: V3[] = []; for (let q = 0; q < p.m.length; q += 2) { a.push(dir(p.i, p.m[q])); b.push(dir(p.j, p.m[q + 1])); }
      const r = relative(a, b, 2.5 / Math.min(f0[group[p.i]], f0[group[p.j]]), rnd); return r && r.ok.length >= 18 && r.ok.length > a.length * 0.25 ? [{ i: p.i, j: p.j, ...r, a, b, m: p.m }] : [];
    });
    // Join pairs into tracks: one real spot followed through many photos.
    const up = new Map<number, number>(), K = 1e5, find = (x: number): number => { let r = x; while (up.has(r) && up.get(r) !== r) r = up.get(r)!; while (up.has(x) && up.get(x) !== r) { const n = up.get(x)!; up.set(x, r); x = n; } return r; };
    for (const l of links) for (const q of l.ok) { const x = l.i * K + l.m[q * 2], y = l.j * K + l.m[q * 2 + 1]; if (!up.has(x)) up.set(x, x); if (!up.has(y)) up.set(y, y); up.set(find(x), find(y)); }
    const sets = new Map<number, [number, number][]>(); for (const x of up.keys()) { const r = find(x), s = sets.get(r); const o: [number, number] = [Math.floor(x / K), x % K]; if (s) s.push(o); else sets.set(r, [o]); }
    const tracks = [...sets.values()].filter((t) => new Set(t.map(([c]) => c)).size === t.length);
    let best: Motion = { cams: frames.map(() => null), spots: [], error: Infinity };
    const starts = links.map((l) => ({ l, s: l.ok.length * Math.min(1, l.angle / 0.14) })).sort((a, b) => b.s - a.s).slice(0, 4), worth = (m: Motion) => m.cams.filter(Boolean).length - Math.min(3, m.error);
    for (const { l } of starts) {
      const w = new World(frames, tracks.map((t) => t.slice()), f0, group); w.cams[l.i] = w.camera(l.i, [1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0]); w.cams[l.j] = w.camera(l.j, l.R, l.t.slice());
      w.fill(5); w.adjust(8); w.clean(6); const failed = new Map<number, number>();
      for (;;) {
        const open = frames.map((_, i) => i).filter((i) => !w.cams[i] && (failed.get(i) ?? 0) < 3); if (!open.length) break;
        const count = new Map<number, number>(open.map((i) => [i, 0])); w.tracks.forEach((t, k) => { if (w.pts[k]) for (const [c] of t) if (count.has(c)) count.set(c, count.get(c)! + 1); });
        const i = open.sort((a, b) => count.get(b)! / (1 + 3 * (failed.get(b) ?? 0)) - count.get(a)! / (1 + 3 * (failed.get(a) ?? 0)))[0];
        if (!w.place(i, 8)) { failed.set(i, (failed.get(i) ?? 0) + 1); continue; }
        const have = w.cams.filter(Boolean).length; w.fill(4); if (have < 7 || have % 3 === 0) { w.adjust(4); w.clean(5); } progress('place', 0.15 + (0.35 * have) / N, `${have} of ${N} placed`);
      }
      w.adjust(8); w.clean(4); for (let i = 0; i < N; i++) if (!w.cams[i] && w.cams.filter(Boolean).length > N * 0.4) w.rescue(i, 8);
      w.smooth();
      let error = 0; for (const [s, reach] of [[3.5, 14], [2.5, 6], [2, 4]]) { progress('place', reach === 14 ? 0.5 : reach === 6 ? 0.68 : 0.84, 'fine-tuning'); w.gather(reach); w.fill(s); error = w.adjust(8, 1); w.clean(s); } error = w.adjust(10, 1); const out = w.odd(); for (const i of out) w.cams[i] = null; if (out.length) error = w.adjust(6, 1);
      const spots = w.tracks.flatMap((t, k) => (w.pts[k] ? [{ p: w.pts[k]!, seen: t.filter(([c]) => w.cams[c]) }] : []));
      // A photo that hangs on to the rest by a thread is more likely wrong than right.
      const cams = w.cams.map((c, i) => (c && spots.reduce((n, s) => n + (s.seen.some(([q]) => q === i) ? 1 : 0), 0) >= 15 ? c : null)), m = { cams, spots, error };
      if (worth(m) > worth(best)) best = m; if (cams.filter(Boolean).length >= N * 0.93 && error < 1.2) break;
    }
    return best;
  };
  let best = tryWith(0.76); const share = (m: Motion) => m.cams.filter(Boolean).length / N;
  for (const g of [1, 0.6]) { if (share(best) >= 0.85 && best.error < 1.3) break; const m = tryWith(g); if (share(m) > share(best) + 0.01 || (share(m) >= share(best) && m.error < best.error)) best = m; }
  progress('place', 1); return best;
}
