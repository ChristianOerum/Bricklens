import { turned } from '../catalog/parts.ts';
import type { PlacedPart } from './types.ts';

export interface BuildOrder {
  /** Height at which each part goes on, and the order within everything. */
  level: Int32Array; order: number[];
  /** Pushed on from below, onto a part that is already there. */
  under: Uint8Array;
  /** The part it was attached to when that one belongs to the same layer, else -1. */
  after: Int32Array;
}

/**
 * Play the build through layer by layer. A part goes on when something below it is
 * already there. One with nothing below waits until a part above it can carry it.
 */
export function buildOrder(parts: PlacedPart[], W: number, D: number): BuildOrder {
  const N = parts.length, L = W * D, sock = new Map<number, number>();
  parts.forEach((p, i) => { for (const [a, b] of turned(p.part, p.rot).sockets) sock.set(p.x + a + (p.z + b) * W + p.y * L, i); });
  const above: number[][] = parts.map(() => []), below: number[][] = parts.map(() => []);
  parts.forEach((p, i) => { const t = turned(p.part, p.rot); for (const [a, b] of t.studs) { const q = sock.get(p.x + a + (p.z + b) * W + (p.y + t.h) * L); if (q !== undefined && !above[i].includes(q)) { above[i].push(q); below[q].push(i); } } });
  const level = new Int32Array(N).fill(-1), under = new Uint8Array(N), after = new Int32Array(N).fill(-1), order: number[] = [];
  const add = (i: number, y: number, by: number, low: boolean) => { level[i] = y; order.push(i); if (low) under[i] = 1; if (by >= 0 && level[by] === y) after[i] = by; };
  const layers = [...new Set(parts.map((p) => p.y))].sort((a, b) => a - b), at = new Map<number, number[]>(layers.map((y) => [y, []]));
  parts.forEach((p, i) => at.get(p.y)!.push(i));
  let wait: number[] = [];
  for (const y of layers) {
    wait.push(...at.get(y)!);
    for (let moved = true; moved;) {
      moved = false;
      for (const i of wait) if (level[i] < 0) {
        // Prefer something from an earlier layer, so steps depend on each other less.
        const by = below[i].filter((q) => level[q] >= 0).sort((a, b) => level[a] - level[b])[0];
        if (parts[i].y === 0 || by !== undefined) { add(i, y, by ?? -1, false); moved = true; }
      }
      if (!moved) for (const i of wait) if (level[i] < 0) { const by = above[i].find((q) => level[q] >= 0); if (by !== undefined) { add(i, y, by, true); moved = true; } }
    }
    wait = wait.filter((i) => level[i] < 0);
  }
  // Loose pieces never touch the rest: list them where they belong.
  for (const i of wait) if (level[i] < 0) add(i, parts[i].y, -1, false);
  return { level, order, under, after };
}

/** Checks on the finished model, worked out from the parts alone. */
export function analyse(parts: PlacedPart[], W: number, D: number, H: number) {
  const L = W * D, N = parts.length;
  const studAt = new Int32Array(L * H).fill(-1);
  parts.forEach((p, i) => { const t = turned(p.part, p.rot); for (const [a, b] of t.studs) studAt[p.x + a + (p.z + b) * W + (p.y + t.h - 1) * L] = i; });
  // Links: how many studs join each pair of parts.
  const links = new Map<number, number>();
  parts.forEach((p, i) => {
    if (p.y > 0) for (const [a, b] of turned(p.part, p.rot).sockets) {
      const q = studAt[p.x + a + (p.z + b) * W + (p.y - 1) * L];
      if (q >= 0) links.set(q * N + i, (links.get(q * N + i) ?? 0) + 1);
    }
  });
  const next: { to: number; k: number }[][] = parts.map(() => []);
  for (const [key, k] of links) { const a = Math.floor(key / N), b = key % N; next[a].push({ to: b, k }); next[b].push({ to: a, k }); }

  // Pieces, biggest first.
  const piece = new Int32Array(N).fill(-1), sizes: number[] = [];
  for (let i = 0; i < N; i++) if (piece[i] < 0) {
    const id = sizes.length, stack = [i]; let n = 0; piece[i] = id;
    while (stack.length) { const a = stack.pop()!; n++; for (const e of next[a]) if (piece[e.to] < 0) { piece[e.to] = id; stack.push(e.to); } }
    sizes.push(n);
  }
  const rank = sizes.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a]), pos = new Int32Array(sizes.length);
  rank.forEach((id, r) => { pos[id] = r; });
  for (let i = 0; i < N; i++) piece[i] = pos[piece[i]];

  // Weak joints: a single link of one or two studs that carries a big part of the model.
  const weak = new Set<number>(), order = new Int32Array(N).fill(-1), low = new Int32Array(N), count = new Int32Array(N).fill(1);
  let clock = 0;
  for (let root = 0; root < N; root++) if (order[root] < 0) {
    const total = sizes[rank[piece[root]]], heavy = Math.max(8, total * 0.08);
    const stack: { a: number; from: number; i: number; k: number }[] = [{ a: root, from: -1, i: 0, k: 9 }];
    order[root] = low[root] = clock++;
    while (stack.length) {
      const f = stack[stack.length - 1];
      if (f.i < next[f.a].length) {
        const e = next[f.a][f.i++];
        if (e.to === f.from) continue;
        if (order[e.to] >= 0) low[f.a] = Math.min(low[f.a], order[e.to]);
        else { order[e.to] = low[e.to] = clock++; stack.push({ a: e.to, from: f.a, i: 0, k: e.k }); }
      } else {
        stack.pop();
        if (f.from < 0) continue;
        low[f.from] = Math.min(low[f.from], low[f.a]); count[f.from] += count[f.a];
        if (low[f.a] > order[f.from] && f.k <= 2 && count[f.a] >= heavy && total - count[f.a] >= heavy) { weak.add(f.a); weak.add(f.from); }
      }
    }
  }
  return { piece, pieces: sizes.length, hanging: buildOrder(parts, W, D).under, weak: [...weak], tips: tips(parts) };
}

/** Does the centre of weight fall outside the footprint? */
function tips(parts: PlacedPart[]): boolean {
  let mx = 0, mz = 0, m = 0; const pts: [number, number][] = [];
  for (const p of parts) {
    const t = turned(p.part, p.rot), v = t.n;
    mx += (p.x + t.w / 2) * v; mz += (p.z + t.d / 2) * v; m += v;
    if (p.y === 0) pts.push([p.x, p.z], [p.x + t.w, p.z], [p.x, p.z + t.d], [p.x + t.w, p.z + t.d]);
  }
  if (!pts.length) return parts.length > 0;
  mx /= m; mz /= m;
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turnOf = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]) => { const h: [number, number][] = []; for (const p of list) { while (h.length > 1 && turnOf(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  const hull = [...half(pts), ...half(pts.slice().reverse())];
  return hull.some((p, i) => turnOf(p, hull[(i + 1) % hull.length], [mx, mz]) < 0);
}
