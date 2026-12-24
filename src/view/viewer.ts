import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, DataTexture, DirectionalLight, DoubleSide, DynamicDrawUsage, Group, HemisphereLight,
  InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh, LineSegments, Matrix4, Mesh, MeshLambertMaterial, MeshStandardMaterial,
  PerspectiveCamera, Plane, PlaneGeometry, RepeatWrapping, Scene, ShaderMaterial, ShadowMaterial, SRGBColorSpace, Vector3, WebGLRenderer, 
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { COLORS } from '../catalog/colors.ts';
import { calm, easeOut } from '../ui/motion.ts';
import { PARTS, turned } from '../catalog/parts.ts';
import { PLATE, bounds } from '../engine/voxelize.ts';
import { rotation, type CleanUp } from '../import/clean.ts';
import type { PackResult, SoupMesh } from '../engine/types.ts';
import { partGeometry, studGeometry } from './partMesh.ts';

export interface BrickView {
  result: PackResult;
  /** Colour per part, after the user's swaps. */
  colors: Int16Array;
  /** Step each part appears in, and the current step. Leave out to show everything. */
  stepOf?: Int32Array; step?: number;
  /** Parts to point out in red. */
  marked?: Set<number>;
  /** Parts of this step that are pushed on from below. */
  below?: Set<number>;
  /** Show only parts that start at or under this height. */
  upTo?: number;
}

const EDGE = /* glsl */ `
attribute mat4 place; attribute vec4 tint; varying vec4 vTint;
void main() { vTint = tint; vec4 v = modelViewMatrix * place * vec4(position, 1.0); v.z += 0.03; gl_Position = projectionMatrix * v; }`;

type Box = [number[], number[]];
export class Viewer {
  scene = new Scene(); camera = new PerspectiveCamera(32, 1, 0.1, 5000);
  renderer: WebGLRenderer; controls: OrbitControls;
  private model = new Group(); private sun = new DirectionalLight(0xffffff, 2.1); private floor: Mesh;
  private queued = false; private sizes: ResizeObserver; private gone = false; private drawn = 0;
  private bricks: { result: PackResult; bodies: Map<number, { mesh: InstancedMesh; edges: LineSegments; cap: number }>; studs: InstancedMesh; owner: Int32Array; full: Uint8Array } | null = null;

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.autoUpdate = false;
    this.camera.position.set(0.62, 0.42, 0.8);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener('change', () => this.draw());
    this.controls.addEventListener('start', () => { this.halt('camera'); this.goal = null; });
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.95;
    this.floor = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new ShadowMaterial({ opacity: 0.16 }));
    this.floor.receiveShadow = true;
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.03;
    this.scene.add(new HemisphereLight(0xffffff, 0xc0cac6, 1.5), new AmbientLight(0xffffff, 0.35), this.sun, this.sun.target, this.floor, this.model);
    this.sizes = new ResizeObserver(() => this.resize()); this.sizes.observe(canvas.parentElement!);
    canvas.addEventListener('webglcontextrestored', () => this.draw());
    this.resize();
  }
  resize() {
    const p = this.canvas.parentElement!, w = p.clientWidth, h = p.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.draw();
  }
  draw() {
    if (this.queued || this.gone) return; this.queued = true;
    requestAnimationFrame((now) => {
      this.queued = false; if (this.gone) return;
      // Lets a turn glide to a stop: while it still moves, this asks for the next picture.
      this.controls.update(Math.min(0.05, (now - this.drawn) / 1000)); this.drawn = now;
      this.renderer.render(this.scene, this.camera);
    });
  }
  /** Free the graphics memory. Browsers allow only a few 3D views at a time. */
  dispose() {
    if (this.gone) return; this.gone = true; for (const s of [...this.tweens.keys()]) this.halt(s);
    this.sizes.disconnect(); this.controls.dispose(); this.clear(); this.renderer.dispose(); this.renderer.forceContextLoss();
  }
  spin(on: boolean) { this.controls.autoRotate = on && !calm(); this.draw(); }

  private tweens = new Map<string, number>();
  /** Runs f from 0 to 1. Goes straight to the end when motion is unwanted or nobody can see it. */
  private tween(slot: string, ms: number, f: (t: number) => void) {
    this.halt(slot); if (calm() || document.hidden) { f(1); return; }
    const t0 = performance.now(), go = (now: number) => { const t = Math.max(0, Math.min(1, (now - t0) / ms)); if (t < 1) this.tweens.set(slot, requestAnimationFrame(go)); else this.tweens.delete(slot); f(t); };
    this.tweens.set(slot, requestAnimationFrame(go));
  }
  private halt(slot: string) { const id = this.tweens.get(slot); if (id !== undefined) cancelAnimationFrame(id); this.tweens.delete(slot); }
  /** Look at a box standing on the ground. */
  frame(size: [number, number, number], keepAngle = false) {
    this.halt('camera'); this.goal = null; this.all = [[-size[0] / 2, 0, -size[2] / 2], [size[0] / 2, size[1], size[2] / 2]]; this.lastFit = 0;
    const c = new Vector3(0, size[1] / 2, 0), r = Math.hypot(...size) / 2;
    const fov = (this.camera.fov * Math.PI) / 180, half = Math.min(fov / 2, Math.atan(Math.tan(fov / 2) * this.camera.aspect));
    const dir = keepAngle ? this.camera.position.clone().sub(this.controls.target).normalize() : new Vector3(0.62, 0.42, 0.8).normalize();
    this.camera.position.copy(c).addScaledVector(dir, (r / Math.sin(half)) * 1.02);
    this.camera.near = r / 50; this.camera.far = r * 40; this.camera.updateProjectionMatrix();
    this.controls.target.copy(c); this.controls.minDistance = r * 0.25; this.controls.maxDistance = r * 14; this.controls.update();
    this.sun.position.set(r * 1.1, r * 2.4, r * 1.3).add(c); this.sun.target.position.copy(c);
    const s = this.sun.shadow.camera; s.left = s.bottom = -r * 1.3; s.right = s.top = r * 1.3; s.near = 0.1; s.far = r * 6; s.updateProjectionMatrix();
    this.floor.scale.setScalar(r * 12);
    this.shadow(); this.draw();
  }
  private shadow() { this.renderer.shadowMap.needsUpdate = true; }
  clear() {
    this.model.traverse((o) => {
      const m = o as Mesh; if (o instanceof InstancedMesh) o.dispose();
      if (m.material) for (const x of [m.material].flat()) { (x as MeshLambertMaterial).map?.dispose(); x.dispose(); }
      if (m.userData.own) m.geometry.dispose();
    });
    this.model.clear(); this.model.rotation.set(0, 0, 0); this.model.position.set(0, 0, 0); this.bricks = null;
  }

  // ------------------------------------------------------------ source model

  private soup: { group: Group; pos: Float32Array; planes: Plane[] } | null = null;
  showMesh(m: SoupMesh) {
    this.clear(); this.soup = null;
    const n = m.mat.length, byMat = new Map<number, number[]>(), planes = Array.from({ length: 6 }, () => new Plane());
    for (let t = 0; t < n; t++) (byMat.get(m.mat[t]) ?? byMat.set(m.mat[t], []).get(m.mat[t])!).push(t);
    const inner = new Group();
    for (const [mi, list] of byMat) {
      const g = new BufferGeometry(), pos = new Float32Array(list.length * 9), mat = m.mats[mi];
      list.forEach((t, i) => pos.set(m.pos.subarray(t * 9, t * 9 + 9), i * 9));
      g.setAttribute('position', new BufferAttribute(pos, 3));
      const o = new MeshLambertMaterial({ side: DoubleSide, clippingPlanes: planes });
      o.color.setRGB(mat.color[0] / 255, mat.color[1] / 255, mat.color[2] / 255, SRGBColorSpace);
      if (m.col) {
        const c = new Float32Array(list.length * 9), k = new Color();
        list.forEach((t, i) => { for (let v = 0; v < 3; v++) { const q = t * 9 + v * 3; k.setRGB(m.col![q] / 255, m.col![q + 1] / 255, m.col![q + 2] / 255, SRGBColorSpace); c.set([k.r, k.g, k.b], i * 9 + v * 3); } });
        g.setAttribute('color', new BufferAttribute(c, 3)); o.vertexColors = true;
      }
      if (mat.tex && m.uv) {
        const uv = new Float32Array(list.length * 6);
        list.forEach((t, i) => uv.set(m.uv!.subarray(t * 6, t * 6 + 6), i * 6));
        if (mat.tex.flipY) for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i];
        g.setAttribute('uv', new BufferAttribute(uv, 2));
        const x = new DataTexture(new Uint8Array(mat.tex.data.buffer as ArrayBuffer, mat.tex.data.byteOffset, mat.tex.data.length), mat.tex.w, mat.tex.h);
        x.colorSpace = SRGBColorSpace; x.wrapS = x.wrapT = RepeatWrapping; x.generateMipmaps = true; x.minFilter = 1008; x.magFilter = 1006; x.needsUpdate = true; o.map = x;
      }
      g.computeVertexNormals();
      const mesh = new Mesh(g, o); mesh.userData.own = true; mesh.castShadow = true; inner.add(mesh);
    }
    this.model.add(inner); this.soup = { group: inner, pos: m.pos, planes };
  }
  /** Show the clean-up without recomputing the model. */
  aim(c: CleanUp, reframe: boolean) {
    const s = this.soup; if (!s) return;
    const r = rotation(c), m = new Matrix4().set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1);
    const p = new Float32Array(s.pos.length), P = s.pos;
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) p[i + k] = r[k * 3] * P[i] + r[k * 3 + 1] * P[i + 1] + r[k * 3 + 2] * P[i + 2];
    const { lo, hi } = bounds(p), d = hi.map((v, a) => v - lo[a]);
    const a = c.crop.map(([q], i) => lo[i] + q * d[i]), b = c.crop.map(([, q], i) => lo[i] + q * d[i]);
    const off = new Vector3(-(a[0] + b[0]) / 2, -a[1], -(a[2] + b[2]) / 2);
    s.group.matrixAutoUpdate = false; s.group.matrix.copy(m).setPosition(off); s.group.matrixWorldNeedsUpdate = true;
    const E = Math.max(...d) * 1e-4;
    for (let i = 0; i < 3; i++) {
      const n = new Vector3().setComponent(i, 1), o = off.getComponent(i);
      s.planes[i * 2].set(n.clone(), -(a[i] + o) + E); s.planes[i * 2 + 1].set(n.clone().negate(), b[i] + o + E);
    }
    if (reframe) this.frame([b[0] - a[0], b[1] - a[1], b[2] - a[2]], true); else { this.shadow(); this.draw(); }
  }

  // ------------------------------------------------------------ bricks

  showBricks(v: BrickView, reframe: boolean) { this.halt('reveal'); this.halt('fall'); this.place(v, reframe); }
  /** The build grows from the ground up. */
  reveal(v: BrickView, ms = 1100) {
    this.halt('reveal'); this.halt('fall'); const H = v.result.H; let at = -1;
    if (v.result.parts.length > 5000 || calm() || document.hidden) { this.place(v, true); return; }
    this.place({ ...v, upTo: -1 }, true);
    this.tween('reveal', ms, (t) => { const y = t === 1 ? H : Math.floor(easeOut(t) * H); if (y !== at) { at = y; this.place(t === 1 ? v : { ...v, upTo: y }, false); } });
  }
  private falling: { at: { array: ArrayLike<number>; needsUpdate: boolean }; k: number; y: number; n: number; from: number }[] = [];
  /** The new parts of a step come down onto the build, or up from below. */
  fall() {
    const f = this.falling, n = f.length ? f[f.length - 1].n + 1 : 0; if (!n) return;
    const gap = Math.min(45, 260 / n), one = 340, all = one + gap * (n - 1);
    const put = (t: number) => {
      for (const q of f) { const u = Math.max(0, Math.min(1, (t * all - q.n * gap) / one)); (q.at.array as Float32Array)[q.k * 16 + 13] = q.y + q.from * (1 - easeOut(u)); q.at.needsUpdate = true; }
      this.shadow(); this.draw();
    };
    put(0); this.tween('fall', all, put);
  }
  private place(v: BrickView, reframe: boolean) {
    const r = v.result;
    if (this.bricks?.result !== r) this.makeBricks(r);
    const b = this.bricks!, N = r.parts.length, { W, D, H } = r, L = W * D;
    const cur = v.step ?? Infinity, top = v.upTo ?? Infinity, shown = (i: number) => (!v.stepOf || v.stepOf[i] <= cur) && r.parts[i].y <= top;
    const falling: typeof this.falling = this.falling = []; let order = -1;
    const m = new Matrix4(), col = new Color(), pale = new Color('#EEF2F0'), fresh = !!v.stepOf && cur !== Infinity;
    const count = new Map<number, number>(); let studs = 0;
    const open = (x: number, y: number, z: number) => {
      if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) return true;
      const c = x + z * W + y * L, o = b.owner[c];
      return o < 0 || !b.full[c] || !shown(o);
    };
    const sc = b.studs.instanceColor!;
    for (let i = 0; i < N; i++) {
      if (!shown(i)) continue;
      const p = r.parts[i], t = turned(p.part, p.rot);
      let seen = false;
      for (let k = 0; k < t.n && !seen; k++) {
        const x = p.x + t.dx[k], y = p.y + t.dy[k], z = p.z + t.dz[k];
        seen = open(x + 1, y, z) || open(x - 1, y, z) || open(x, y, z + 1) || open(x, y, z - 1) || open(x, y + 1, z) || open(x, y - 1, z);
      }
      if (!seen) continue;
      const isNew = !fresh || v.stepOf![i] === cur;
      col.set(COLORS[v.colors[i]].hex);
      const dark = col.r + col.g + col.b < 0.25;
      if (v.marked?.size) { if (v.marked.has(i)) col.set('#E5261F'); else col.lerp(pale, 0.72); }
      else if (!isNew) col.lerp(pale, 0.68);
      let under = false; for (let k = 0; k < t.n && !under; k++) under = t.dy[k] === 0 && open(p.x + t.dx[k], p.y - 1, p.z + t.dz[k]);
      const kind = p.part * 2 + Number(under), e = b.bodies.get(kind)!, k = count.get(kind) ?? 0; count.set(kind, k + 1);
      m.makeRotationY((p.rot * Math.PI) / 2).setPosition(p.x + t.w / 2 - W / 2, p.y * PLATE, p.z + t.d / 2 - D / 2);
      e.mesh.setMatrixAt(k, m); e.mesh.setColorAt(k, col);
      const g = e.edges.geometry as InstancedBufferGeometry;
      (g.attributes.place as InstancedBufferAttribute).array.set(m.elements, k * 16);
      const strong = fresh && isNew, from = v.below?.has(i) ? -2.2 : 2.6;
      if (strong) { order++; for (const at of [e.mesh.instanceMatrix, g.attributes.place as InstancedBufferAttribute]) falling.push({ at, k, y: p.y * PLATE, n: order, from }); }
      (g.attributes.tint as InstancedBufferAttribute).array.set(dark && isNew ? [0.75, 0.8, 0.85, strong ? 0.75 : 0.28] : [0.05, 0.08, 0.12, strong ? 0.95 : isNew ? 0.3 : 0.13], k * 4);
      for (const [a, c] of t.studs) {
        const x = p.x + a, y = p.y + t.h, z = p.z + c;
        if (!open(x, y, z) && y < H) continue;
        m.makeTranslation(x + 0.5 - W / 2, y * PLATE - 0.005, z + 0.5 - D / 2);
        b.studs.setMatrixAt(studs, m); if (strong) falling.push({ at: b.studs.instanceMatrix, k: studs, y: y * PLATE - 0.005, n: order, from }); sc.setXYZ(studs++, col.r, col.g, col.b);
      }
    }
    for (const [part, e] of b.bodies) {
      const n = count.get(part) ?? 0; e.mesh.count = n; e.mesh.visible = e.edges.visible = n > 0;
      e.mesh.instanceMatrix.needsUpdate = true; if (e.mesh.instanceColor) e.mesh.instanceColor.needsUpdate = true;
      const g = e.edges.geometry as InstancedBufferGeometry; g.instanceCount = n; g.attributes.place.needsUpdate = true; g.attributes.tint.needsUpdate = true;
    }
    b.studs.count = studs; b.studs.instanceMatrix.needsUpdate = true; sc.needsUpdate = true;
    if (reframe) this.frame([W, H * PLATE, D]); else { this.shadow(); this.draw(); }
  }

  private makeBricks(r: PackResult) {
    this.clear(); this.soup = null;
    const total = new Map<number, number>(); let studs = 0;
    const L = r.W * r.D, owner = new Int32Array(L * r.H).fill(-1), full = new Uint8Array(L * r.H);
    r.parts.forEach((p, i) => {
      total.set(p.part, (total.get(p.part) ?? 0) + 1); const t = turned(p.part, p.rot); studs += t.studs.length;
      for (let k = 0; k < t.n; k++) { const c = p.x + t.dx[k] + (p.z + t.dz[k]) * r.W + (p.y + t.dy[k]) * L; owner[c] = i; full[c] = t.bits[k] === 0xffffffff ? 1 : 0; }
    });
    const bodies = new Map<number, { mesh: InstancedMesh; edges: LineSegments; cap: number }>();
    const plastic = () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    // Two versions of each part: closed, and with its hollow underside for where that can be seen.
    for (const [part, cap] of total) for (const under of [false, true]) {
      const { body, edges } = partGeometry(part, under), mesh = new InstancedMesh(body, plastic(), cap);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage); mesh.setColorAt(0, new Color(1, 1, 1));
      mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
      const g = new InstancedBufferGeometry(); g.setAttribute('position', edges.attributes.position);
      g.setAttribute('place', new InstancedBufferAttribute(new Float32Array(cap * 16), 16)); g.setAttribute('tint', new InstancedBufferAttribute(new Float32Array(cap * 4), 4));
      const e = new LineSegments(g, new ShaderMaterial({ vertexShader: EDGE, fragmentShader: 'varying vec4 vTint; void main() { gl_FragColor = vTint; }', transparent: true, depthWrite: false }));
      e.frustumCulled = false; e.userData.own = true; e.renderOrder = 1;
      this.model.add(mesh, e); bodies.set(part * 2 + Number(under), { mesh, edges: e, cap });
    }
    const s = new InstancedMesh(studGeometry(), plastic(), Math.max(1, studs));
    s.setColorAt(0, new Color(1, 1, 1)); s.castShadow = false; s.receiveShadow = true; s.frustumCulled = false;
    this.model.add(s);
    this.bricks = { result: r, bodies, studs: s, owner, full };
  }

  /** Picture of the current scene at a fixed size, for the PDF, zoomed to a box (or to everything). */
  snapshot(w: number, h: number, box?: Box): string {
    for (const s of [...this.tweens.keys()]) this.halt(s); this.goal = null;
    const ratio = this.renderer.getPixelRatio(), cam = this.camera, aspect = cam.aspect, old = this.scene.background, from = cam.position.clone(), target = this.controls.target.clone();
    this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
    const f = this.fit(box ?? this.all); cam.position.copy(f.at).addScaledVector(from.clone().sub(target).normalize(), f.distance); cam.lookAt(f.at); cam.updateMatrixWorld();
    this.scene.background = new Color('#FFFFFF');
    this.shadow(); this.renderer.render(this.scene, cam);
    const url = this.canvas.toDataURL('image/jpeg', 0.86);
    this.scene.background = old; cam.aspect = aspect; cam.position.copy(from); cam.lookAt(target); cam.updateProjectionMatrix(); this.renderer.setPixelRatio(ratio);
    return url;
  }
  private all: Box = [[-1, 0, -1], [1, 1, 1]]; private lastFit = 0;
  /** Where to look and how far to stand back so a box fills the picture from the current angle. */
  private fit([lo, hi]: Box) {
    const at = new Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2), back = this.camera.position.clone().sub(this.controls.target).normalize();
    const right = new Vector3(0, 1, 0).cross(back).normalize(), up = back.clone().cross(right), tv = Math.tan((this.camera.fov * Math.PI) / 360), th = tv * this.camera.aspect; let distance = 0;
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) { const v = new Vector3(x, y, z).sub(at); distance = Math.max(distance, v.dot(back) + Math.max(Math.abs(v.dot(right)) / th, Math.abs(v.dot(up)) / tv)); }
    return { at, distance: distance * 1.06 };
  }
  private goal: { at: Vector3; pos: Vector3 } | null = null;
  /** Move along with the build, keeping the angle and zoom the user chose. */
  follow(box: Box, fresh: boolean) {
    // While still gliding, continue from where it was heading.
    const pos = this.goal?.pos ?? this.camera.position.clone(), look = this.goal?.at ?? this.controls.target.clone();
    const f = this.fit(box), dist = pos.distanceTo(look), back = pos.clone().sub(look).normalize(), zoom = fresh || !this.lastFit ? 1 : Math.max(0.2, Math.min(4, dist / this.lastFit));
    const goal = this.goal = { at: f.at, pos: f.at.clone().addScaledVector(back, f.distance * zoom) }, p0 = this.camera.position.clone(), t0 = this.controls.target.clone();
    this.controls.minDistance = f.distance * 0.1; this.lastFit = f.distance;
    this.tween('camera', 420, (t) => { const e = easeOut(t); this.camera.position.lerpVectors(p0, goal.pos, e); this.controls.target.lerpVectors(t0, goal.at, e); if (t === 1) this.goal = null; this.draw(); });
  }
}

/** The part of the model worth looking at in a step: what is built so far, or just its top when that is tall. */
export function stepBox(r: PackResult, stepOf: Int32Array, step: number): Box {
  const a = [r.W, r.D], b = [0, 0]; let top = 0;
  r.parts.forEach((p, i) => { if (stepOf[i] > step) return; const t = turned(p.part, p.rot); a[0] = Math.min(a[0], p.x); a[1] = Math.min(a[1], p.z); b[0] = Math.max(b[0], p.x + t.w); b[1] = Math.max(b[1], p.z + t.d); top = Math.max(top, (p.y + t.h) * PLATE); });
  // Not closer than about ten studs, so a first small part is not blown up.
  for (const k of [0, 1]) { const more = Math.max(0, 10 - (b[k] - a[k])) / 2; a[k] -= more; b[k] += more; }
  return [[a[0] - r.W / 2, Math.max(0, top - Math.max(b[0] - a[0], b[1] - a[1]) * 0.9), a[1] - r.D / 2], [b[0] - r.W / 2, top + 0.3, b[1] - r.D / 2]];
}

/** Small pictures of parts for the lists. */
export class Thumbs {
  private r: WebGLRenderer | null = null; private seen = new Map<string, string>(); private scene = new Scene(); private cam = new PerspectiveCamera(24, 1, 0.1, 200);
  get(part: number, hex: string): string {
    const key = part + hex, hit = this.seen.get(key); if (hit) return hit;
    if (!this.r) {
      this.r = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); this.r.setPixelRatio(1); this.r.setSize(112, 112, false);
      const l = new DirectionalLight(0xffffff, 2.2); l.position.set(3, 6, 4); this.scene.add(new HemisphereLight(0xffffff, 0xb8c4cf, 1.8), l);
    }
    const p = PARTS[part], { body, edges } = partGeometry(part), g = new Group();
    const mat = new MeshStandardMaterial({ color: hex, roughness: 0.45 });
    g.add(new Mesh(body, mat));
    const lum = new Color(hex), dark = lum.r + lum.g + lum.b < 0.25;
    const em = new ShaderMaterial({ vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);gl_Position.z-=0.0005*gl_Position.w;}', fragmentShader: `void main(){gl_FragColor=vec4(${dark ? '0.7,0.75,0.8,0.7' : '0.05,0.08,0.12,0.55'});}`, transparent: true });
    g.add(new LineSegments(edges, em));
    p.studs.forEach((on, i) => { if (on) { const s = new Mesh(studGeometry(), mat); s.position.set((i % p.w) + 0.5 - p.w / 2, p.h * PLATE, Math.floor(i / p.w) + 0.5 - p.d / 2); g.add(s); } });
    // Upside-down slopes are easier to recognise from lower down.
    const low = p.group === 'invslope', rad = Math.hypot(p.w, p.d, p.h * PLATE + 0.2) / 2, c = new Vector3(0, (p.h * PLATE) / 2, 0);
    this.cam.position.copy(c).addScaledVector(new Vector3(low ? 0.8 : 0.62, low ? 0.05 : 0.62, 0.85).normalize(), (rad / Math.sin((12 * Math.PI) / 180)) * 1.0);
    this.cam.lookAt(c); this.scene.add(g); this.r.render(this.scene, this.cam); this.scene.remove(g);
    const url = this.r.domElement.toDataURL(); mat.dispose(); em.dispose(); this.seen.set(key, url);
    return url;
  }
}
