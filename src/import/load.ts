import {
  Color, LoadingManager, Matrix4, Mesh, Points, SRGBColorSpace, SkinnedMesh, Vector2, Vector3,
  type BufferGeometry, type Material, type MeshStandardMaterial, type Object3D, type Texture,
} from 'three';
import { lib, Missing } from '../lib.ts';
import type { MaterialData, SoupMesh, TextureData } from '../engine/types.ts';

export const ACCEPT = '.glb,.gltf,.obj,.stl,.ply,.3mf,.zip,.mtl,.bin,.png,.jpg,.jpeg,.webp';
const MODEL = /\.(glb|gltf|obj|stl|ply|3mf)$/i;
const ext = (n: string) => n.split('.').pop()!.toLowerCase();
const leaf = (n: string) => decodeURIComponent(n).split(/[\\/]/).pop()!.toLowerCase();

export class LoadError extends Error {}

const LIBS = {
  zip: () => import('fflate'),
  gltf: () => Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/loaders/DRACOLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]),
  obj: () => Promise.all([import('three/examples/jsm/loaders/OBJLoader.js'), import('three/examples/jsm/loaders/MTLLoader.js')]),
  stl: () => import('three/examples/jsm/loaders/STLLoader.js'),
  ply: () => import('three/examples/jsm/loaders/PLYLoader.js'),
  mf: () => import('three/examples/jsm/loaders/3MFLoader.js'),
};
/** Fetch the readers for all formats ahead of time. */
export const warmLoaders = () => Promise.all(Object.values(LIBS).map((l) => l()));

/** Read one model, or a model with its texture files (loose or zipped). */
export async function loadModel(files: File[]): Promise<{ mesh: SoupMesh; name: string; zUp: boolean }> {
  const all = new Map<string, Uint8Array>();
  for (const f of files) {
    const data = new Uint8Array(await f.arrayBuffer());
    if (ext(f.name) === 'zip') {
      const { unzipSync } = await lib(LIBS.zip);
      let inner: Record<string, Uint8Array>;
      try { inner = unzipSync(data, { filter: (e) => !e.name.endsWith('/') && !e.name.includes('__MACOSX') && e.originalSize < 6e8 }); }
      catch { throw new LoadError('That zip file could not be opened. Try exporting it again.'); }
      for (const [k, v] of Object.entries(inner)) all.set(k, v);
    } else all.set(f.name, data);
  }
  const main = [...all.keys()].filter((k) => MODEL.test(k)).sort((a, b) => all.get(b)!.length - all.get(a)!.length)[0];
  if (!main) throw new LoadError('No 3D model found. Use GLB, glTF, OBJ, STL, PLY or 3MF, or a zip that holds one.');
  const urls: string[] = [], byLeaf = new Map([...all].map(([k, v]) => [leaf(k), v]));
  const manager = new LoadingManager();
  manager.setURLModifier((u) => {
    if (u.startsWith('blob:') || u.startsWith('data:') || u.includes('/draco/')) return u;
    const hit = byLeaf.get(leaf(u));
    // Never reach out to the internet for files a model mentions.
    if (!hit) return 'data:,';
    const b = URL.createObjectURL(new Blob([hit as BlobPart])); urls.push(b); return b;
  });
  const settled = new Promise<void>((ok) => { manager.onLoad = () => ok(); manager.onError = () => {}; });
  let started = false; manager.onStart = () => { started = true; };
  const data = all.get(main)!, buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  try {
    const root = await parse(ext(main), buffer, manager, byLeaf);
    if (started) await Promise.race([settled, new Promise((r) => setTimeout(r, 15000))]);
    const mesh = flatten(root);
    return { mesh, name: leaf(main).replace(/\.\w+$/, ''), zUp: ['stl', '3mf'].includes(ext(main)) };
  } catch (e) {
    if (e instanceof LoadError || e instanceof Missing) throw e;
    console.error(e);
    throw new LoadError(`This ${ext(main).toUpperCase()} file could not be read. It may be damaged or use a feature that is not supported.`);
  } finally { urls.forEach((u) => URL.revokeObjectURL(u)); }
}

async function parse(kind: string, buf: ArrayBuffer, manager: LoadingManager, files: Map<string, Uint8Array>): Promise<Object3D> {
  switch (kind) {
    case 'glb': case 'gltf': {
      const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await lib(LIBS.gltf);
      const draco = new DRACOLoader().setDecoderPath(new URL('draco/', document.baseURI).href);
      const l = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
      const g = await l.parseAsync(kind === 'glb' ? buf : new TextDecoder().decode(buf), '');
      draco.dispose();
      return g.scene;
    }
    case 'obj': {
      const [{ OBJLoader }, { MTLLoader }] = await lib(LIBS.obj);
      const l = new OBJLoader(manager), mtl = [...files.keys()].find((k) => k.endsWith('.mtl'));
      if (mtl) { const m = new MTLLoader(manager).parse(new TextDecoder().decode(files.get(mtl)!), ''); m.preload(); l.setMaterials(m); }
      return l.parse(new TextDecoder().decode(buf));
    }
    case 'stl': { const { STLLoader } = await lib(LIBS.stl); return new Mesh(new STLLoader().parse(buf)); }
    case 'ply': {
      const { PLYLoader } = await lib(LIBS.ply);
      const g = new PLYLoader().parse(buf);
      if (!g.index) throw new LoadError('This PLY file is a cloud of points without a surface. Export the scan as a mesh, for example GLB.');
      return new Mesh(g);
    }
    default: { const { ThreeMFLoader } = await lib(LIBS.mf); return new ThreeMFLoader(manager).parse(buf); }
  }
}

const srgb = (c: number) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));

function readTexture(t: Texture): TextureData | undefined {
  const img = t.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!img?.width) return undefined;
  const k = Math.min(1, 2048 / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  return { w, h, data: x.getImageData(0, 0, w, h).data, flipY: t.flipY };
}

function flatten(root: Object3D): SoupMesh {
  root.updateMatrixWorld(true);
  const meshes: Mesh[] = []; let points = false;
  root.traverse((o) => { if ((o as Mesh).isMesh) meshes.push(o as Mesh); else if ((o as Points).isPoints) points = true; });
  let tris = 0, anyCol = false, anyUv = false;
  for (const m of meshes) { const g = m.geometry; tris += Math.floor((g.index?.count ?? g.attributes.position?.count ?? 0) / 3); anyCol ||= !!g.attributes.color; anyUv ||= !!g.attributes.uv; }
  if (!tris) throw new LoadError(points ? 'This file holds points without a surface. Export the scan as a mesh, for example GLB.' : 'There is no 3D shape in this file.');
  if (tris > 6e6) throw new LoadError(`This model has ${(tris / 1e6).toFixed(1)} million triangles, which is too heavy for a browser. Export it at a lower quality.`);
  const out: SoupMesh = { pos: new Float32Array(tris * 9), mat: new Uint16Array(tris), mats: [], ...(anyCol && { col: new Uint8Array(tris * 9).fill(255) }), ...(anyUv && { uv: new Float32Array(tris * 6) }) };
  const known = new Map<Material, number>(), texs = new Map<Texture, TextureData | undefined>();
  const matOf = (m: Material) => {
    let i = known.get(m); if (i !== undefined) return i;
    const s = m as MeshStandardMaterial, c = (s.color ?? new Color(0.75, 0.75, 0.75)).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
    const d: MaterialData = { color: [c.r * 255, c.g * 255, c.b * 255] };
    if (s.map) { if (!texs.has(s.map)) texs.set(s.map, readTexture(s.map)); d.tex = texs.get(s.map); s.map.updateMatrix(); }
    i = out.mats.push(d) - 1; known.set(m, i); return i;
  };
  const v = new Vector3(), uv2 = new Vector2(); let t = 0;
  for (const m of meshes) {
    const g = m.geometry as BufferGeometry, idx = g.index, n = Math.floor((idx?.count ?? g.attributes.position.count) / 3);
    const flip = new Matrix4().copy(m.matrixWorld).determinant() < 0;
    const list = Array.isArray(m.material) ? m.material : [m.material];
    const skinned = (m as SkinnedMesh).isSkinnedMesh || !!g.morphAttributes.position;
    const { position, uv, color } = g.attributes;
    for (let i = 0; i < n; i++, t++) {
      let mi = 0; if (list.length > 1) { const gr = g.groups.find((q) => i * 3 >= q.start && i * 3 < q.start + q.count); mi = gr?.materialIndex ?? 0; }
      const mat = list[mi] ?? list[0]; out.mat[t] = matOf(mat);
      const map = (mat as MeshStandardMaterial).map;
      for (let k = 0; k < 3; k++) {
        const a = i * 3 + (flip && k ? 3 - k : k), q = idx ? idx.getX(a) : a;
        if (skinned) m.getVertexPosition(q, v); else v.fromBufferAttribute(position, q);
        v.applyMatrix4(m.matrixWorld);
        out.pos[t * 9 + k * 3] = v.x; out.pos[t * 9 + k * 3 + 1] = v.y; out.pos[t * 9 + k * 3 + 2] = v.z;
        if (uv && out.uv) {
          uv2.fromBufferAttribute(uv as never, q);
          if (map) uv2.applyMatrix3(map.matrix);
          out.uv[t * 6 + k * 2] = uv2.x; out.uv[t * 6 + k * 2 + 1] = uv2.y;
        }
        if (color && out.col) { out.col[t * 9 + k * 3] = srgb(color.getX(q)); out.col[t * 9 + k * 3 + 1] = srgb(color.getY(q)); out.col[t * 9 + k * 3 + 2] = srgb(color.getZ(q)); }
      }
    }
  }
  for (const x of out.pos) if (!Number.isFinite(x)) throw new LoadError('This model has broken coordinates and cannot be used.');
  return out;
}
