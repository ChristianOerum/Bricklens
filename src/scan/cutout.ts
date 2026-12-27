// Helper that outlines the object in a picture, starting from a few points that lie on it.
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import binary from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import model from './model/interactive_segmentation.task?url';
import { careful, type Aim, type Points } from './aim.ts';
import { SMALL } from './pipeline.ts';

export interface CutJob { n: number; blob?: Blob; aim?: Aim }
export type CutDone = { n: number; w: number; h: number; like: Uint8Array; sure: number } | { n: number; ready: true } | { n: number; fail: string };

// Nothing may leave the device: this helper can only reach files of the app itself.
const fetched = self.fetch.bind(self);
self.fetch = (what: RequestInfo | URL, how?: RequestInit) => { const url = new URL(what instanceof Request ? what.url : String(what), location.href); return url.origin === location.origin || url.protocol === 'blob:' || url.protocol === 'data:' ? fetched(what, how) : Promise.reject(new Error('Outside connections are off.')); };

const start = (async () => {
  const { InteractiveSegmenter } = await import('@mediapipe/tasks-vision');
  const at = (u: string) => new URL(u, location.href).href;
  return InteractiveSegmenter.createFromOptions({ wasmLoaderPath: at(loader), wasmBinaryPath: at(binary) }, { baseOptions: { modelAssetPath: at(model), delegate: 'CPU' }, canvas: new OffscreenCanvas(1, 1) });
})();
const post = (m: CutDone, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
self.onmessage = async ({ data: { n, blob, aim } }: MessageEvent<CutJob>) => {
  try {
    const tool = await start; if (!blob || !aim) { post({ n, ready: true }); return; }
    const b = await createImageBitmap(blob), f = Math.min(1, SMALL / Math.max(b.width, b.height)), c = new OffscreenCanvas(Math.round(b.width * f), Math.round(b.height * f)), g = c.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, c.width, c.height); b.close();
    tool.setImage(g.getImageData(0, 0, c.width, c.height) as unknown as TexImageSource);
    const segment = (points: Points) => {
      const m = tool.segment(points.map(([x, y, kind = 1]) => ({ brushMode: kind, point: [{ x, y }], isCompleted: true }))), a = m.getAsFloat32Array(), like = new Uint8Array(c.width * c.height);
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) like[x + y * c.width] = 255 * a[Math.floor((x * m.width) / c.width) + Math.floor((y * m.height) / c.height) * m.width];
      m.close(); return like;
    }, { like, sure } = careful(segment, aim, c.width, c.height); post({ n, w: c.width, h: c.height, like, sure }, [like.buffer]);
  } catch (e) { console.error(e); post({ n, fail: (e as Error).message ?? 'failed' }); }
};
