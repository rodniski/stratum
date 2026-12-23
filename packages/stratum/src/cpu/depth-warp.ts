import type { ZigKernel } from "../bridge";
import type { Scope } from "../scope";
import { fitWithin } from "./fit";
import { createGovernor } from "./governor";
import { watchCamera, watchWater } from "./inputs";
import { fetchInflated, readDepth } from "./readers";

/**
 * The hall on a PC without a GPU: the painted photo, moved in depth by kernel/src/depth_warp.zig on a 2D canvas.
 *
 * The photo is split offline in a front layer, with the real transparency of each brushstroke at its edge, and a back layer
 * with what the edges uncover (scripts/cpu-lab). Here live the loading and the decision of what to redo:
 *   camera moved: map and colors;  only the water changed: only the colors;  nothing changed: nothing.
 */
interface Exports {
  memory: WebAssembly.Memory;
  warp_frame_ptr(): number;
  warp_photo_ptr(): number;
  warp_painted_ptr(): number;
  warp_behind_ptr(): number;
  warp_matte_ptr(): number;
  warp_points_ptr(): number;
  warp_depth_ptr(layer: number): number;
  warp_video_first_ptr(): number;
  warp_video_now_ptr(): number;
  warp_pixels_ptr(): number;
  warp_commit(): number;
  warp_paint(amount: number): void;
  warp_video(): number;
  warp_map(width: number, height: number): number;
  warp_shade(width: number, height: number): void;
}

/** Must match depth_warp.zig. */
const PHOTO = [1600, 900] as const;
const DEPTH = [960, 540] as const;
const WATER = [800, 450] as const;
/** How much of the kernel's pointer sway is kept. The photo ends before the full 22 cm at the edges of the hall. */
const LEAN = 0.4;
/** The paint dose spring-front.jpg was painted with. */
const PAINTED_AT = 0.95;
/** A picture this long without a moving camera gets redrawn sharp. */
const REST_MS = 250;

/** Widths for a 16:9 window, from the weakest PC to the strongest. */
export const DEPTH_SIZES = [480, 640, 800, 960, 1120, 1280] as const;

export interface DepthWarpStats {
  width: number;
  height: number;
  /** Cost of the last frames with the camera moving (moving average), in ms. */
  frameMs: number;
  /** Pictures drawn so far. */
  drawn: number;
  /** Share of the picture that came from the back layer. */
  uncovered: number;
  loadMs: number;
  water: boolean;
}

export interface DepthWarp {
  readonly stats: DepthWarpStats;
  /** Index in `DEPTH_SIZES` while the camera moves. */
  readonly level: number;
  setLevel(level: number): void;
  setAdaptive(on: boolean): void;
  setPainterly(amount: number): void;
  resize(width: number, height: number): void;
  /** Called every page frame, after the kernel steps. Decides on its own whether there is anything to draw. */
  frame(): void;
}

async function readImage(url: string, [width, height]: readonly [number, number], signal: AbortSignal) {
  const bitmap = await createImageBitmap(await (await fetch(url, { signal })).blob(), {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: "high",
  });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error("Canvas 2D is unavailable");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
}

export async function createDepthWarp(options: {
  scope: Scope;
  canvas: HTMLCanvasElement;
  kernel: ZigKernel;
  reducedMotion?: boolean;
  /** Where the hall's files are served from. */
  base?: string;
}): Promise<DepthWarp> {
  const { scope, canvas, kernel, reducedMotion = false, base = "/" } = options;
  const started = performance.now();
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D is unavailable");
  const abort = scope.abortController().signal;
  const [module, photo, painted, behind, depth, matte] = await Promise.all([
    WebAssembly.compileStreaming(fetch(`${base}depth-warp.wasm`, { signal: abort })),
    readImage(`${base}splat/spring.jpg`, PHOTO, abort),
    readImage(`${base}splat/spring-front.jpg`, PHOTO, abort),
    readImage(`${base}splat/spring-behind.jpg`, PHOTO, abort),
    fetchInflated(`${base}splat/spring-depth.bin`, abort).then(readDepth),
    fetchInflated(`${base}splat/spring-matte.bin`, abort),
  ]);
  if (depth.width !== DEPTH[0] || depth.height !== DEPTH[1]) throw new Error("Depth map size does not match the Zig module");

  const x = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
  const memory = x.memory.buffer as ArrayBuffer;
  const words = (at: number, length: number) => new Uint32Array(memory, at, length);
  words(x.warp_photo_ptr(), photo.length).set(photo);
  words(x.warp_painted_ptr(), painted.length).set(painted);
  words(x.warp_behind_ptr(), behind.length).set(behind);
  depth.layers.forEach((layer, k) => new Float32Array(memory, x.warp_depth_ptr(k), layer.length).set(layer));
  // The matte comes first, one byte per texel, and then one byte per point of the depth map.
  const texels = PHOTO[0] * PHOTO[1];
  new Uint8Array(memory, x.warp_matte_ptr(), texels).set(new Uint8Array(matte, 0, texels));
  new Uint8Array(memory, x.warp_points_ptr(), DEPTH[0] * DEPTH[1]).set(new Uint8Array(matte, texels));
  x.warp_commit();
  x.warp_paint(1);
  const frameView = new Float32Array(memory, x.warp_frame_ptr(), 64);
  const waterNow = words(x.warp_video_now_ptr(), WATER[0] * WATER[1]);

  const stats: DepthWarpStats = {
    width: 0,
    height: 0,
    frameMs: 0,
    drawn: 0,
    uncovered: 0,
    loadMs: performance.now() - started,
    water: false,
  };
  const camera = watchCamera(kernel);
  const governor = createGovernor({ levels: DEPTH_SIZES.length, start: 2, slowMs: 14, fastMs: 9.5 });
  let level = 2;
  let adaptive = true;
  let viewport: [number, number] = [1280, 720];
  let waterMoved = false;
  let repaint = true;
  /** The camera stopped, so the picture is drawn once at a higher resolution and only the water is redone on top. */
  let resting = false;
  /** How many sizes up the still picture goes. Drops if redoing the water at that size turns out slow. */
  let boost = 2;
  let waterMs = 0;
  let odd = false;
  let lastMove = performance.now();

  const fit = () => {
    const size = resting ? Math.min(level + boost, DEPTH_SIZES.length - 1) : level;
    [stats.width, stats.height] = fitWithin(DEPTH_SIZES[size] ?? 960, viewport[0], viewport[1]);
    camera.force();
  };

  if (!reducedMotion) {
    watchWater(
      scope,
      WATER[0],
      WATER[1],
      (rgba) => {
        waterNow.set(rgba);
        waterMoved = true;
        stats.water = true;
      },
      // With the camera moving, 12 water frames a second are enough, and the time goes to the camera.
      () => resting || (odd = !odd),
    )
      .then((water) => {
        words(x.warp_video_first_ptr(), water.first.length).set(water.first);
        waterNow.set(water.first);
        water.play();
      })
      .catch(() => {});
  }

  return {
    stats,
    get level() {
      return level;
    },
    setLevel(next) {
      level = Math.min(Math.max(Math.round(next), 0), DEPTH_SIZES.length - 1);
      governor.reset(level);
      fit();
    },
    setAdaptive(on) {
      adaptive = on;
    },
    setPainterly(amount) {
      x.warp_paint(amount / PAINTED_AT);
      waterMoved = true;
      repaint = true;
    },
    resize(width, height) {
      viewport = [width, height];
      fit();
    },
    frame() {
      const now = performance.now();
      let moved = camera.moved();
      if (moved && resting) {
        resting = false;
        fit();
        camera.moved();
      }
      if (moved) lastMove = now;
      const sharpen = !moved && !resting && now - lastMove > REST_MS;
      if (sharpen) {
        resting = true;
        fit();
        moved = camera.moved();
      }
      if (!moved && !waterMoved && !repaint) return;

      const { width, height } = stats;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (waterMoved) x.warp_video();
      if (moved) {
        frameView.set(kernel.frame);
        // Slots 56 and 57 hold the sway the kernel already added to the eye (slots 32 and 33).
        for (const k of [0, 1]) frameView[32 + k] = (frameView[32 + k] ?? 0) - (frameView[56 + k] ?? 0) * (1 - LEAN);
        stats.uncovered = x.warp_map(width, height) / (width * height);
      }
      x.warp_shade(width, height);
      const pixels = new Uint8ClampedArray(memory, x.warp_pixels_ptr(), width * height * 4);
      ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
      waterMoved = false;
      repaint = false;
      stats.drawn++;
      // Only a full frame with the camera moving shows whether the PC can handle the resolution.
      const ms = performance.now() - now;
      if (resting && !moved) {
        waterMs = waterMs * 0.9 + ms * 0.1;
        if (waterMs > 11 && boost > 0) {
          boost--;
          waterMs = 0;
          fit();
        }
      }
      if (!moved || sharpen) return;
      stats.frameMs = stats.frameMs === 0 ? ms : stats.frameMs * 0.85 + ms * 0.15;
      if (!adaptive) return;
      const next = governor.push(ms);
      if (next === null) return;
      level = next;
      fit();
    },
  };
}
