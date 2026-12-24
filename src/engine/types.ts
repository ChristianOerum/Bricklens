/** Triangle soup in millimetre-free model units, y up. */
export interface TextureData { w: number; h: number; data: Uint8Array | Uint8ClampedArray; flipY: boolean }
export interface MaterialData { color: [number, number, number]; tex?: TextureData }
export interface SoupMesh {
  /** 9 numbers per triangle. */
  pos: Float32Array;
  /** 9 bytes per triangle (sRGB corner colours), optional. */
  col?: Uint8Array;
  /** 6 numbers per triangle, optional. */
  uv?: Float32Array;
  /** Material per triangle. */
  mat: Uint16Array;
  mats: MaterialData[];
}

/** The model on the stud grid. Index = x + z*W + y*W*D. */
export interface CellGrid {
  W: number; D: number; H: number;
  /** 32 fill samples per cell. */
  bits: Uint32Array;
  /** Surface colour per cell (sRGB), valid where has = 1. */
  rgb: Uint8Array;
  has: Uint8Array;
}

export interface PlacedPart {
  part: number; rot: number;
  x: number; y: number; z: number;
  color: number;
}

export interface PackSettings {
  /** Enabled part and colour indexes. */
  parts: number[];
  colors: number[];
  /** 0 = keep every speck, 1 = strongest. */
  smoothing: number;
  /** Largest number of colours to use, 0 = no limit. */
  maxColors: number;
  hollow: 'auto' | 'on' | 'off';
  /** Drop pieces that are not joined to the main model. */
  dropLoose: boolean;
  seed: number;
}

export interface PackResult {
  W: number; D: number; H: number;
  parts: PlacedPart[];
  /** Cells that should be filled but no enabled part fits (x, y, z). */
  gaps: [number, number, number][];
  /** Which connected piece each part belongs to; 0 is the main one. */
  piece: Int32Array;
  pieces: number;
  /** Parts that hold on only from above when you build upward. */
  hanging: Uint8Array;
  /** Parts next to a weak joint. */
  weak: number[];
  tips: boolean;
  dropped: number;
  hollowed: boolean;
  suggestions: string[];
}

export const emptyGrid = (W: number, D: number, H: number): CellGrid => ({
  W, D, H, bits: new Uint32Array(W * D * H), rgb: new Uint8Array(W * D * H * 3), has: new Uint8Array(W * D * H),
});

export function popcount(v: number): number {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
