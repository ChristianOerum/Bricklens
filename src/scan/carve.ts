import type { SoupMesh } from '../engine/types.ts';
import { ROOM, type Room } from './room.ts';
import { centre, project, type Camera } from './solve.ts';
import { beyond, edges } from './mask.ts';
import type { Pixels } from './pixels.ts';

export interface View { cam: Camera; w: number; h: number; mask: Uint8Array; photo: Pixels }
interface Volume { nx: number; ny: number; nz: number; s: number; o: number[]; full: Uint8Array }

/** Keep the points that fall inside the outline in (almost) every photo. */
function carve(views: View[], lo: number[], hi: number[], s: number, progress: (f: number) => void, doubt: Uint8Array, loose = 0.6): Volume {
  const nx = Math.max(1, Math.ceil((hi[0] - lo[0]) / s)), ny = Math.max(1, Math.ceil((hi[1] - lo[1]) / s)), nz = Math.max(1, Math.ceil((hi[2] - lo[2]) / s));
  const full = new Uint8Array(nx * ny * nz);
  const sure = views.filter((_, i) => !doubt[i]), rest = views.filter((_, i) => doubt[i]), order = [...sure, ...rest], side = order.map((v) => edges(v.mask, v.w, v.h)), slack = rest.length ? Math.ceil(rest.length * loose) : 0;
  for (let j = 0; j < ny; j++) {
    const y = lo[1] + (j + 0.5) * s;
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      const x = lo[0] + (i + 0.5) * s, z = lo[2] + (k + 0.5) * s; let out = 0, seen = 0;
      for (let n = 0; n < order.length; n++) {
        const v = order[n];
        const { R, t, f, k: kk, cx, cy } = v.cam, Z = R[6] * x + R[7] * y + R[8] * z + t[2]; if (Z < 1) continue;
        const a = (R[0] * x + R[1] * y + R[2] * z + t[0]) / Z, b = (R[3] * x + R[4] * y + R[5] * z + t[1]) / Z, d = f * (1 + kk * (a * a + b * b));
        const u = Math.floor(cx + a * d), w = Math.floor(cy + b * d); if (u < 0 || w < 0 || u >= v.w || w >= v.h) { if (beyond(u, w, v.w, v.h, side[n])) { out += n < sure.length ? 1000 : 1; if (out > slack) break; } continue; }
        seen++; if (!v.mask[u + w * v.w]) { out += n < sure.length ? 1000 : 1; if (out > slack) break; }
      }
      if (out <= slack && seen >= Math.max(3, views.length * 0.3)) full[i + k * nx + j * nx * nz] = 1;
    }
    progress((j + 1) / ny);
  }
  return { nx, ny, nz, s, o: lo, full };
}

/** Rough shape most photos agree on: spots (as x, y, z, step) plus which photos leave each one out. */
function rough(views: View[], s: number, allow: number, room: Room): { p: number[][]; bad: number[][] } {
  const nx = Math.ceil((2 * room.halfW) / s), ny = Math.ceil(room.height / s), nz = Math.ceil((2 * room.halfD) / s), p: number[][] = [], miss: number[][] = [], side = views.map((v) => edges(v.mask, v.w, v.h));
  for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const at = [-room.halfW + (i + 0.5) * s, (j + 0.5) * s, -room.halfD + (k + 0.5) * s], bad: number[] = []; let seen = 0;
    for (let q = 0; q < views.length && bad.length <= allow; q++) { const v = views[q], [u, w, z] = project(v.cam, at[0], at[1], at[2]), x = Math.floor(u), y = Math.floor(w); if (z < 1) continue; if (x < 0 || y < 0 || x >= v.w || y >= v.h) { if (beyond(x, y, v.w, v.h, side[q])) bad.push(q); continue; } seen++; if (!v.mask[x + y * v.w]) bad.push(q); }
    if (bad.length <= allow && seen >= Math.max(3, views.length * 0.3)) { p.push(at); miss.push(bad); }
  }
  return { p, bad: miss };
}
/**
 * Photos whose outline misses part of the object according to the others: 1 = doubtful.
 * Doubtful photos no longer decide on their own that a spot is empty.
 */
export function suspects(views: View[], hints = expected(views)): Uint8Array {
  const share = views.map((v, i) => { let all = 0, miss = 0; for (let q = 0; q < v.mask.length; q++) if (hints[i][q]) { all++; if (!v.mask[q]) miss++; } return all ? miss / all : 1; });
  const usual = share.slice().sort((a, b) => a - b)[views.length >> 1] ?? 0;
  return Uint8Array.from(share, (m) => (views.length >= 6 && m > usual * 2 + 0.06 ? 1 : 0));
}
/** For each photo, where the other photos say the object should be. */
export function expected(views: View[], room = ROOM): Uint8Array[] {
  const s = Math.max(3, room.halfW / 40), n = views.length; if (n < 6) return views.map((v) => new Uint8Array(v.w * v.h));
  const { p, bad } = rough(views, s, Math.max(1, Math.round(n * 0.15)), room);
  return views.map((v, q) => {
    const m = new Uint8Array(v.w * v.h);
    p.forEach((at, i) => {
      // Spots left out by other photos as well are too uncertain to argue with this one.
      if (bad[i].length > 1 + (bad[i].includes(q) ? 1 : 0)) return;
      const [u, w, z] = project(v.cam, at[0], at[1], at[2]); if (z < 1) return; const r = (v.cam.f * s) / z / 2;
      for (let y = Math.max(0, Math.floor(w - r)); y <= Math.min(v.h - 1, w + r); y++) for (let x = Math.max(0, Math.floor(u - r)); x <= Math.min(v.w - 1, u + r); x++) m[x + y * v.w] = 1;
    });
    return m;
  });
}

export function buildShape(views: View[], detail = 120, progress: (step: 'carve' | 'colour', f: number) => void = () => {}, doubt = suspects(views), room = ROOM): SoupMesh {
  const lo = [-room.halfW, 0, -room.halfD], hi = [room.halfW, room.height, room.halfD], c = Math.max(3.2, room.halfW / 40);
  let loose = 0.6, block = carve(views, lo, hi, c, (f) => progress('carve', f * 0.2), doubt);
  // One wrong outline that nobody noticed can carve everything away. Then let all of them vote, and none decide alone.
  for (const l of [0.12, 0.25, 0.4]) if (!block.full.includes(1)) { loose = l; doubt = new Uint8Array(views.length).fill(1); block = carve(views, lo, hi, c, () => {}, doubt, loose); }
  const a = [1e9, 1e9, 1e9], b = [-1, -1, -1];
  for (let j = 0, q = 0; j < block.ny; j++) for (let k = 0; k < block.nz; k++) for (let i = 0; i < block.nx; i++, q++) if (block.full[q]) [i, j, k].forEach((v, x) => { a[x] = Math.min(a[x], v); b[x] = Math.max(b[x], v); });
  if (b[0] < 0) throw new Error('No shape was left after combining the pictures. Check the outlines: each should cover the whole object.');
  const L = a.map((v, x) => Math.max(lo[x], lo[x] + (v - 1.5) * c)), H = b.map((v, x) => Math.min(hi[x], lo[x] + (v + 2.5) * c)), s = Math.max(0.35, Math.max(...H.map((v, x) => v - L[x])) / detail);
  const v = carve(views, L, H, s, (f) => progress('carve', 0.2 + f * 0.8), doubt, loose);
  round(v, views); largest(v);
  return skin(v, views, (f) => progress('colour', f));
}

/** How far around the object the pictures reach, in degrees, and the middle of the part that is missing. */
export function reach(cams: Camera[]): { around: number; gap: number } {
  const a = cams.map((c) => { const [x, , z] = centre(c); return (Math.atan2(x, z) * 180) / Math.PI; }).sort((p, q) => p - q); let most = 0, gap = 0; a.forEach((v, i) => { const d = i + 1 < a.length ? a[i + 1] - v : a[0] + 360 - v; if (d > most) { most = d; gap = v + d / 2; } }); return { around: 360 - most, gap };
}
/**
 * With less than half a round nothing shows how deep the object is, and outlines alone leave a long wedge.
 * Every layer is rounded off there: its unseen front and back bulge as much as the edges that were seen next to them.
 */
function round(v: Volume, views: View[]) {
  const { around, gap } = reach(views.map((w) => w.cam)), open = 180 - around; if (open < 20) return; const { nx, ny, nz, full } = v, STEPS = Math.ceil(open / 6);
  // Edges are seen from the side, so what is missing faces towards and away from the middle of the walk.
  const way = (deg: number) => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)], normals = [gap, gap + 180].map((m) => Array.from({ length: STEPS + 1 }, (_, i) => way(m - open / 2 + (open * i) / STEPS))), back = way(gap), left = way(gap + 90), lean = Math.cos((open * Math.PI) / 360);
  for (let j = 0; j < ny; j++) {
    const cells: number[] = []; for (let q = j * nx * nz; q < (j + 1) * nx * nz; q++) if (full[q]) cells.push(q); if (!cells.length) continue;
    const far = ([a, b]: number[]) => cells.reduce((m, q) => Math.max(m, (q % nx) * a + Math.floor((q % (nx * nz)) / nx) * b), -1e9), ends = normals.map((n) => [far(n[0]), far(n[STEPS])]);
    // The middle of the layer follows from edges that were really seen. The filled part itself reaches too far back: from above, the object hides what is behind it.
    const deep = (ends[0][0] + ends[0][1] - ends[1][0] - ends[1][1]) / 4 / lean, side = (far(left) - far(left.map((v) => -v))) / 2, x = back[0] * deep + left[0] * side, z = back[1] * deep + left[1] * side, bulge = ends.map((e, s) => [e[0] - x * normals[s][0][0] - z * normals[s][0][1], e[1] - x * normals[s][STEPS][0] - z * normals[s][STEPS][1]]);
    for (const q of cells) { const a = (q % nx) - x, b = Math.floor((q % (nx * nz)) / nx) - z; if (normals.some((n, s) => n.some(([u, w], i) => a * u + b * w > bulge[s][0] + ((bulge[s][1] - bulge[s][0]) * i) / STEPS + 0.5))) full[q] = 0; }
  }
}
function largest(v: Volume) {
  const { nx, ny, nz, full } = v, L = nx * nz, id = new Int32Array(full.length), size = [0], st: number[] = [];
  for (let q = 0; q < full.length; q++) if (full[q] && !id[q]) {
    const k = size.length; let n = 0; id[q] = k; st.push(q);
    while (st.length) { const c = st.pop()!, x = c % nx, z = ((c % L) / nx) | 0, y = (c / L) | 0; n++; const go = (d: number) => { if (full[d] && !id[d]) { id[d] = k; st.push(d); } }; if (x) go(c - 1); if (x < nx - 1) go(c + 1); if (z) go(c - nx); if (z < nz - 1) go(c + nx); if (y) go(c - L); if (y < ny - 1) go(c + L); }
    size.push(n);
  }
  const best = size.indexOf(Math.max(...size)); for (let q = 0; q < full.length; q++) if (id[q] !== best) full[q] = 0;
}

/** Smooth surface around the filled points, coloured from the photos that see each spot best. */
function skin(v: Volume, views: View[], progress: (f: number) => void): SoupMesh {
  // Pad by one so the surface closes, then blur lightly for a smooth skin.
  const X = v.nx + 2, Y = v.ny + 2, Z = v.nz + 2, P = X * Z; let d = new Float32Array(X * Y * Z);
  for (let j = 0, q = 0; j < v.ny; j++) for (let k = 0; k < v.nz; k++) for (let i = 0; i < v.nx; i++, q++) d[i + 1 + (k + 1) * X + (j + 1) * P] = v.full[q];
  for (const st of [1, X, P]) { const e = d.slice(); for (let q = st; q < d.length - st; q++) e[q] = d[q - st] * 0.25 + d[q] * 0.5 + d[q + st] * 0.25; d = e; }
  // Keep the underside flat on the table.
  const verts: number[] = [], at = new Int32Array(d.length).fill(-1);
  for (let j = 0; j < Y - 1; j++) for (let k = 0; k < Z - 1; k++) for (let i = 0; i < X - 1; i++) {
    const q = i + k * X + j * P, c = [d[q], d[q + 1], d[q + X], d[q + X + 1], d[q + P], d[q + P + 1], d[q + P + X], d[q + P + X + 1]];
    let on = 0; for (const e of c) if (e > 0.5) on++; if (!on || on === 8) continue;
    let x = 0, y = 0, z = 0, n = 0;
    for (const [p, r] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) if (c[p] > 0.5 !== c[r] > 0.5) { const f = (0.5 - c[p]) / (c[r] - c[p]); x += (p & 1) + ((r & 1) - (p & 1)) * f; z += ((p >> 1) & 1) + (((r >> 1) & 1) - ((p >> 1) & 1)) * f; y += (p >> 2) + ((r >> 2) - (p >> 2)) * f; n++; }
    at[q] = verts.length / 3; verts.push(v.o[0] + (i + x / n - 0.5) * v.s, Math.max(0, v.o[1] + (j + y / n - 0.5) * v.s), v.o[2] + (k + z / n - 0.5) * v.s);
  }
  const quads: number[] = [];
  for (let j = 1; j < Y - 1; j++) for (let k = 1; k < Z - 1; k++) for (let i = 1; i < X - 1; i++) {
    const q = i + k * X + j * P, a = d[q] > 0.5;
    for (const [st, u, w] of [[1, X, P], [P, 1, X], [X, P, 1]]) if (a !== d[q + st] > 0.5) { const f = [at[q], at[q - u], at[q - u - w], at[q - w]]; if (f.some((e) => e < 0)) continue; quads.push(...(a ? [f[0], f[3], f[2], f[1]] : [f[0], f[1], f[2], f[3]])); }
  }
  const N = verts.length / 3, normal = new Float32Array(verts.length);
  for (let q = 0; q < quads.length; q += 4) {
    const [p0, p1, p2] = [quads[q], quads[q + 1], quads[q + 2]].map((e) => [verts[e * 3], verts[e * 3 + 1], verts[e * 3 + 2]]), e = p1.map((g, i) => g - p0[i]), f = p2.map((g, i) => g - p0[i]);
    const m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; for (let r = 0; r < 4; r++) for (let i = 0; i < 3; i++) normal[quads[q + r] * 3 + i] += m[i];
  }
  const rgb = new Uint8Array(N * 3).fill(150), got = new Uint8Array(N), scores = views.map((w, i) => { const r = depthMap(w, verts, v.s); progress((0.4 * (i + 1)) / views.length); return r; });
  const C = views.map((w) => centre(w.cam));
  for (let i = 0; i < N; i++) {
    const p = [verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]], n = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]], nl = Math.hypot(...n) || 1, list: { s: number; c: number[] }[] = [];
    views.forEach((w, k) => {
      const e = C[k].map((g, a) => g - p[a]), el = Math.hypot(...e), face = (e[0] * n[0] + e[1] * n[1] + e[2] * n[2]) / (el * nl); if (face < 0.15) return;
      const [u, y, z] = project(w.cam, p[0], p[1], p[2]), x = Math.floor(u), yy = Math.floor(y); if (x < 2 || yy < 2 || x >= w.w - 2 || yy >= w.h - 2) return;
      const m = scores[k]; if (z > m.d[Math.floor(x / m.k) + Math.floor(yy / m.k) * m.w] + v.s * 3) return;
      // Stay away from the outline, where the backdrop bleeds in.
      let inside = 0; for (const [a, b] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) inside += w.mask[x + a + (yy + b) * w.w];
      const q = (x + yy * w.w) * 4, D = w.photo.data; list.push({ s: face * face * (0.15 + inside / 4), c: [D[q], D[q + 1], D[q + 2]] });
    });
    if (!list.length) continue;
    list.sort((a, b) => b.s - a.s); const top = list.slice(0, 5), mid = [0, 1, 2].map((a) => top.map((t) => t.c[a]).sort((g, h) => g - h)[top.length >> 1]);
    let r = 0, g = 0, b = 0, w = 0; for (const t of top) { const k = t.s / (1 + Math.hypot(t.c[0] - mid[0], t.c[1] - mid[1], t.c[2] - mid[2]) / 20); r += t.c[0] * k; g += t.c[1] * k; b += t.c[2] * k; w += k; }
    rgb.set([r / w, g / w, b / w], i * 3); got[i] = 1;
    if (i % 20000 === 0) progress(0.4 + (0.55 * i) / N);
  }
  evenLight(rgb, normal, got);
  // Spots no photo sees take the colour of their neighbours.
  for (let pass = 0; pass < 400; pass++) { let left = 0; for (let q = 0; q < quads.length; q += 4) for (let r = 0; r < 4; r++) { const a = quads[q + r], b = quads[q + ((r + 1) & 3)]; if (!got[a] && got[b]) { rgb.copyWithin(a * 3, b * 3, b * 3 + 3); got[a] = 1; } else if (!got[b] && got[a]) { rgb.copyWithin(b * 3, a * 3, a * 3 + 3); got[b] = 1; } else if (!got[a]) left++; } if (!left) break; }
  const T = quads.length / 2, pos = new Float32Array(T * 9), col = new Uint8Array(T * 9);
  for (let q = 0, t = 0; q < quads.length; q += 4) for (const f of [[0, 1, 2], [0, 2, 3]]) { f.forEach((r, i) => { const e = quads[q + r]; for (let a = 0; a < 3; a++) { pos[t * 9 + i * 3 + a] = verts[e * 3 + a]; col[t * 9 + i * 3 + a] = rgb[e * 3 + a]; } }); t++; }
  progress(1);
  return { pos, col, mat: new Uint16Array(T), mats: [{ color: [255, 255, 255] }] };
}

/**
 * Take the light direction out of the colours, so the shaded side of a yellow object still becomes yellow bricks.
 * Within patches of one tint, brightness should not depend on which way the surface faces.
 */
function evenLight(rgb: Uint8Array, normal: Float32Array, got: Uint8Array) {
  const N = got.length, step = Math.max(1, Math.floor(N / 8000)), P: { f: number[]; n: number[]; l: number; k: number }[] = [];
  for (let i = 0; i < N; i += step) if (got[i]) {
    const [r, g, b] = [rgb[i * 3] + 4, rgb[i * 3 + 1] + 4, rgb[i * 3 + 2] + 4], t = r + g + b, m = Math.hypot(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]) || 1;
    P.push({ f: [(r / t) * 9, (g / t) * 9], n: [normal[i * 3] / m, normal[i * 3 + 1] / m, normal[i * 3 + 2] / m], l: Math.log(t / 3), k: 0 });
  }
  if (P.length < 200) return;
  let s = [0, 0, 0]; const K = 8;
  for (let round = 0; round < 4; round++) {
    // Group by tint, and by brightness as far as the light found so far does not explain it.
    const feat = P.map((p) => [...p.f, (p.l - s[0] * p.n[0] - s[1] * p.n[1] - s[2] * p.n[2]) * (0.5 + round * 0.5)]), far = feat.map(() => Infinity), mid: number[][] = [feat[0]];
    while (mid.length < K) { const last = mid[mid.length - 1]; let at = 0; feat.forEach((f, i) => { far[i] = Math.min(far[i], Math.hypot(f[0] - last[0], f[1] - last[1], f[2] - last[2])); if (far[i] > far[at]) at = i; }); if (far[at] < 0.35) break; mid.push(feat[at]); }
    for (let it = 0; it < 6; it++) {
      const sum = mid.map(() => [0, 0, 0, 0]);
      feat.forEach((f, i) => { let b = 0, d = Infinity; mid.forEach((m, k) => { const e = Math.hypot(f[0] - m[0], f[1] - m[1], f[2] - m[2]); if (e < d) { d = e; b = k; } }); P[i].k = b; const q = sum[b]; q[0] += f[0]; q[1] += f[1]; q[2] += f[2]; q[3]++; });
      sum.forEach((q, k) => { if (q[3]) mid[k] = [q[0] / q[3], q[1] / q[3], q[2] / q[3]]; });
    }
    const mean = mid.map(() => [0, 0, 0, 0, 0]); for (const p of P) { const q = mean[p.k]; q[0] += p.n[0]; q[1] += p.n[1]; q[2] += p.n[2]; q[3] += p.l; q[4]++; }
    const A = [0, 0, 0, 0, 0, 0, 0, 0, 0], b = [0, 0, 0]; for (const i of [0, 4, 8]) A[i] = P.length * 0.02;
    for (const p of P) { const q = mean[p.k], v = [0, 1, 2].map((i) => p.n[i] - q[i] / q[4]), l = p.l - q[3] / q[4]; for (let i = 0; i < 3; i++) { b[i] += v[i] * l; for (let j = 0; j < 3; j++) A[i * 3 + j] += v[i] * v[j]; } }
    const det = (m: number[]) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]), D = det(A);
    s = [0, 1, 2].map((i) => det(A.map((q, j) => (j % 3 === i ? b[(j / 3) | 0] : q))) / D);
  }
  // Brightness as if every spot faced the light the way the table does.
  const S = Math.hypot(...s); if (S < 0.03) return; const f = Math.min(1, 0.45 / S); s = s.map((v) => v * f);
  for (let i = 0; i < N; i++) if (got[i]) {
    const m = Math.hypot(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]) || 1, g = Math.exp(Math.max(-0.35, Math.min(0.6, s[1] - (s[0] * normal[i * 3] + s[1] * normal[i * 3 + 1] + s[2] * normal[i * 3 + 2]) / m)));
    const top = Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]), k = Math.min(g, 255 / Math.max(1, top)); for (let a = 0; a < 3; a++) rgb[i * 3 + a] = rgb[i * 3 + a] * k;
  }
}

/** Coarse picture of how far away the surface is, to know what hides what. */
function depthMap(v: View, verts: number[], s: number) {
  const k = 4, w = Math.ceil(v.w / k), h = Math.ceil(v.h / k), d = new Float32Array(w * h).fill(1e9);
  for (let i = 0; i < verts.length; i += 3) {
    const [u, y, z] = project(v.cam, verts[i], verts[i + 1], verts[i + 2]); if (z < 1) continue;
    const r = Math.ceil(((v.cam.f * s) / z / k) * 0.8), a = Math.floor(u / k), b = Math.floor(y / k);
    for (let q = Math.max(0, b - r); q <= Math.min(h - 1, b + r); q++) for (let p = Math.max(0, a - r); p <= Math.min(w - 1, a + r); p++) if (z < d[p + q * w]) d[p + q * w] = z;
  }
  return { k, w, d };
}
