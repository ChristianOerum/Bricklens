import { SX, SY, SZ } from '../catalog/parts.ts';
import { emptyGrid, type CellGrid, type SoupMesh } from './types.ts';

/** Plate height over stud width: 3.2 mm / 8 mm. */
export const PLATE = 0.4;

export interface VoxelOptions {
  /** Longest side of the model in studs (height counts too). */
  size: number;
  /** Make parts thinner than a brick one brick thick instead of losing them. */
  keepThin: boolean;
  /** 1 = unchanged. */
  brightness: number;
  saturation: number;
}

export function bounds(pos: Float32Array) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) { const a = i % 3, v = pos[i]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
  return { lo, hi };
}

/**
 * Fill test. Rays run along all three axes through the fine grid; each ray counts
 * how many surfaces it is inside of. Rays that leave through a hole do not add up,
 * so they are ignored and the other directions decide.
 */
export function voxelize(mesh: SoupMesh, o: VoxelOptions, progress: (f: number) => void = () => {}): CellGrid {
  const { lo, hi } = bounds(mesh.pos);
  const ext = [0, 1, 2].map((a) => Math.max(hi[a] - lo[a], 1e-9));
  const scale = o.size / Math.max(...ext); // studs per unit
  const W = Math.max(1, Math.ceil(ext[0] * scale - 0.02)), D = Math.max(1, Math.ceil(ext[2] * scale - 0.02));
  const H = Math.max(1, Math.ceil((ext[1] * scale) / PLATE - 0.02));
  const g = emptyGrid(W, D, H);
  const nx = W * SX, ny = H * SY, nz = D * SZ;
  const k = [scale * SX, (scale / PLATE) * SY, scale * SZ];
  // Centre the model sideways, stand it on the ground.
  const off = [(nx - ext[0] * k[0]) / 2, 0, (nz - ext[2] * k[2]) / 2];
  const T = mesh.pos.length / 9;
  const P = new Float32Array(mesh.pos.length);
  for (let i = 0; i < P.length; i++) { const a = i % 3; P[i] = (mesh.pos[i] - lo[a]) * k[a] + off[a]; }

  const votes = new Int8Array(nx * ny * nz);
  const dims = [nx, ny, nz], stride = [1, nx * nz, nx];
  // Order of storage: x fastest, then z, then y.
  for (let axis = 0; axis < 3; axis++) {
    castAxis(P, T, axis, dims, stride, votes);
    progress(0.15 + axis * 0.15);
  }
  const SMP = SX * SZ;
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
    let i = y * nx * nz + z * nx;
    for (let x = 0; x < nx; x++, i++) if (votes[i] > 0) {
      const c = (x / SX | 0) + (z / SZ | 0) * W + (y / SY | 0) * W * D;
      g.bits[c] |= 1 << ((x % SX) + (z % SZ) * SX + (y % SY) * SMP);
    }
  }
  for (let i = 0; i < g.bits.length; i++) g.bits[i] >>>= 0;
  progress(0.6);
  paint(mesh, P, T, g, votes, dims, o, progress);
  return g;
}

function castAxis(P: Float32Array, T: number, axis: number, dims: number[], stride: number[], votes: Int8Array) {
  const u = (axis + 1) % 3, v = (axis + 2) % 3, nu = dims[u], nv = dims[v], n = dims[axis];
  // Two passes: count crossings per ray, then store them.
  const start = new Uint32Array(nu * nv + 1);
  let depth = new Float32Array(0), sign = new Int8Array(0), fill = new Uint32Array(0);
  for (let pass = 0; pass < 2; pass++) {
    for (let t = 0; t < T; t++) {
      const o = t * 9;
      const au = P[o + u], av = P[o + v], bu = P[o + 3 + u], bv = P[o + 3 + v], cu = P[o + 6 + u], cv = P[o + 6 + v];
      const area = (bu - au) * (cv - av) - (bv - av) * (cu - au);
      if (Math.abs(area) < 1e-12) continue;
      const v0 = Math.max(0, Math.ceil(Math.min(av, bv, cv) - 0.5)), v1 = Math.min(nv - 1, Math.floor(Math.max(av, bv, cv) - 0.5));
      const u0 = Math.max(0, Math.ceil(Math.min(au, bu, cu) - 0.5)), u1 = Math.min(nu - 1, Math.floor(Math.max(au, bu, cu) - 0.5));
      const s = area > 0 ? 1 : -1;
      for (let j = v0; j <= v1; j++) for (let i = u0; i <= u1; i++) {
        // Tiny skew keeps rays off shared edges, so each edge is hit exactly once.
        const pu = i + 0.5 + 1.37e-4, pv = j + 0.5 + 2.11e-4;
        const w0 = ((bu - pu) * (cv - pv) - (bv - pv) * (cu - pu)) * s;
        const w1 = ((cu - pu) * (av - pv) - (cv - pv) * (au - pu)) * s;
        const w2 = ((au - pu) * (bv - pv) - (av - pv) * (bu - pu)) * s;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const r = i + j * nu;
        if (pass === 0) start[r + 1]++;
        else {
          const at = fill[r]++;
          depth[at] = (w0 * P[o + axis] + w1 * P[o + 3 + axis] + w2 * P[o + 6 + axis]) / (area * s);
          sign[at] = s;
        }
      }
    }
    if (pass === 0) {
      for (let i = 0; i < nu * nv; i++) start[i + 1] += start[i];
      depth = new Float32Array(start[nu * nv]); sign = new Int8Array(depth.length); fill = start.slice(0, nu * nv);
    }
  }
  const du = stride[u], dv = stride[v], da = stride[axis];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const r = i + j * nu, a = start[r], b = start[r + 1], m = b - a;
    const base = i * du + j * dv;
    if (m === 0) { for (let q = 0, at = base; q < n; q++, at += da) votes[at]--; continue; }
    for (let p = a + 1; p < b; p++) { // insertion sort, rays are short
      const d = depth[p], s = sign[p]; let q = p - 1;
      while (q >= a && depth[q] > d) { depth[q + 1] = depth[q]; sign[q + 1] = sign[q]; q--; }
      depth[q + 1] = d; sign[q + 1] = s;
    }
    let sum = 0;
    for (let p = a; p < b; p++) sum += sign[p];
    const winding = sum === 0;
    if (!winding && m % 2) continue; // went through a hole: no vote
    let p = a, w = 0;
    for (let q = 0, at = base; q < n; q++, at += da) {
      while (p < b && depth[p] <= q + 0.5) { w += winding ? sign[p] : 1; p++; }
      votes[at] += (winding ? w !== 0 : w % 2 === 1) ? 1 : -1;
    }
  }
}

/** Colour the cells the surface passes through and thicken anything too thin to fill. */
function paint(mesh: SoupMesh, P: Float32Array, T: number, g: CellGrid, votes: Int8Array, dims: number[], o: VoxelOptions, progress: (f: number) => void) {
  const { W, D, H } = g, [nx, ny, nz] = dims, cells = W * D * H;
  // Two colour clusters per cell; the bigger one wins, so edges stay crisp.
  const sum = new Float32Array(cells * 8);
  const rgb = [0, 0, 0];
  for (let t = 0; t < T; t++) {
    if ((t & 65535) === 0) progress(0.6 + 0.4 * (t / T));
    const q = t * 9;
    const ax = P[q], ay = P[q + 1], az = P[q + 2];
    const e1x = P[q + 3] - ax, e1y = P[q + 4] - ay, e1z = P[q + 5] - az;
    const e2x = P[q + 6] - ax, e2y = P[q + 7] - ay, e2z = P[q + 8] - az;
    let mx = e1y * e2z - e1z * e2y, my = e1z * e2x - e1x * e2z, mz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(mx, my, mz);
    if (len < 1e-12) continue;
    mx /= len; my /= len; mz /= len;
    const edge = Math.max(Math.hypot(e1x, e1y, e1z), Math.hypot(e2x, e2y, e2z), Math.hypot(e2x - e1x, e2y - e1y, e2z - e1z));
    const n = Math.max(1, Math.ceil(edge / 0.8));
    const weight = len / (2 * n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) for (let half = 0; half < 2; half++) {
      if (half && j === n - i - 1) continue;
      const b1 = (i + (half ? 2 / 3 : 1 / 3)) / n, b2 = (j + (half ? 2 / 3 : 1 / 3)) / n;
      const x = ax + e1x * b1 + e2x * b2, y = ay + e1y * b1 + e2y * b2, z = az + e1z * b1 + e2z * b2;
      // Surfaces buried inside the model are never seen, so they must not colour it.
      const out = filled(votes, dims, x + mx * 1.1, y + my * 1.1, z + mz * 1.1), inn = filled(votes, dims, x - mx * 1.1, y - my * 1.1, z - mz * 1.1);
      if (out && inn) continue;
      // Step just inside the surface so the colour lands in the filled cell (some files have it inside out).
      const st = out ? -0.6 : 0.6;
      let ix = Math.floor(x - mx * st), iy = Math.floor(y - my * st), iz = Math.floor(z - mz * st);
      ix = ix < 0 ? 0 : ix >= nx ? nx - 1 : ix; iy = iy < 0 ? 0 : iy >= ny ? ny - 1 : iy; iz = iz < 0 ? 0 : iz >= nz ? nz - 1 : iz;
      const c = (ix / SX | 0) + (iz / SZ | 0) * W + (iy / SY | 0) * W * D;
      if (o.keepThin && g.bits[c] !== 0xffffffff && !nearSolid(votes, dims, ix, iy, iz)) g.bits[c] = 0xffffffff;
      sample(mesh, t, b1, b2, rgb);
      const s = c * 8;
      let k = 0;
      if (sum[s + 3] > 0 && dist(sum, s, rgb) > 900) k = sum[s + 7] === 0 || dist(sum, s + 4, rgb) < dist(sum, s, rgb) ? 4 : 0;
      sum[s + k] += rgb[0] * weight; sum[s + k + 1] += rgb[1] * weight; sum[s + k + 2] += rgb[2] * weight; sum[s + k + 3] += weight;
    }
  }
  for (let c = 0; c < cells; c++) {
    const s = c * 8, k = sum[s + 7] > sum[s + 3] ? 4 : 0, w = sum[s + k + 3];
    if (!w) continue;
    let r = sum[s + k] / w, gr = sum[s + k + 1] / w, b = sum[s + k + 2] / w;
    const l = 0.3 * r + 0.59 * gr + 0.11 * b;
    r = (l + (r - l) * o.saturation) * o.brightness; gr = (l + (gr - l) * o.saturation) * o.brightness; b = (l + (b - l) * o.saturation) * o.brightness;
    g.rgb[c * 3] = Math.max(0, Math.min(255, r)); g.rgb[c * 3 + 1] = Math.max(0, Math.min(255, gr)); g.rgb[c * 3 + 2] = Math.max(0, Math.min(255, b));
    g.has[c] = 1;
  }
}
const dist = (s: Float32Array, o: number, c: number[]) => {
  const w = s[o + 3];
  return (s[o] / w - c[0]) ** 2 + (s[o + 1] / w - c[1]) ** 2 + (s[o + 2] / w - c[2]) ** 2;
};
const filled = (votes: Int8Array, [nx, ny, nz]: number[], x: number, y: number, z: number) => {
  x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
  return x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && votes[x + z * nx + y * nx * nz] > 0;
};
function nearSolid(votes: Int8Array, [nx, ny, nz]: number[], x: number, y: number, z: number) {
  for (let b = Math.max(0, y - 1); b <= Math.min(ny - 1, y + 1); b++)
    for (let c = Math.max(0, z - 1); c <= Math.min(nz - 1, z + 1); c++)
      for (let a = Math.max(0, x - 1); a <= Math.min(nx - 1, x + 1); a++) if (votes[a + c * nx + b * nx * nz] > 0) return true;
  return false;
}
function sample(m: SoupMesh, t: number, b1: number, b2: number, out: number[]) {
  const mat = m.mats[m.mat[t]], b0 = 1 - b1 - b2;
  let r = mat.color[0], g = mat.color[1], b = mat.color[2];
  if (mat.tex && m.uv) {
    const q = t * 6, tx = mat.tex;
    let u = m.uv[q] * b0 + m.uv[q + 2] * b1 + m.uv[q + 4] * b2, v = m.uv[q + 1] * b0 + m.uv[q + 3] * b1 + m.uv[q + 5] * b2;
    u -= Math.floor(u); v -= Math.floor(v);
    if (tx.flipY) v = 1 - v;
    const i = (Math.min(tx.w - 1, u * tx.w | 0) + Math.min(tx.h - 1, v * tx.h | 0) * tx.w) * 4;
    r *= tx.data[i] / 255; g *= tx.data[i + 1] / 255; b *= tx.data[i + 2] / 255;
  }
  if (m.col) {
    const q = t * 9;
    r *= (m.col[q] * b0 + m.col[q + 3] * b1 + m.col[q + 6] * b2) / 255;
    g *= (m.col[q + 1] * b0 + m.col[q + 4] * b1 + m.col[q + 7] * b2) / 255;
    b *= (m.col[q + 2] * b0 + m.col[q + 5] * b1 + m.col[q + 8] * b2) / 255;
  }
  out[0] = r; out[1] = g; out[2] = b;
}
