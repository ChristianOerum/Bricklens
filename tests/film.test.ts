import { expect, it } from 'vitest';
import { Picker, facing, shift, type Peek } from '../src/scan/film.ts';

const W = 54, H = 96, shade = (x: number, y: number) => 128 + 50 * Math.sin(x * 0.7 + 2 * Math.sin(y * 0.23)) + 40 * Math.sin(y * 0.6 + 1.7 * Math.sin(x * 0.31));
/** The view after moving `x` pixels to the side; `smear` pixels of motion blur. */
const view = (x: number, smear = 0): Peek => { const g = new Float32Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let s = 0; for (let k = 0; k <= smear; k++) s += shade(i + x + k, j); g[i + j * W] = s / (smear + 1); } return { w: W, h: H, g }; };

it('measures how far the picture moved', () => { expect(shift(view(0), view(3))).toBeCloseTo(3, 0); expect(shift(view(5), view(5))).toBe(0); });

it('keeps one frame per step, and none while standing still', () => {
  const p = new Picker(); let kept = 0; for (let i = 0; i < 100; i++) if (p.look(view(i), i * 100).keep) kept++;
  expect(kept).toBeGreaterThan(10); expect(kept).toBeLessThan(20);
  let still = 0; for (let i = 0; i < 100; i++) if (p.look(view(100), (100 + i) * 100).keep) still++; expect(still).toBeLessThan(2);
});

it('prefers crisp frames over smeared ones', () => {
  const p = new Picker(), smeared = (i: number) => i % 3 !== 0; let held = 0; const kept: number[] = [];
  for (let i = 0; i < 90; i++) { const r = p.look(view(i, smeared(i) ? 6 : 0), i * 100); if (r.hold) held = i; if (r.keep) kept.push(held); }
  expect(kept.filter(smeared).length).toBeLessThan(kept.length * 0.2);
});

it('warns about fast movement and darkness', () => {
  const p = new Picker(); p.look(view(0), 0); expect(p.look(view(1), 100).fast).toBe(false); expect(p.look(view(7), 200).fast).toBe(true);
  expect(p.look({ w: W, h: H, g: new Float32Array(W * H).fill(20) }, 300).dark).toBe(true);
});

it('reads the place around the object from the motion sensors', () => {
  expect(facing(0, 90, 0).el).toBeCloseTo(0, 3); expect(facing(0, 60, 0).el).toBeCloseTo(30, 3); expect(facing(0, 0, 0).el).toBeCloseTo(90, 3);
  const a = facing(10, 60, 0).az, b = facing(40, 60, 0).az; expect(Math.abs(((b - a + 540) % 360) - 180)).toBeCloseTo(30, 3);
});
