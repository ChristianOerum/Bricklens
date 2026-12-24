import { BufferAttribute, BufferGeometry, CylinderGeometry, EdgesGeometry, ExtrudeGeometry, Shape, Vector3 } from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PARTS } from '../catalog/parts.ts';
import { PLATE } from '../engine/voxelize.ts';

/** Hairline between neighbouring parts, in studs. */
const GAP = 0.012;
const cache = new Map<number, { body: BufferGeometry; edges: BufferGeometry }>();

function extrude(pts: [number, number][], depth: number) {
  const s = new Shape(); pts.forEach(([a, b], i) => (i ? s.lineTo(a, b) : s.moveTo(a, b)));
  return new ExtrudeGeometry(s, { depth, bevelEnabled: false });
}

/** Body of a part centred on its footprint, bottom at 0. Units: studs. */
export function partGeometry(i: number) {
  const hit = cache.get(i); if (hit) return hit;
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
  g.translate(-p.w / 2, 0, -p.d / 2);
  g.scale((p.w - GAP * 2) / p.w, (h - GAP) / h, (p.d - GAP * 2) / p.d);
  // Smooth the curved faces, keep the corners sharp.
  creaseNormals(g);
  const edges = new EdgesGeometry(g, 35);
  const r = { body: g, edges }; cache.set(i, r);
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
  return () => (g ??= new CylinderGeometry(0.3, 0.3, STUD_H, 12).translate(0, STUD_H / 2, 0));
})();
