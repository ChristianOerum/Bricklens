/** Pinhole camera: rotation (row major) and position of the world in the camera, focal length in pixels, one lens term. */
export interface Camera { R: number[]; t: number[]; f: number; k: number; cx: number; cy: number }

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
export function cholesky(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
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

export const mul = (a: number[], b: number[]) => a.map((_, i) => { const r = (i / 3) | 0, c = i % 3; return a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]; });
export function spin(w: number[]): number[] {
  const a = Math.hypot(...w); if (a < 1e-12) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const [x, y, z] = w.map((v) => v / a), s = Math.sin(a), c = Math.cos(a), k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
}

/** The same camera for a resized copy of its photo. */
export const resized = (c: Camera, f: number): Camera => ({ ...c, f: c.f * f, cx: c.cx * f, cy: c.cy * f });
