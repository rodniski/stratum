import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { encodeDepth, growNear, inpaint, type Layer, nearSide, renderLayer, sortPoints, splitLayers } from "./layers";
import { buildLod, encodeLod } from "./lod";
import { loadSogOffline } from "./sog-offline";

/**
 * Generates the assets for the CPU-only copies from spring.sog, once: `bun.cmd run build:cpu-assets [lod] [depth]`.
 * With no argument, it builds both. Everything it writes is versioned; run it again only when the scene changes.
 */

const ROOT = resolve(import.meta.dir, "..", "..");
const LOD_DIR = join(ROOT, "apps", "rdnsk-zig-cpu", "src", "assets");
const DEPTH_DIR = join(ROOT, "apps", "rdnsk", "public", "splat");
const LODS = [
  ["spring-lod-40k.bin", 40_000],
  ["spring-lod.bin", 80_000],
  ["spring-lod-120k.bin", 120_000],
] as const;

const want = process.argv.slice(2);
const doing = (name: string) => want.length === 0 || want.includes(name);
const clock = () => `${(performance.now() / 1000).toFixed(1)}s`;
const kb = (bytes: number) => `${(bytes / 1000).toFixed(0)} kB`;

const scene = await loadSogOffline(join(ROOT, "apps", "rdnsk", "public", "splat", "spring.sog"));
console.log(`[cpu-lab] ${scene.count.toLocaleString("en")} splats decoded without GPU (${clock()})`);

if (doing("lod")) {
  mkdirSync(LOD_DIR, { recursive: true });
  for (const [name, target] of LODS) {
    const bin = encodeLod(buildLod(scene, target));
    await Bun.write(join(LOD_DIR, name), bin);
    console.log(`[cpu-lab] ${name}: ${target.toLocaleString("en")} splats, ${kb(bin.length)} (${clock()})`);
  }
}

if (doing("depth")) {
  mkdirSync(DEPTH_DIR, { recursive: true });
  const jpeg = (l: Layer, quality: number) =>
    sharp(l.rgb, { raw: { width: l.width, height: l.height, channels: 3 } }).jpeg({ quality, mozjpeg: true }).toBuffer();
  // Same sizes as in depth_warp.zig.
  const W = 1600;
  const H = 900;
  const surface = renderLayer(scene, W, H, 0);
  inpaint(surface, Uint8Array.from(surface.depth, (v) => (v > 0 ? 1 : 0)));
  const near = surface.depth;
  growNear(near, W, H, 8);
  const { front, back } = splitLayers(scene, W, H, 0.95, near);

  // Only the outlines are see-through. Anywhere else, a thin spot in the paint must not turn into a window.
  const outline = nearSide(near, W, H, 14);
  const matte = Uint8Array.from(front.cover, (v, i) => (outline[i] ? Math.round(Math.min(1, v * 1.04) * 255) : 255));
  // Where the front is nearly empty its color is noise: borrow it from the object, so the edge has no fringe.
  inpaint(front, Uint8Array.from(matte, (v) => (v > 60 ? 1 : 0)));
  front.depth = near;
  const whole = renderLayer(scene, W, H, 0.95);
  for (let i = 0; i < W * H; i++) {
    // Past the edge the object is gone. The painting itself goes there, so the background next to it samples clean colors.
    if (matte[i]! <= 8) for (let k = 0; k < 3; k++) front.rgb[i * 3 + k] = whole.rgb[i * 3 + k]!;
  }
  const points = sortPoints(matte, near, W, H);

  const valid = Uint8Array.from(back.cover, (v, i) => (v > 0.5 && back.depth[i]! > 0 ? 1 : 0));
  const covered = valid.reduce((a, v) => a + v, 0) / valid.length;
  inpaint(back, valid);
  // Filled in from its neighbors, the back can never end up ahead of the front.
  for (let i = 0; i < W * H; i++) back.depth[i] = Math.max(back.depth[i]!, near[i]! * 1.02);

  const half = (l: Layer): Layer => {
    const depth = new Float32Array(960 * 540);
    for (let y = 0; y < 540; y++) {
      for (let x = 0; x < 960; x++) {
        depth[y * 960 + x] = l.depth[Math.floor(((y + 0.5) * H) / 540) * W + Math.floor(((x + 0.5) * W) / 960)]!;
      }
    }
    return { width: 960, height: 540, rgb: l.rgb, depth };
  };
  const files = {
    "spring-front.jpg": await jpeg(front, 82),
    "spring-behind.jpg": await jpeg(back, 74),
    "spring-matte.bin": Bun.deflateSync(Buffer.concat([matte, points]), { level: 9 }),
    "spring-depth.bin": encodeDepth(half(front), half(back)),
  };
  for (const [name, data] of Object.entries(files)) {
    await Bun.write(join(DEPTH_DIR, name), data);
    console.log(`[cpu-lab] ${name}: ${kb(data.length)} (${clock()})`);
  }
  console.log(`[cpu-lab] ${(covered * 100).toFixed(0)}% of the back came from the scene, the rest from its neighbors`);

  if (process.env.CPU_LAB_DEBUG) {
    await sharp(matte, { raw: { width: W, height: H, channels: 1 } }).png().toFile(join(process.env.CPU_LAB_DEBUG, "matte.png"));
  }
}
