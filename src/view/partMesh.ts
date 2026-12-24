import { BufferAttribute, BufferGeometry, CylinderGeometry, EdgesGeometry, ExtrudeGeometry, Shape, ShapeUtils, Vector2, Vector3 } from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PARTS, type PartDef } from '../catalog/parts.ts';
import { PLATE } from '../engine/voxelize.ts';

/** Hairline between neighbouring parts, in studs. */
const GAP = 0.012;
const cache = new Map<number, { body: BufferGeometry; edges: BufferGeometry }>();

function extrude(pts: [number, number][], depth: number) {
  const s = new Shape(); pts.forEach(([a, b], i) => (i ? s.lineTo(a, b) : s.moveTo(a, b)));
  return new ExtrudeGeometry(s, { depth, bevelEnabled: false });
}

/** Real measures of the underside, in studs of 8 mm: wall, roof, tube between four studs, pin between two. */
const WALL = 0.19, ROOF = 0.13, TUBE = 0.407, BORE = 0.3, PIN = 0.2;
/** How dark the deepest part of the hollow gets; no light source reaches in there. */
const DEEP = 0.5;
type P3 = [number, number, number];

/** The hollow under a part: rim, inner walls, ceiling, tubes and pins. Same space as the body before centring. */
function hollow(p: PartDef, pos: number[], shade: number[]) {
  const s = p.shape, h = p.h * PLATE, dim = (y: number) => 1 - (1 - DEEP) * Math.min(1, y / 0.45);
  /** Triangle that faces `to`. */
  const tri = (a: P3, b: P3, c: P3, to: P3) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const out = (u[1] * v[2] - u[2] * v[1]) * to[0] + (u[2] * v[0] - u[0] * v[2]) * to[1] + (u[0] * v[1] - u[1] * v[0]) * to[2];
    for (const q of out < 0 ? [a, c, b] : [a, b, c]) { pos.push(...q); shade.push(dim(q[1])); }
  };
  const quad = (a: P3, b: P3, c: P3, d: P3, to: P3) => { tri(a, b, c, to); tri(a, c, d, to); }, DOWN: P3 = [0, -1, 0];
  let outer: [number, number][], ceil: (z: number) => number, cuts: number[] = [];
  if (s.kind === 'prism') { outer = s.outline; ceil = () => h - ROOF; }
  else if (s.kind === 'profile') {
    const line = s.outline, floor = line.filter(([, y]) => y === 0).map(([z]) => z), z1 = Math.max(...floor);
    const top = (z: number) => { let y = 0; line.forEach(([za, ya], i) => { const [zb, yb] = line[(i + 1) % line.length]; if (za !== zb && z >= Math.min(za, zb) && z <= Math.max(za, zb)) y = Math.max(y, ya + ((yb - ya) * (z - za)) / (zb - za)); }); return y * PLATE; };
    outer = [[0, 0], [p.w, 0], [p.w, z1], [0, z1]]; ceil = (z) => Math.max(0.05, top(z) - ROOF);
    cuts = [...new Set(line.map(([z]) => z))].filter((z) => z > WALL + 0.01 && z < z1 - WALL - 0.01).sort((a, b) => a - b);
  } else { outer = [[0, 0], [p.w, 0], [p.w, p.d], [0, p.d]]; ceil = s.kind === 'box' ? () => h - ROOF : () => 0.5 * PLATE; }

  // Move every side of the outline inwards by the wall thickness.
  const n = outer.length, turn = Math.sign(outer.reduce((v, [x, z], i) => { const [a, b] = outer[(i + 1) % n]; return v + x * b - a * z; }, 0));
  const inner = outer.map(([x, z], i): [number, number] => {
    const [ax, az] = outer[(i + n - 1) % n], [bx, bz] = outer[(i + 1) % n], side = (dx: number, dz: number) => { const l = Math.hypot(dx, dz) || 1; return [(-dz / l) * turn, (dx / l) * turn]; };
    const [ux, uz] = side(x - ax, z - az), [vx, vz] = side(bx - x, bz - z), k = WALL / Math.max(0.35, 1 + ux * vx + uz * vz);
    return [x + (ux + vx) * k, z + (uz + vz) * k];
  });
  const flat = (l: [number, number][]) => l.map(([x, z]) => new Vector2(x, z)), all = [...outer, ...inner];
  for (const f of ShapeUtils.triangulateShape(flat(outer), [flat(inner)])) { const [a, b, c] = f.map((q): P3 => [all[q][0], 0, all[q][1]]); tri(a, b, c, DOWN); }
  // Inner walls, following the ceiling where that slopes.
  inner.forEach(([x, z], i) => {
    const [a, b] = inner[(i + 1) % n], to: P3 = [(-(b - z)) * turn, 0, (a - x) * turn], stops = [0, ...(Math.abs(b - z) < 1e-6 ? [] : cuts.map((c) => (c - z) / (b - z)).filter((t) => t > 0 && t < 1).sort((q, r) => q - r)), 1];
    for (let k = 0; k + 1 < stops.length; k++) { const [q, r] = [stops[k], stops[k + 1]].map((t) => [x + (a - x) * t, z + (b - z) * t]); quad([q[0], 0, q[1]], [r[0], 0, r[1]], [r[0], ceil(r[1]), r[1]], [q[0], ceil(q[1]), q[1]], to); }
  });
  if (cuts.length) {
    const zs = [inner[0][1], ...cuts, inner[2][1]], x0 = inner[0][0], x1 = inner[1][0];
    for (let k = 0; k + 1 < zs.length; k++) quad([x0, ceil(zs[k]), zs[k]], [x1, ceil(zs[k]), zs[k]], [x1, ceil(zs[k + 1]), zs[k + 1]], [x0, ceil(zs[k + 1]), zs[k + 1]], DOWN);
  } else for (const f of ShapeUtils.triangulateShape(flat(inner), [])) { const [a, b, c] = f.map((q): P3 => [inner[q][0], ceil(inner[q][1]), inner[q][1]]); tri(a, b, c, DOWN); }

  // Tubes sit between four studs, pins between two studs of a part that is one stud wide.
  const round = (x: number, z: number, r: number, bore: number, seg: number) => {
    const at = (i: number, q: number): [number, number] => { const a = (i / seg) * Math.PI * 2; return [x + q * Math.cos(a), z + q * Math.sin(a)]; };
    for (let i = 0; i < seg; i++) {
      const [ax, az] = at(i, r), [bx, bz] = at(i + 1, r), to: P3 = [(ax + bx) / 2 - x, 0, (az + bz) / 2 - z];
      quad([ax, 0, az], [bx, 0, bz], [bx, ceil(bz), bz], [ax, ceil(az), az], to);
      if (!bore) { tri([x, 0, z], [ax, 0, az], [bx, 0, bz], DOWN); continue; }
      const [cx, cz] = at(i, bore), [dx, dz] = at(i + 1, bore);
      quad([ax, 0, az], [bx, 0, bz], [dx, 0, dz], [cx, 0, cz], DOWN);
      quad([cx, 0, cz], [dx, 0, dz], [dx, ceil(dz), dz], [cx, ceil(cz), cz], [-to[0], 0, -to[2]]);
    }
  };
  const on = (x: number, z: number) => p.sockets[x + z * p.w];
  for (let z = 1; z < p.d; z++) for (let x = 1; x < p.w; x++) if (on(x, z) && on(x - 1, z) && on(x, z - 1) && on(x - 1, z - 1)) round(x, z, TUBE, BORE, 14);
  if (p.d === 1) for (let x = 1; x < p.w; x++) { if (on(x, 0) && on(x - 1, 0)) round(x, 0.5, PIN, 0, 10); }
  else if (p.w === 1) for (let z = 1; z < p.d; z++) if (on(0, z) && on(0, z - 1)) round(0.5, z, PIN, 0, 10);
}

/** Body of a part centred on its footprint, bottom at 0. Units: studs. `open` adds the real hollow underside. */
export function partGeometry(i: number, open = false) {
  const key = i * 2 + Number(open), hit = cache.get(key); if (hit) return hit;
  const p = PARTS[i], h = p.h * PLATE, s = p.shape;
  let g: BufferGeometry;
  if (s.kind === 'profile') {
    g = extrude(s.outline.map(([z, y]) => [z, y * PLATE]), p.w); // (z, y) drawn flat, pushed along x
    const a = g.attributes.position;
    for (let k = 0; k < a.count; k++) a.setXYZ(k, p.w - a.getZ(k), a.getY(k), a.getX(k));
  } else if (s.kind === 'prism') {
    g = extrude(s.outline, h);
    const a = g.attributes.position;
    for (let k = 0; k < a.count; k++) a.setXYZ(k, a.getX(k), h - a.getZ(k), a.getY(k));
  } else if (s.kind === 'cornerOut') {
    const l = 0.5 * PLATE;
    g = new ConvexGeometry([[0, 0, 0], [2, 0, 0], [0, 0, 2], [2, 0, 2], [0, h, 0], [1, h, 0], [0, h, 1], [1, h, 1], [2, l, 0], [0, l, 2], [2, l, 2]].map((v) => new Vector3(...(v as [number, number, number]))));
  } else if (s.kind === 'cornerIn') {
    const wall: [number, number][] = [[0, 0], [2, 0], [2, 0.5 * PLATE], [1, h], [0, h]];
    const a = extrude(wall, 2), b = extrude(wall, 2), A = a.attributes.position, B = b.attributes.position;
    for (let k = 0; k < A.count; k++) A.setXYZ(k, 2 - A.getZ(k), A.getY(k), A.getX(k));
    for (let k = 0; k < B.count; k++) B.setXYZ(k, B.getX(k), B.getY(k), B.getZ(k));
    g = mergeGeometries([a, b]);
  } else {
    g = extrude([[0, 0], [p.d, 0], [p.d, h], [0, h]], p.w);
    const a = g.attributes.position;
    for (let k = 0; k < a.count; k++) a.setXYZ(k, p.w - a.getZ(k), a.getY(k), a.getX(k));
  }
  g = g.index ? g.toNonIndexed() : g;
  g.deleteAttribute('uv');
  const old = g.attributes.position; let pos: number[] = [], shade: number[] = [];
  for (let t = 0; t < old.count; t += 3) {
    // The flat bottom makes way for the hollow.
    if (open && old.getY(t) + old.getY(t + 1) + old.getY(t + 2) < 1e-6) continue;
    for (let k = t; k < t + 3; k++) { pos.push(old.getX(k), old.getY(k), old.getZ(k)); shade.push(1); }
  }
  if (open) hollow(p, pos, shade);
  g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3)); g.setAttribute('color', new BufferAttribute(Float32Array.from(shade.flatMap((v) => [v, v, v])), 3));
  g.translate(-p.w / 2, 0, -p.d / 2);
  g.scale((p.w - GAP * 2) / p.w, (h - GAP) / h, (p.d - GAP * 2) / p.d);
  // Smooth the curved faces, keep the corners sharp.
  creaseNormals(g);
  const edges = new EdgesGeometry(g, 35);
  const r = { body: g, edges }; cache.set(key, r);
  return r;
}

function creaseNormals(g: BufferGeometry) {
  const p = g.attributes.position, n = new Float32Array(p.count * 3), face: Vector3[] = [], at = new Map<string, number[]>();
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let t = 0; t < p.count / 3; t++) {
    a.fromBufferAttribute(p, t * 3); b.fromBufferAttribute(p, t * 3 + 1); c.fromBufferAttribute(p, t * 3 + 2);
    face.push(b.clone().sub(a).cross(c.clone().sub(a)));
    for (const [k, v] of [a, b, c].entries()) { const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`; (at.get(key) ?? at.set(key, []).get(key)!).push(t * 3 + k); }
  }
  const unit = face.map((f) => f.clone().normalize());
  for (const list of at.values()) for (const i of list) {
    const f = unit[(i / 3) | 0], s = new Vector3();
    for (const j of list) if (unit[(j / 3) | 0].dot(f) > 0.8) s.add(face[(j / 3) | 0]);
    s.normalize(); n.set([s.x, s.y, s.z], i * 3);
  }
  g.setAttribute('normal', new BufferAttribute(n, 3));
}

export const STUD_H = 0.21;
export const studGeometry = (() => {
  let g: BufferGeometry | null = null;
  return () => {
    if (g) return g; g = new CylinderGeometry(0.3, 0.3, STUD_H, 12).translate(0, STUD_H / 2, 0);
    return g.setAttribute('color', new BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
  };
})();
