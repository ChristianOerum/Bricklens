declare module 'js-aruco2' {
  interface Marker { id: number; corners: { x: number; y: number }[]; hammingDistance: number }
  const lib: { AR: {
    Dictionary: new (name: string) => { codeList: string[]; markSize: number };
    Detector: new (o?: { dictionaryName?: string; maxHammingDistance?: number }) => { detectImage(w: number, h: number, data: Uint8ClampedArray | Uint8Array): Marker[]; grey: { data: Uint8Array } };
  } };
  export default lib;
}
