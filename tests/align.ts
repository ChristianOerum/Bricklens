import type { SoupMesh } from '../src/engine/types.ts';
import { centre, type Camera } from '../src/scan/solve.ts';

/** Without the sheet a scan has its own size and direction: bring it back over the original by its camera positions. */
export function backTo(m: SoupMesh, found: Camera[], truth: Camera[]): { mesh: SoupMesh; off: number } {
  const A = found.map(centre), B = truth.map(centre), n = A.length, mid = (l: number[][]) => [0, 1, 2].map((a) => l.reduce((s, v) => s + v[a], 0) / n), ma = mid(A), mb = mid(B);
  // Best rotation as a quaternion: the strongest direction of Horn's matrix.
  const S = [0, 1, 2].map((i) => [0, 1, 2].map((j) => A.reduce((s, v, k) => s + (v[i] - ma[i]) * (B[k][j] - mb[j]), 0))), [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, yy - xx - zz, yz + zy], [xy - yx, zx + xz, yz + zy, zz - xx - yy]], big = Math.hypot(...N.flat());
  let q = [0.5, 0.5, 0.5, 0.49]; for (let i = 0; i < 3000; i++) { const p = N.map((r, a) => r.reduce((s, v, b) => s + v * q[b], 0) + big * q[a]), l = Math.hypot(...p); q = p.map((v) => v / l); }
  const [w, x, y, z] = q, R = [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  const rot = (v: number[]) => [0, 1, 2].map((r) => R[r * 3] * v[0] + R[r * 3 + 1] * v[1] + R[r * 3 + 2] * v[2]); let up = 0, down = 0;
  A.forEach((a, k) => { const p = rot(a.map((v, i) => v - ma[i])); p.forEach((v, i) => { up += v * (B[k][i] - mb[i]); down += v * v; }); });
  const s = up / down, move = (v: number[]) => rot(v.map((g, i) => g - ma[i])).map((g, i) => g * s + mb[i]), pos = new Float32Array(m.pos.length);
  for (let i = 0; i < pos.length; i += 3) pos.set(move([m.pos[i], m.pos[i + 1], m.pos[i + 2]]), i);
  return { mesh: { ...m, pos }, off: Math.max(...A.map((a, k) => Math.hypot(...move(a).map((v, i) => v - B[k][i])))) };
}
