import sharp from "sharp";
import type { SogMeta } from "../../packages/stratum/src/gpu/sog-loader";

/**
 * Offline SOG v2 decoder, with no GPU and no browser.
 *
 * The math is the same as packages/stratum/src/gpu/sog-loader.ts. What differs is who opens the WebP files: here it is libwebp (via
 * sharp), which returns raw RGBA. Canvas 2D would multiply the color by alpha and spoil sh0.webp and quats.webp.
 */

export interface OfflineScene {
  count: number;
  /** xyz per splat, in kernel space (x right, y up, -z forward). */
  pos: Float32Array;
  /** c00, c01, c02, c11, c12, c22 per splat. */
  cov: Float32Array;
  /** r, g, b, a in 0..1 per splat. */
  color: Float32Array;
}

/** Photo lens (30 mm equivalent on 2000×1125), same as splat-pass.ts. */
const FOCAL = (30 * Math.hypot(2000, 1125)) / Math.hypot(36, 24);
export const LENS_X = 2000 / FOCAL;
export const LENS_Y = 1125 / FOCAL;

const SH_C0 = 0.28209479177387814;
const invLog = (v: number) => (v >= 0 ? Math.exp(v) - 1 : -(Math.exp(-v) - 1));

function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder();
  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("[cpu-lab] invalid .sog: ZIP end record not found");
  const files = new Map<string, Uint8Array>();
  let at = view.getUint32(eocd + 16, true);
  for (let i = view.getUint16(eocd + 10, true); i > 0; i--) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = text.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.slice(start, start + size);
    files.set(name, method === 0 ? raw : Bun.inflateSync(raw));
    at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

export async function loadSogOffline(path: string): Promise<OfflineScene> {
  const files = unzip(new Uint8Array(await Bun.file(path).arrayBuffer()));
  const need = (name: string) => {
    const file = files.get(name);
    if (!file) throw new Error(`[cpu-lab] ${name} is not in the .sog`);
    return file;
  };
  const meta = JSON.parse(new TextDecoder().decode(need("meta.json"))) as SogMeta;
  const rgba = async (name: string) => {
    const { data, info } = await sharp(need(name)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.channels !== 4) throw new Error(`[cpu-lab] ${name} did not decode to RGBA`);
    return data;
  };
  const [lo, hi, quat, scale, sh0] = await Promise.all([
    rgba(meta.means.files[0]),
    rgba(meta.means.files[1]),
    rgba(meta.quats.files[0]),
    rgba(meta.scales.files[0]),
    rgba(meta.sh0.files[0]),
  ]);

  const scales = meta.scales.codebook.map((v) => Math.exp(v));
  const tones = meta.sh0.codebook.map((v) => Math.min(1, Math.max(0, 0.5 + v * SH_C0)));
  let count = 0;
  for (let i = 0; i < meta.count; i++) if (sh0[i * 4 + 3]! >= 4) count++;

  const pos = new Float32Array(count * 3);
  const cov = new Float32Array(count * 6);
  const color = new Float32Array(count * 4);
  const { mins, maxs } = meta.means;
  let n = 0;
  for (let i = 0; i < meta.count; i++) {
    const p = i * 4;
    if (sh0[p + 3]! < 4) continue;
    for (let k = 0; k < 3; k++) {
      const q = (hi[p + k]! << 8) | lo[p + k]!;
      const v = invLog(mins[k]! + (q * (maxs[k]! - mins[k]!)) / 65535);
      pos[n * 3 + k] = k === 0 ? v : -v;
    }
    // Quaternion "smallest three" (w, x, y, z): the missing component is the largest one.
    const c = [0, 1, 2].map((k) => (quat[p + k]! / 255 - 0.5) * Math.SQRT2);
    const missing = Math.sqrt(Math.max(0, 1 - c[0]! ** 2 - c[1]! ** 2 - c[2]! ** 2));
    c.splice(quat[p + 3]! - 252, 0, missing);
    const [w, x, y, z] = c as [number, number, number, number];
    const s = [scales[scale[p]!]!, scales[scale[p + 1]!]!, scales[scale[p + 2]!]!] as const;
    // M = R·S, with the Y and Z rows already flipped into kernel space.
    const m = [
      [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y - w * z) * s[1], 2 * (x * z + w * y) * s[2]],
      [-2 * (x * y + w * z) * s[0], -(1 - 2 * (x * x + z * z)) * s[1], -2 * (y * z - w * x) * s[2]],
      [-2 * (x * z - w * y) * s[0], -2 * (y * z + w * x) * s[1], -(1 - 2 * (x * x + y * y)) * s[2]],
    ] as const;
    const dot = (a: number, b: number) => m[a]![0]! * m[b]![0]! + m[a]![1]! * m[b]![1]! + m[a]![2]! * m[b]![2]!;
    cov.set([dot(0, 0), dot(0, 1), dot(0, 2), dot(1, 1), dot(1, 2), dot(2, 2)], n * 6);
    color.set([tones[sh0[p]!]!, tones[sh0[p + 1]!]!, tones[sh0[p + 2]!]!, sh0[p + 3]! / 255], n * 4);
    n++;
  }
  return { count, pos, cov, color };
}
