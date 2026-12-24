import { bounds } from '../engine/voxelize.ts';
import type { SoupMesh } from '../engine/types.ts';

export interface CleanUp {
  /** Quarter turns applied in order. */
  turns: ('x' | 'y' | 'z')[];
  /** Fine tilt in degrees, for scans that stand crooked. */
  tiltX: number; tiltZ: number;
  /** Kept range per axis, 0 to 1. */
  crop: [number, number][];
  /** Throw away everything that is not joined to the biggest shape. */
  mainOnly: boolean;
}
export const noCleanUp = (): CleanUp => ({ turns: [], tiltX: 0, tiltZ: 0, crop: [[0, 1], [0, 1], [0, 1]], mainOnly: false });

/** 3x3 rotation (row major) for the turns and tilt. */
export function rotation(c: CleanUp): number[] {
  let m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mul = (a: number[], b: number[]) => a.map((_, i) => { const r = (i / 3) | 0, q = i % 3; return a[r * 3] * b[q] + a[r * 3 + 1] * b[q + 3] + a[r * 3 + 2] * b[q + 6]; });
  const rot = (ax: string, a: number) => { const s = Math.sin(a), k = Math.cos(a); return ax === 'x' ? [1, 0, 0, 0, k, -s, 0, s, k] : ax === 'y' ? [k, 0, s, 0, 1, 0, -s, 0, k] : [k, -s, 0, s, k, 0, 0, 0, 1]; };
  for (const t of c.turns) m = mul(rot(t, Math.PI / 2), m);
  m = mul(rot('x', (c.tiltX * Math.PI) / 180), m);
  return mul(rot('z', (c.tiltZ * Math.PI) / 180), m);
}

export function clean(src: SoupMesh, c: CleanUp): SoupMesh {
  const m = rotation(c);
  let out: SoupMesh = { ...src, pos: new Float32Array(src.pos.length) };
  for (let i = 0; i < src.pos.length; i += 3) for (let r = 0; r < 3; r++) out.pos[i + r] = m[r * 3] * src.pos[i] + m[r * 3 + 1] * src.pos[i + 1] + m[r * 3 + 2] * src.pos[i + 2];
  const { lo, hi } = bounds(out.pos);
  for (let a = 0; a < 3; a++) {
    const [p, q] = c.crop[a], d = hi[a] - lo[a];
    if (p > 0) out = clip(out, a, lo[a] + p * d, 1);
    if (q < 1) out = clip(out, a, lo[a] + q * d, -1);
  }
  return c.mainOnly ? mainShape(out) : out;
}

/** Keep the part of every triangle on one side of a plane. */
function clip(m: SoupMesh, axis: number, at: number, side: 1 | -1): SoupMesh {
  const pos: number[] = [], uv: number[] = [], col: number[] = [], mat: number[] = [];
  const n = m.pos.length / 9, S = 8;
  const vert = (t: number, k: number) => {
    const p = t * 9 + k * 3, u = t * 6 + k * 2;
    return [m.pos[p], m.pos[p + 1], m.pos[p + 2], m.uv?.[u] ?? 0, m.uv?.[u + 1] ?? 0, m.col?.[p] ?? 0, m.col?.[p + 1] ?? 0, m.col?.[p + 2] ?? 0];
  };
  for (let t = 0; t < n; t++) {
    const v = [vert(t, 0), vert(t, 1), vert(t, 2)], d = v.map((q) => (q[axis] - at) * side);
    if (d[0] < 0 && d[1] < 0 && d[2] < 0) continue;
    let poly = v;
    if (d[0] < 0 || d[1] < 0 || d[2] < 0) {
      poly = [];
      for (let k = 0; k < 3; k++) {
        const j = (k + 1) % 3;
        if (d[k] >= 0) poly.push(v[k]);
        if (d[k] >= 0 !== d[j] >= 0) { const f = d[k] / (d[k] - d[j]); poly.push(Array.from({ length: S }, (_, i) => v[k][i] + (v[j][i] - v[k][i]) * f)); }
      }
    }
    for (let k = 1; k + 1 < poly.length; k++) {
      for (const q of [poly[0], poly[k], poly[k + 1]]) { pos.push(q[0], q[1], q[2]); if (m.uv) uv.push(q[3], q[4]); if (m.col) col.push(q[5], q[6], q[7]); }
      mat.push(m.mat[t]);
    }
  }
  return { mats: m.mats, pos: Float32Array.from(pos), mat: Uint16Array.from(mat), ...(m.uv && { uv: Float32Array.from(uv) }), ...(m.col && { col: Uint8Array.from(col) }) };
}

function mainShape(m: SoupMesh): SoupMesh {
  const n = m.pos.length / 9; if (!n) return m;
  const { lo, hi } = bounds(m.pos), k = 20000 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-9);
  const up = new Int32Array(n).map((_, i) => i), at = new Map<string, number>();
  const find = (a: number) => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; };
  for (let t = 0; t < n; t++) for (let v = 0; v < 3; v++) {
    const p = t * 9 + v * 3, key = `${Math.round((m.pos[p] - lo[0]) * k)},${Math.round((m.pos[p + 1] - lo[1]) * k)},${Math.round((m.pos[p + 2] - lo[2]) * k)}`;
    const o = at.get(key); if (o === undefined) at.set(key, t); else up[find(o)] = find(t);
  }
  const area = new Map<number, number>();
  for (let t = 0; t < n; t++) {
    const p = m.pos, q = t * 9, a = [p[q + 3] - p[q], p[q + 4] - p[q + 1], p[q + 5] - p[q + 2]], b = [p[q + 6] - p[q], p[q + 7] - p[q + 1], p[q + 8] - p[q + 2]];
    const r = find(t); area.set(r, (area.get(r) ?? 0) + Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]));
  }
  const best = [...area].reduce((a, b) => (b[1] > a[1] ? b : a))[0], keep: number[] = [];
  for (let t = 0; t < n; t++) if (find(t) === best) keep.push(t);
  const take = <T extends Float32Array | Uint8Array | Uint16Array>(a: T, s: number): T => {
    const o = new (a.constructor as new (n: number) => T)(keep.length * s);
    keep.forEach((t, i) => o.set(a.subarray(t * s, t * s + s) as never, i * s)); return o;
  };
  return { mats: m.mats, pos: take(m.pos, 9), mat: take(m.mat, 1), ...(m.uv && { uv: take(m.uv, 6) }), ...(m.col && { col: take(m.col, 9) }) };
}
