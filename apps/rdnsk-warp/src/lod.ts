import type { DecodedSplatScene } from "@stratum/core/gpu/sog-loader";

const LENS_X = 1.2570041;
const LENS_Y = 0.7070648;

/**
 * Picks the most important splats, in an order where any prefix is a valid LOD: raising or lowering the budget is just
 * changing how many are drawn.
 *
 * Importance is opacity × screen area. Cutting only the largest would leave holes, because almost all have the same area (they are
 * the photo's pixels). So importance becomes the chance of getting in first (weighted sampling by Efraimidis and Spirakis),
 * and the sample ends up spread over the whole scene.
 */
export function rankSplats(scene: DecodedSplatScene, keep: number): { gpuData: Float32Array; positions: Float32Array } {
  const { count, gpuData } = scene;
  const rank = new Float32Array(count);
  let random = 0x9e3779b9;
  for (let i = 0; i < count; i++) {
    const p = i * 12;
    const at = (k: number) => gpuData[p + k] ?? 0;
    const z = Math.max(0.05, -at(2));
    const u = at(0) / z;
    const v = at(1) / z;
    const a = at(4) + 2 * u * at(6) + u * u * at(9);
    const b = at(5) + v * at(6) + u * at(8) + u * v * at(9);
    const d = at(7) + 2 * v * at(8) + v * v * at(9);
    const area = Math.sqrt(Math.max(0, a * d - b * b)) / (z * z * LENS_X * LENS_Y);
    // xorshift: the draw comes out the same on every visit, so the painting does too.
    random ^= random << 13;
    random ^= random >>> 17;
    random ^= random << 5;
    const chance = ((random >>> 0) + 1) / 4294967297;
    rank[i] = Math.log(chance) / Math.max(at(3) * area, 1e-12);
  }
  const order = Uint32Array.from({ length: count }, (_, i) => i).sort((a, b) => (rank[b] ?? 0) - (rank[a] ?? 0));
  const n = Math.min(keep, count);
  const out = new Float32Array(n * 12);
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const from = (order[i] ?? 0) * 12;
    out.set(gpuData.subarray(from, from + 12), i * 12);
    positions.set(gpuData.subarray(from, from + 3), i * 3);
  }
  // The color is a u32 inside an f32: copied through the byte buffer, so no NaN gets "fixed" on the way.
  const source = new Uint32Array(gpuData.buffer, gpuData.byteOffset);
  const target = new Uint32Array(out.buffer);
  for (let i = 0; i < n; i++) target[i * 12 + 10] = source[(order[i] ?? 0) * 12 + 10] ?? 0;
  return { gpuData: out, positions };
}
