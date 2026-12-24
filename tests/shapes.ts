import type { SoupMesh } from '../src/engine/types.ts';

/** Simple closed shapes for tests. The scan tests compare against these exact three models. */
class Builder {
  pos: number[] = []; mat: number[] = []; mats: SoupMesh['mats'] = [];
  tint(hex: string) { const n = parseInt(hex.slice(1), 16); this.mats.push({ color: [n >> 16, (n >> 8) & 255, n & 255] }); return this; }
  tri(...v: number[][]) { for (const p of v) this.pos.push(...p); this.mat.push(this.mats.length - 1); }
  /** Surface of revolution about y: profile of [radius, height], bottom to top. */
  lathe(profile: [number, number][], c = [0, 0, 0], seg = 40, squash = [1, 1]) {
    const at = (r: number, y: number, i: number) => { const a = (i / seg) * Math.PI * 2; return [c[0] + r * Math.cos(a) * squash[0], c[1] + y, c[2] + r * Math.sin(a) * squash[1]]; };
    for (let k = 0; k + 1 < profile.length; k++) for (let i = 0; i < seg; i++) {
      const [r0, y0] = profile[k], [r1, y1] = profile[k + 1];
      const a = at(r0, y0, i), b = at(r0, y0, i + 1), d = at(r1, y1, i), e = at(r1, y1, i + 1);
      if (r0 > 0) this.tri(a, d, b);
      if (r1 > 0) this.tri(b, d, e);
    }
    return this;
  }
  ball(c: number[], r: number[], seg = 32) {
    const at = (i: number, j: number) => { const a = (i / seg) * Math.PI * 2, b = (j / seg) * Math.PI - Math.PI / 2; return [c[0] + r[0] * Math.cos(b) * Math.cos(a), c[1] + r[1] * Math.sin(b), c[2] + r[2] * Math.cos(b) * Math.sin(a)]; };
    for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
      if (j > 0) this.tri(at(i, j), at(i, j + 1), at(i + 1, j));
      if (j < seg - 1) this.tri(at(i + 1, j), at(i, j + 1), at(i + 1, j + 1));
    }
    return this;
  }
  /** Closed prism from a flat outline (counter-clockwise in a, b), thick along c. */
  block(lo: number[], hi: number[]) {
    const v = (i: number) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
    for (const [a, b, c, d] of [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]) { this.tri(v(a), v(b), v(c)); this.tri(v(a), v(c), v(d)); }
    return this;
  }
  fin(angle: number, pts: [number, number][], t: number) {
    const c = Math.cos(angle), s = Math.sin(angle), at = ([r, y]: number[], k: number) => [r * c - k * t * s, y, r * s + k * t * c];
    for (let i = 1; i + 1 < pts.length; i++) { this.tri(at(pts[0], 1), at(pts[i], 1), at(pts[i + 1], 1)); this.tri(at(pts[0], -1), at(pts[i + 1], -1), at(pts[i], -1)); }
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; this.tri(at(p, 1), at(p, -1), at(q, 1)); this.tri(at(q, 1), at(p, -1), at(q, -1)); });
    return this;
  }
  build(): SoupMesh { return { pos: Float32Array.from(this.pos), mat: Uint16Array.from(this.mat), mats: this.mats }; }
}

export const SAMPLES: { id: string; name: string; size: number; make: () => SoupMesh }[] = [
  { id: 'duck', name: 'Duck', size: 24, make: () => {
    const b = new Builder();
    b.tint('#F7C80F').ball([0, 3.1, 0], [4.6, 3.2, 3.4]).ball([2.9, 7.6, 0], [2.4, 2.4, 2.4]).lathe([[0, 0], [2.1, 0], [1.7, 3], [0, 3]], [2.4, 4, 0]);
    b.ball([-4.3, 4.6, 0], [1.6, 1.5, 1.4]).ball([-0.4, 3.9, 3.1], [2.6, 1.6, 0.8]).ball([-0.4, 3.9, -3.1], [2.6, 1.6, 0.8]);
    b.tint('#D9731A').ball([5.4, 7.1, 0], [1.5, 0.6, 1.3]);
    b.tint('#1B2A34').ball([4.4, 8.4, 1.35], [0.62, 0.62, 0.62]).ball([4.4, 8.4, -1.35], [0.62, 0.62, 0.62]);
    return b.build();
  } },
  { id: 'rocket', name: 'Rocket', size: 34, make: () => {
    const b = new Builder();
    b.tint('#F2F2F2').lathe([[0, 2], [1.9, 2], [2.5, 4], [2.8, 7], [2.6, 10], [2.1, 12.6], [0, 12.6]]);
    b.tint('#C4170C').lathe([[0, 12.6], [2.1, 12.6], [1.4, 14.8], [0.5, 16.6], [0, 17]]);
    for (let i = 0; i < 4; i++) b.fin(i * Math.PI / 2 + Math.PI / 4, [[1.6, 2.2], [4.9, 0], [4.9, 2.2], [2.4, 6]], 0.45);
    b.tint('#606466').lathe([[0, 0.8], [1.6, 0.8], [1.2, 2], [0, 2]]);
    b.tint('#469BC3').ball([0, 9, 2.45], [1.05, 1.05, 0.7]).ball([0, 9, -2.45], [1.05, 1.05, 0.7]);
    return b.build();
  } },
  { id: 'toadstool', name: 'Toadstool', size: 26, make: () => {
    const b = new Builder();
    b.tint('#58AB41').lathe([[0, 0], [5, 0], [4.6, 0.9], [0, 1]]);
    b.tint('#F0E6D0').lathe([[0, 0.6], [2.3, 0.6], [1.7, 3], [1.6, 5.6], [0, 5.6]]);
    b.tint('#C4170C').lathe([[0, 5], [4.9, 5], [5.2, 5.7], [4.9, 7.2], [3.9, 8.8], [2.3, 9.9], [0, 10.3]]);
    b.tint('#F4F4F4');
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; b.ball([4.4 * Math.cos(a), 7.3, 4.4 * Math.sin(a)], [0.8, 0.8, 0.8]); }
    b.ball([0, 10, 0], [1, 0.55, 1]);
    b.tint('#5F3109').block([-0.8, 1, 1.2], [0.8, 3.4, 2.3]);
    return b.build();
  } },
];
export { Builder };
