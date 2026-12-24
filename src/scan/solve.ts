import { cornersOf } from './mat.ts';

/** Pinhole camera: rotation (row major) and position of the world in the camera, focal length in pixels, one lens term. */
export interface Camera { R: number[]; t: number[]; f: number; k: number; cx: number; cy: number }
export interface Shot { w: number; h: number; group: string; marks: { id: number; corners: [number, number][] }[] }

export function project(c: Camera, x: number, y: number, z: number): [number, number, number] {
  const { R, t } = c, X = R[0] * x + R[1] * y + R[2] * z + t[0], Y = R[3] * x + R[4] * y + R[5] * z + t[1], Z = R[6] * x + R[7] * y + R[8] * z + t[2];
  const a = X / Z, b = Y / Z, d = 1 + c.k * (a * a + b * b);
  return [c.cx + c.f * a * d, c.cy + c.f * b * d, Z];
}
export const centre = (c: Camera): number[] => [0, 1, 2].map((i) => -(c.R[i] * c.t[0] + c.R[i + 3] * c.t[1] + c.R[i + 6] * c.t[2]));
/** Direction of a pixel in the world (not normalised). */
export function ray(c: Camera, u: number, v: number): number[] {
  const p = (u - c.cx) / c.f, q = (v - c.cy) / c.f; let a = p, b = q;
  for (let i = 0; i < 4; i++) { const d = 1 + c.k * (a * a + b * b); a = p / d; b = q / d; }
  const { R } = c; return [0, 1, 2].map((i) => R[i] * a + R[i + 3] * b + R[i + 6]);
}

/** Solve A x = b for a symmetric positive matrix. */
function cholesky(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  for (let j = 0; j < n; j++) {
    let d = A[j * n + j]; for (let k = 0; k < j; k++) d -= A[j * n + k] ** 2;
    if (d <= 0) return null; const s = Math.sqrt(d); A[j * n + j] = s;
    for (let i = j + 1; i < n; i++) { let v = A[i * n + j]; for (let k = 0; k < j; k++) v -= A[i * n + k] * A[j * n + k]; A[i * n + j] = v / s; }
  }
  const x = b.slice();
  for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= A[i * n + k] * x[k]; x[i] /= A[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= A[k * n + i] * x[k]; x[i] /= A[i * n + i]; }
  return x;
}

/** Plane to image mapping from matching points (normalised least squares). */
function homography(src: [number, number][], dst: [number, number][]): number[] | null {
  const A = new Float64Array(64), b = new Float64Array(8);
  const add = (r: number[], v: number) => { for (let i = 0; i < 8; i++) { b[i] += r[i] * v; for (let j = 0; j < 8; j++) A[i * 8 + j] += r[i] * r[j]; } };
  src.forEach(([x, y], i) => { const [u, v] = dst[i]; add([x, y, 1, 0, 0, 0, -u * x, -u * y], u); add([0, 0, 0, x, y, 1, -v * x, -v * y], v); });
  for (let i = 0; i < 8; i++) A[i * 8 + i] += 1e-10;
  const h = cholesky(A, b, 8); return h ? [...h, 1] : null;
}

const mul = (a: number[], b: number[]) => a.map((_, i) => { const r = (i / 3) | 0, c = i % 3; return a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]; });
function spin(w: number[]): number[] {
  const a = Math.hypot(...w); if (a < 1e-12) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const [x, y, z] = w.map((v) => v / a), s = Math.sin(a), c = Math.cos(a), k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
}

const world = (s: Shot) => s.marks.flatMap((m) => cornersOf(m.id)), image = (s: Shot) => s.marks.flatMap((m) => m.corners);

/** Start position of a camera from what it sees of the sheet. */
function start(H: number[], f: number, cx: number, cy: number): Camera | null {
  const col = (j: number) => [H[j] / f, H[j + 3] / f, H[j + 6]];
  let a = col(0), b = col(1), t = col(2);
  const s = 2 / (Math.hypot(...a) + Math.hypot(...b)) * (t[2] < 0 ? -1 : 1);
  a = a.map((v) => v * s); b = b.map((v) => v * s); t = t.map((v) => v * s);
  // Nearest true rotation: symmetric fix of the two axes (x and z), y completes them.
  const e = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let x = a.map((v, i) => v - (e / 2) * b[i]), z = b.map((v, i) => v - (e / 2) * a[i]);
  x = x.map((v) => v / Math.hypot(...x)); z = z.map((v) => v / Math.hypot(...z));
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const c: Camera = { R: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], t, f, k: 0, cx, cy };
  return centre(c)[1] > 0 ? c : null;
}

/** All cameras at once: each photo gets its position, photos from the same lens share the lens. */
export function solveCameras(shots: Shot[]): { cams: (Camera | null)[]; error: number[] } {
  let now = adjust(shots), use = shots;
  // Markers partly hidden by the object give wrong corners: leave the odd ones out and solve again.
  for (let round = 0; round < 3; round++) {
    const off = use.map((s, i) => s.marks.map((m) => { const c = now.cams[i]; return c ? Math.max(...cornersOf(m.id).map(([x, z], j) => { const [u, v] = project(c, x, 0, z); return Math.hypot(u - m.corners[j][0], v - m.corners[j][1]); })) : 0; }));
    const all = off.flat().sort((a, b) => a - b), limit = Math.max(1, (all[all.length >> 1] ?? 0) * 3.5); let dropped = false;
    use = use.map((s, i) => {
      // The worst ones pull the others off, so drop at most a quarter at a time.
      const bad = s.marks.map((_, j) => j).filter((j) => off[i][j] > limit).sort((a, b) => off[i][b] - off[i][a]).slice(0, Math.min(Math.ceil(s.marks.length / 4), s.marks.length - 4));
      if (bad.length) dropped = true; return bad.length ? { ...s, marks: s.marks.filter((_, j) => !bad.includes(j)) } : s;
    });
    if (!dropped) break; now = adjust(use);
  }
  return now;
}
function adjust(shots: Shot[]): { cams: (Camera | null)[]; error: number[] } {
  const groups = [...new Set(shots.map((s) => s.group))], g = shots.map((s) => groups.indexOf(s.group));
  const Hs = shots.map((s) => homography(world(s), image(s).map(([u, v]) => [u - s.w / 2, v - s.h / 2])));
  const fs = groups.map((_, k) => {
    let ab = 0, aa = 0, long = 1000;
    shots.forEach((s, i) => {
      if (g[i] !== k || !Hs[i]) return; long = Math.max(s.w, s.h);
      const H = Hs[i]!, L = long, h = [H[0] / L, H[1] / L, H[3] / L, H[4] / L, H[6], H[7]], n = Math.hypot(...h) ** 2;
      const A1 = (h[0] * h[1] + h[2] * h[3]) / n, B1 = (h[4] * h[5]) / n, A2 = (h[0] ** 2 + h[2] ** 2 - h[1] ** 2 - h[3] ** 2) / n / 2, B2 = (h[4] ** 2 - h[5] ** 2) / n / 2;
      ab += A1 * B1 + A2 * B2; aa += A1 * A1 + A2 * A2;
    });
    const q = -ab / aa, f = q > 0 ? 1 / Math.sqrt(q) : 0;
    return (f > 0.45 && f < 4 ? f : 0.8) * long;
  });
  const cams = shots.map((s, i) => (Hs[i] ? start(Hs[i]!, fs[g[i]], s.w / 2, s.h / 2) : null)), ks = groups.map(() => 0);
  const G = groups.length * 2, idx = cams.map((c, i) => (c ? i : -1)).filter((i) => i >= 0), n = G + idx.length * 6;
  const W = shots.map(world), I = shots.map(image);
  const cost = (cs: (Camera | null)[]) => { let e = 0; for (const i of idx) W[i].forEach(([x, z], j) => { const [u, v] = project(cs[i]!, x, 0, z), r = Math.hypot(u - I[i][j][0], v - I[i][j][1]); e += r < 2 ? r * r : 4 * r - 4; }); return e; };
  let lam = 1e-3, best = cost(cams);
  for (let it = 0; it < 40 && idx.length; it++) {
    const A = new Float64Array(n * n), b = new Float64Array(n);
    idx.forEach((i, m) => {
      const c = cams[i]!, L = Math.max(shots[i].w, shots[i].h), eps = 1e-5;
      const tries: [number, Camera, number][] = [[g[i] * 2, { ...c, f: c.f + L * eps }, eps], [g[i] * 2 + 1, { ...c, k: c.k + eps }, eps]];
      for (let a = 0; a < 3; a++) { const w = [0, 0, 0]; w[a] = eps; tries.push([G + m * 6 + a, { ...c, R: mul(spin(w), c.R) }, eps]); }
      for (let a = 0; a < 3; a++) { const t = c.t.slice(); t[a] += eps * 100; tries.push([G + m * 6 + 3 + a, { ...c, t }, eps * 100]); }
      W[i].forEach(([x, z], j) => {
        const p = project(c, x, 0, z), du = I[i][j][0] - p[0], dv = I[i][j][1] - p[1], r = Math.hypot(du, dv), w = r < 2 ? 1 : 2 / r;
        const J = tries.map(([, q, e]) => { const s = project(q, x, 0, z); return [(s[0] - p[0]) / e, (s[1] - p[1]) / e]; });
        for (let a = 0; a < 8; a++) { const pa = tries[a][0]; b[pa] += w * (J[a][0] * du + J[a][1] * dv); for (let q = 0; q < 8; q++) A[pa * n + tries[q][0]] += w * (J[a][0] * J[q][0] + J[a][1] * J[q][1]); }
      });
    });
    groups.forEach((_, k) => { A[(k * 2 + 1) * n + k * 2 + 1] += 40; b[k * 2 + 1] -= 40 * ks[k]; }); // keep the lens term modest
    let moved = false;
    for (let q = 0; q < 6; q++) {
      const M = A.slice(); for (let i = 0; i < n; i++) M[i * n + i] *= 1 + lam;
      const d = cholesky(M, b, n);
      if (d) {
        const next = cams.slice();
        idx.forEach((i, m) => { const c = cams[i]!, L = Math.max(shots[i].w, shots[i].h), o = G + m * 6; next[i] = { ...c, f: c.f + d[g[i] * 2] * L, k: c.k + d[g[i] * 2 + 1], R: mul(spin([d[o], d[o + 1], d[o + 2]]), c.R), t: c.t.map((v, a) => v + d[o + 3 + a]) }; });
        const e = cost(next);
        if (e < best) { const gain = 1 - e / best; best = e; next.forEach((c, i) => { cams[i] = c; if (c) ks[g[i]] = c.k; }); lam = Math.max(1e-9, lam / 5); moved = gain > 1e-7; break; }
      }
      lam *= 6;
    }
    if (!moved) break;
  }
  const error = cams.map((c, i) => (c ? Math.sqrt(W[i].reduce((s, [x, z], j) => { const [u, v] = project(c, x, 0, z); return s + (u - I[i][j][0]) ** 2 + (v - I[i][j][1]) ** 2; }, 0) / W[i].length) : Infinity));
  return { cams, error };
}

/** The same camera for a resized copy of its photo. */
export const resized = (c: Camera, f: number): Camera => ({ ...c, f: c.f * f, cx: c.cx * f, cy: c.cy * f });
