import { toGrey, type Pixels } from './detect.ts';

/** Distinctive spots of one photo. `desc` describes the surroundings (128 numbers each), `bits` is a short summary for fast comparing. */
export interface Features { n: number; x: Float32Array; y: Float32Array; size: Float32Array; desc: Uint8Array; bits: Int32Array }

const S = 3, SIGMA = 1.6, PEAK = 0.9, EDGE = 10;

function blur(a: Float32Array, w: number, h: number, s: number): Float32Array {
  const r = Math.max(1, Math.ceil(s * 3)), k = new Float32Array(r + 1), t = new Float32Array(a.length), o = new Float32Array(a.length); let sum = 0;
  for (let i = 0; i <= r; i++) { k[i] = Math.exp((-i * i) / (2 * s * s)); sum += i ? 2 * k[i] : k[i]; } for (let i = 0; i <= r; i++) k[i] /= sum;
  for (let y = 0; y < h; y++) { const q = y * w; for (let x = 0; x < w; x++) {
    let v = a[q + x] * k[0];
    if (x >= r && x < w - r) for (let i = 1; i <= r; i++) v += k[i] * (a[q + x - i] + a[q + x + i]);
    else for (let i = 1; i <= r; i++) v += k[i] * (a[q + Math.max(0, x - i)] + a[q + Math.min(w - 1, x + i)]);
    t[q + x] = v;
  } }
  for (let y = 0; y < h; y++) {
    const q = y * w; for (let x = 0; x < w; x++) o[q + x] = t[q + x] * k[0];
    for (let i = 1; i <= r; i++) { const u = Math.max(0, y - i) * w, d = Math.min(h - 1, y + i) * w, f = k[i]; for (let x = 0; x < w; x++) o[q + x] += f * (t[u + x] + t[d + x]); }
  }
  return o;
}

/** Compare shades by ratio instead of difference, so details in dim corners count as much as those in bright light. */
const even = (g: Float32Array) => { for (let i = 0; i < g.length; i++) g[i] = 128 * Math.log(g[i] + 10); return g; };
/** Find spots that can be recognised again from another place (difference-of-Gaussian peaks with gradient histograms). */
export function features(p: Pixels, max = 1500): Features {
  let img = blur(even(toGrey(p)), p.w, p.h, Math.sqrt(SIGMA ** 2 - 0.25)), w = p.w, h = p.h, step = 1;
  const spots: { x: number; y: number; s: number; v: number; g: Float32Array; w: number; h: number; step: number }[] = [];
  while (Math.min(w, h) >= 32) {
    const g = [img]; for (let i = 1; i < S + 3; i++) { const a = SIGMA * 2 ** ((i - 1) / S); g.push(blur(g[i - 1], w, h, a * Math.sqrt(2 ** (2 / S) - 1))); }
    const d = g.slice(1).map((b, i) => { const a = g[i], o = new Float32Array(a.length); for (let q = 0; q < o.length; q++) o[q] = b[q] - a[q]; return o; });
    for (let i = 1; i <= S; i++) {
      const c = d[i], u = d[i - 1], v = d[i + 1];
      for (let y = 6; y < h - 6; y++) for (let x = 6; x < w - 6; x++) {
        const q = x + y * w, e = c[q]; if (e < PEAK * 0.8 && e > -PEAK * 0.8) continue;
        const sign = e > 0 ? 1 : -1, E = e * sign; let top = true;
        for (let b = -w; top && b <= w; b += w) for (let a = -1; a <= 1; a++) { const z = q + a + b; if ((z !== q && c[z] * sign >= E) || u[z] * sign >= E || v[z] * sign >= E) { top = false; break; } }
        if (!top) continue;
        const dx = (c[q + 1] - c[q - 1]) / 2, dy = (c[q + w] - c[q - w]) / 2, ds = (v[q] - u[q]) / 2, xx = c[q + 1] + c[q - 1] - 2 * e, yy = c[q + w] + c[q - w] - 2 * e, ss = v[q] + u[q] - 2 * e, xy = (c[q + w + 1] - c[q + w - 1] - c[q - w + 1] + c[q - w - 1]) / 4;
        const D = xx * yy - xy * xy; if (D <= 0 || ((xx + yy) ** 2) / D > ((EDGE + 1) ** 2) / EDGE) continue;
        const ox = -(yy * dx - xy * dy) / D, oy = -(xx * dy - xy * dx) / D, os = ss ? -ds / ss : 0; if (Math.abs(ox) > 1 || Math.abs(oy) > 1) continue;
        const val = Math.abs(e + (dx * ox + dy * oy) / 2); if (val < PEAK) continue;
        spots.push({ x: x + ox, y: y + oy, s: SIGMA * 2 ** ((i + Math.max(-0.5, Math.min(0.5, os))) / S), v: val, g: g[i], w, h, step });
      }
    }
    // Next octave: every second pixel of the image that has twice the blur.
    const b = g[S], W = w >> 1, H = h >> 1, half = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) half[x + y * W] = b[x * 2 + y * 2 * w];
    img = half; w = W; h = H; step *= 2;
  }
  // Strongest first, but spread over the photo.
  spots.sort((a, b) => b.v - a.v); const cell = new Map<number, number>(), pick: typeof spots = [], late: typeof spots = [];
  for (const s of spots) { const k = Math.floor((s.x * s.step * 8) / p.w) + 8 * Math.floor((s.y * s.step * 8) / p.h), c = cell.get(k) ?? 0; if (c < max / 24) { cell.set(k, c + 1); pick.push(s); } else late.push(s); if (pick.length >= max) break; }
  for (const s of late) { if (pick.length >= max) break; pick.push(s); }
  const cap = Math.ceil(max * 1.25), X = new Float32Array(cap), Y = new Float32Array(cap), Z = new Float32Array(cap), desc = new Uint8Array(cap * 128), bits = new Int32Array(cap * 4), hist = new Float32Array(36), f = new Float32Array(128); let n = 0;
  for (const s of pick) {
    hist.fill(0); const r = Math.round(4.5 * s.s), cx = Math.round(s.x), cy = Math.round(s.y), k = -1 / (2 * (1.5 * s.s) ** 2);
    for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
      const x = cx + a, y = cy + b; if (x < 1 || y < 1 || x >= s.w - 1 || y >= s.h - 1) continue;
      const q = x + y * s.w, gx = s.g[q + 1] - s.g[q - 1], gy = s.g[q + s.w] - s.g[q - s.w]; hist[Math.floor(((Math.atan2(gy, gx) / (2 * Math.PI) + 1) % 1) * 36) % 36] += Math.sqrt(gx * gx + gy * gy) * Math.exp((a * a + b * b) * k);
    }
    for (let i = 0; i < 2; i++) { let last = hist[35]; const first = hist[0]; for (let q = 0; q < 36; q++) { const v = hist[q]; hist[q] = (last + v + (q < 35 ? hist[q + 1] : first)) / 3; last = v; } }
    const top = Math.max(...hist); let made = 0;
    for (let q = 0; q < 36 && made < 2 && n < cap; q++) {
      const a = hist[(q + 35) % 36], b = hist[q], c = hist[(q + 1) % 36]; if (b < top * 0.8 || b < a || b <= c) continue; made++;
      describe(s, ((q + 0.5 + (0.5 * (a - c)) / (a + c - 2 * b)) / 36) * 2 * Math.PI, f);
      X[n] = (s.x + 0.5) * s.step; Y[n] = (s.y + 0.5) * s.step; Z[n] = s.s * s.step;
      let sum = 0; for (const v of f) sum += v; const mid = f.slice().sort()[64];
      for (let i = 0; i < 128; i++) { desc[n * 128 + i] = Math.min(255, Math.sqrt(f[i] / (sum || 1)) * 512); if (f[i] > mid) bits[n * 4 + (i >> 5)] |= 1 << (i & 31); }
      n++;
    }
  }
  return { n, x: X.slice(0, n), y: Y.slice(0, n), size: Z.slice(0, n), desc: desc.slice(0, n * 128), bits: bits.slice(0, n * 4) };
}
function describe(s: { x: number; y: number; s: number; g: Float32Array; w: number; h: number }, angle: number, f: Float32Array) {
  f.fill(0); const c = Math.cos(angle), n = Math.sin(angle), bin = 3 * s.s, r = Math.min(40, Math.round(bin * Math.SQRT2 * 2.5)), cx = Math.round(s.x), cy = Math.round(s.y);
  for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
    const u = (a * c + b * n) / bin, v = (-a * n + b * c) / bin, U = u + 1.5, V = v + 1.5; if (U <= -1 || V <= -1 || U >= 4 || V >= 4) continue;
    const x = cx + a, y = cy + b; if (x < 1 || y < 1 || x >= s.w - 1 || y >= s.h - 1) continue;
    const q = x + y * s.w, gx = s.g[q + 1] - s.g[q - 1], gy = s.g[q + s.w] - s.g[q - s.w], m = Math.sqrt(gx * gx + gy * gy) * Math.exp(-(u * u + v * v) / 8);
    const o = (((Math.atan2(gy, gx) - angle) / (2 * Math.PI) + 2) % 1) * 8, i = Math.floor(U), j = Math.floor(V), k = Math.floor(o), fu = U - i, fv = V - j, fo = o - k;
    for (let J = 0; J < 2; J++) { const jj = j + J; if (jj < 0 || jj > 3) continue; const mj = m * (J ? fv : 1 - fv);
      for (let I = 0; I < 2; I++) { const ii = i + I; if (ii < 0 || ii > 3) continue; const mi = mj * (I ? fu : 1 - fu), at = (jj * 4 + ii) * 8; f[at + (k & 7)] += mi * (1 - fo); f[at + ((k + 1) & 7)] += mi * fo; } }
  }
  let l = 0; for (const v of f) l += v * v; l = Math.sqrt(l) * 0.2; for (let i = 0; i < 128; i++) if (f[i] > l) f[i] = l;
}

const ones = (v: number) => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
/** Pairs of spots that look alike in two photos, as index in A, index in B, … `limit` looks only at the largest spots. */
export function match(A: Features, B: Features, limit = 1e9, ratio = 0.8): Int32Array {
  const order = (f: Features) => { const i = Array.from({ length: f.n }, (_, q) => q); return limit < f.n ? i.sort((a, b) => f.size[b] - f.size[a]).slice(0, limit) : i; };
  const ia = order(A), ib = order(B), K = 5, bd = new Int32Array(K), bi = new Int32Array(K), P = A.bits, Q = B.bits, best = new Map<number, [number, number]>();
  for (const a of ia) {
    bd.fill(129); const p0 = P[a * 4], p1 = P[a * 4 + 1], p2 = P[a * 4 + 2], p3 = P[a * 4 + 3];
    for (const b of ib) {
      const q = b * 4, d = ones(p0 ^ Q[q]) + ones(p1 ^ Q[q + 1]) + ones(p2 ^ Q[q + 2]) + ones(p3 ^ Q[q + 3]); if (d >= bd[K - 1]) continue;
      let i = K - 1; while (i > 0 && bd[i - 1] > d) { bd[i] = bd[i - 1]; bi[i] = bi[i - 1]; i--; } bd[i] = d; bi[i] = b;
    }
    let one = 1e9, two = 1e9, at = -1;
    for (let i = 0; i < K && bd[i] < 50; i++) { let d = 0; const u = a * 128, v = bi[i] * 128; for (let k = 0; k < 128; k++) { const e = A.desc[u + k] - B.desc[v + k]; d += e * e; } if (d < one) { two = one; one = d; at = bi[i]; } else if (d < two) two = d; }
    // Two spots at the same place with different directions are not rivals.
    if (at < 0 || one > 62000 || one > two * ratio * ratio) continue;
    const old = best.get(at); if (!old || old[1] > one) best.set(at, [a, one]);
  }
  const out = new Int32Array(best.size * 2); let n = 0; for (const [b, [a]] of best) { out[n++] = a; out[n++] = b; } return out;
}
