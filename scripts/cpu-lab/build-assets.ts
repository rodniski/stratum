import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { encodeDepth, growNear, inpaint, type Layer, renderLayer } from "./layers";
import { buildLod, encodeLod } from "./lod";
import { loadSogOffline } from "./sog-offline";

/**
 * Generates the assets for the CPU-only copies from spring.sog, once: `bun.cmd run build:cpu-assets [lod] [depth]`.
 * With no argument, it builds both. Everything it writes is versioned; run it again only when the scene changes.
 */

const ROOT = resolve(import.meta.dir, "..", "..");
const LOD_DIR = join(ROOT, "apps", "rdnsk-zig-cpu", "src", "assets");
const DEPTH_DIR = join(ROOT, "apps", "rdnsk-depth-cpu", "src", "assets");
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

  // The painted photo, at the resolution of spring.jpg.
  const paint = await jpeg(renderLayer(scene, 1920, 1080, 0.95), 80);
  await Bun.write(join(DEPTH_DIR, "spring-paint.jpg"), paint);
  console.log(`[cpu-lab] spring-paint.jpg: ${kb(paint.length)} (${clock()})`);

  const W = 960;
  const H = 540;
  const front = renderLayer(scene, W, H, 0);
  inpaint(front, Uint8Array.from(front.depth, (v) => (v > 0 ? 1 : 0)));
  growNear(front.depth, W, H, 4);
  const back = renderLayer(scene, W, H, 0.95, front.depth);
  const valid = Uint8Array.from(back.cover, (v, i) => (v > 0.5 && back.depth[i]! > 0 ? 1 : 0));
  const covered = valid.reduce((a, v) => a + v, 0) / valid.length;
  inpaint(back, valid);
  // Filled from neighbors, so the background can never end up in front of the front layer.
  for (let i = 0; i < W * H; i++) back.depth[i] = Math.max(back.depth[i]!, front.depth[i]! * 1.02);
  const behind = await jpeg(back, 74);
  await Bun.write(join(DEPTH_DIR, "spring-behind.jpg"), behind);
  const depth = encodeDepth(front, back);
  await Bun.write(join(DEPTH_DIR, "spring-depth.bin"), depth);
  console.log(
    `[cpu-lab] back: ${(covered * 100).toFixed(0)}% came from the scene, the rest from neighbors. spring-behind.jpg ${kb(behind.length)}, spring-depth.bin ${kb(depth.length)} (${clock()})`,
  );

  if (process.env.CPU_LAB_DEBUG) {
    const gray = Uint8Array.from(front.depth, (v) => Math.max(0, Math.min(255, 255 - Math.log(v) * 60)));
    await sharp(gray, { raw: { width: W, height: H, channels: 1 } }).png().toFile(join(process.env.CPU_LAB_DEBUG, "depth.png"));
  }
}
