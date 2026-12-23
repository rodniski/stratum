/** Readers for the two .bin files that scripts/cpu-lab generates. The format is described in lod.ts and layers.ts. */

export async function fetchInflated(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`[cpu-lab] ${url} responded with ${response.status}`);
  return new Response(response.body.pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer();
}

const expAxis = (v: number) => Math.sign(v) * Math.expm1(Math.abs(v));

/** Fields in sequence, in the order of `Field` in kernel/src/splat_cpu.zig: x y z c00 c01 c02 c11 c12 c22 r g b a. */
export function readLod(buffer: ArrayBuffer): { count: number; fields: Float32Array } {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x31444f4c) throw new Error("[cpu-lab] invalid LOD");
  const n = head.getUint32(4, true);
  const bytes = new Uint8Array(buffer);
  const fields = new Float32Array(n * 13);
  const word = (at: number, i: number) => ((bytes[at + i] ?? 0) << 8) | (bytes[at + n + i] ?? 0);

  let at = 32;
  for (let k = 0; k < 3; k++) {
    const lo = head.getFloat32(8 + k * 8, true);
    const hi = head.getFloat32(12 + k * 8, true);
    for (let i = 0; i < n; i++) fields[k * n + i] = expAxis(lo + ((hi - lo) * word(at, i)) / 65535);
    at += n * 2;
  }
  const sigma = Float32Array.from({ length: 256 }, (_, q) => 2 ** ((q / 255) * 19 - 13));
  const deviation = (axis: number, i: number) => sigma[bytes[at + axis * n + i] ?? 0] ?? 0;
  const cross = at + n * 3;
  for (let i = 0; i < n; i++) {
    const [sx, sy, sz] = [deviation(0, i), deviation(1, i), deviation(2, i)];
    const r = (k: number) => ((word(cross + k * n * 2, i) << 16) >> 16) / 32767;
    fields[3 * n + i] = sx * sx;
    fields[4 * n + i] = r(0) * sx * sy;
    fields[5 * n + i] = r(1) * sx * sz;
    fields[6 * n + i] = sy * sy;
    fields[7 * n + i] = r(2) * sy * sz;
    fields[8 * n + i] = sz * sz;
  }
  at = cross + n * 6;
  for (let k = 0; k < 4; k++) for (let i = 0; i < n; i++) fields[(9 + k) * n + i] = (bytes[at + k * n + i] ?? 0) / 255;
  return { count: n, fields };
}

/** Distance in meters of the two layers, front and back. */
export function readDepth(buffer: ArrayBuffer): { width: number; height: number; layers: [Float32Array, Float32Array] } {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x31504544) throw new Error("[cpu-lab] invalid depth map");
  const width = head.getUint16(4, true);
  const height = head.getUint16(6, true);
  const lo = head.getFloat32(8, true);
  const hi = head.getFloat32(12, true);
  const meters = Float32Array.from({ length: 4096 }, (_, q) => Math.exp(lo + ((hi - lo) * q) / 4095));
  const bytes = new Uint8Array(buffer, 16);
  const n = width * height;
  const layer = (k: number) => {
    const out = new Float32Array(n);
    let q = 0;
    for (let i = 0; i < n; i++) {
      const d = ((bytes[k * 2 * n + i] ?? 0) << 8) | (bytes[(k * 2 + 1) * n + i] ?? 0);
      q = i % width === 0 ? d : (q + d) & 0xffff;
      out[i] = meters[q] ?? 0;
    }
    return out;
  };
  return { width, height, layers: [layer(0), layer(1)] };
}
