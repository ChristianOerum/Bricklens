/** A small grey copy of what the camera sees, about 96 pixels on the long side. */
export interface Peek { w: number; h: number; g: Float32Array }
/** What to do with the picture that was just looked at. */
export interface Verdict { /** It is the best one since the last kept picture: hold on to it. */ hold: boolean; /** Keep the picture held last. */ keep: boolean; fast: boolean; dark: boolean; soft: boolean }

/** Share of the picture that must pass by before the next one is kept. */
const STEP = 0.13;
/** Above this shift between two looks (share of the picture per tenth of a second) frames get smeared. */
const FAST = 0.055;

/** How crisp a picture is, whatever its contrast. */
export function crisp({ w, h, g }: Peek): number {
  let fine = 0, coarse = 1; for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { const q = x + y * w; fine += Math.abs(4 * g[q] - g[q - 1] - g[q + 1] - g[q - w] - g[q + w]); coarse += Math.abs(g[q + 2] - g[q - 2]) + Math.abs(g[q + 2 * w] - g[q - 2 * w]); }
  return fine / coarse;
}
/** Usual shift between two pictures in pixels, from small blocks that have enough detail to follow. */
export function shift(a: Peek, b: Peek): number {
  const B = 8, R = 7, { w, h } = a, move: number[] = [];
  for (let y = R; y + B + R <= h; y += B) for (let x = R; x + B + R <= w; x += B) {
    let lo = 1e9, hi = -1e9; for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const v = a.g[x + i + (y + j) * w]; if (v < lo) lo = v; if (v > hi) hi = v; } if (hi - lo < 14) continue;
    let best = 1e9, bx = 0, by = 0, still = 0; for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) still += Math.abs(a.g[x + i + (y + j) * w] - b.g[x + i + (y + j) * w]);
    for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++) { let s = 0; for (let j = 0; j < B && s < best; j++) for (let i = 0; i < B; i++) s += Math.abs(a.g[x + i + (y + j) * w] - b.g[x + u + i + (y + v + j) * w]); if (s < best) { best = s; bx = u; by = v; } }
    // Hardly better than no movement at all: noise.
    move.push(still < best * 1.25 + 60 ? 0 : Math.hypot(bx, by));
  }
  if (move.length < 4) return -1; move.sort((p, q) => p - q); return move[Math.floor(move.length * 0.6)];
}

/** Chooses the frames of a recording that are worth keeping: a small step apart, and the crispest of each step. */
export class Picker {
  /** How far apart kept pictures are. */
  step = STEP;
  /** Movement is measured against `last`, which stays the same until the view has clearly moved, so that slow steps add up. */
  private last: Peek | null = null; private at = 0; private gone = 0; private base = 0; private best = 0; private since = 0; private usual: number[] = []; private first = true;

  look(p: Peek, now: number): Verdict {
    const c = crisp(p); let sum = 0; for (const v of p.g) sum += v; const dark = sum / p.g.length < 42, dt = Math.max(0.03, (now - this.at) / 1000), side = Math.min(p.w, p.h);
    const s = this.last && this.last.w === p.w && this.last.h === p.h ? shift(this.last, p) : 0;
    // Nothing to follow in view: go by time instead.
    const was = this.gone; if (s < 0) { this.base = this.gone + 0.08 * dt; this.gone = this.base; this.last = p; } else { this.gone = Math.max(was, this.base + s / side); if (s >= 3 || !this.last) { this.base = this.gone; this.last = p; } }
    const step = this.gone - was; this.at = now;
    this.usual.push(c); if (this.usual.length > 40) this.usual.shift(); const normal = [...this.usual].sort((a, b) => a - b)[Math.floor(this.usual.length * 0.7)], soft = c < normal * 0.7, fast = s > 0 && step / dt > FAST * 10;
    let hold = false, keep = false;
    if (this.first || this.gone > this.step * 0.55) {
      if (!this.since) { this.since = now; this.best = 0; } if (c > this.best) { this.best = c; hold = true; }
      // Wait a little longer when everything so far was smeared, but never lose touch with the last picture.
      if (this.first || (this.gone >= this.step && this.best >= normal * 0.8) || this.gone >= this.step * 1.8) { keep = true; this.first = false; this.gone = this.base = 0; this.last = p; this.since = 0; }
    }
    return { hold, keep, fast, dark, soft };
  }
}

/** Where the phone is around the object, from its motion sensors: direction and height angle in degrees. It assumes that the camera points at the object. */
export function facing(alpha: number, beta: number, gamma: number): { az: number; el: number } {
  const r = Math.PI / 180, a = alpha * r, b = beta * r, g = gamma * r, x = Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g), y = Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g), z = Math.cos(b) * Math.cos(g);
  return { az: Math.atan2(x, -y) / r, el: Math.asin(Math.max(-1, Math.min(1, z))) / r };
}
