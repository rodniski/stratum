import {
  createGovernor,
  fetchInflated,
  fitWithin,
  type LabStats,
  type LabStrategy,
  readDepth,
  watchCamera,
  watchWater,
} from "@stratum/cpu-lab";
import { effect, signal } from "@stratum/core";
import wasmUrl from "./assets/depth-warp.wasm?url";
import behindUrl from "./assets/spring-behind.jpg?url";
import depthUrl from "./assets/spring-depth.bin?url";
import paintUrl from "./assets/spring-paint.jpg?url";

/**
 * 2.5D parallax. Zig shifts the photo by depth; here live the loading and the decision of what to redo:
 *   camera moved: map and colors;  only the water changed: only the colors;  nothing changed: nothing.
 */
interface Exports {
  memory: WebAssembly.Memory;
  warp_frame_ptr(): number;
  warp_photo_ptr(): number;
  warp_painted_ptr(): number;
  warp_behind_ptr(): number;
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
const SIZES = [480, 640, 800, 960, 1120, 1280] as const;
/** The paint dose spring-paint.jpg was painted with. */
const PAINTED_AT = 0.95;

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

export const strategy: LabStrategy = {
  name: "Zig Wasm Depth-Warp 2.5D",
  summary: "The painted photo, moved in depth by Zig SIMD, with a second layer behind every edge. No WebGPU, no WebGL.",

  async create({ scope, canvas, kernel, painterly, reducedMotion }) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is unavailable");
    const abort = scope.abortController().signal;
    const [module, photo, painted, behind, depth] = await Promise.all([
      WebAssembly.compileStreaming(fetch(wasmUrl, { signal: abort })),
      readImage("/splat/spring.jpg", PHOTO, abort),
      readImage(paintUrl, PHOTO, abort),
      readImage(behindUrl, DEPTH, abort),
      fetchInflated(depthUrl, abort).then(readDepth),
    ]);
    if (depth.width !== DEPTH[0] || depth.height !== DEPTH[1]) throw new Error("Depth map size does not match the Zig module");

    const x = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
    const memory = x.memory.buffer as ArrayBuffer;
    const words = (at: number, length: number) => new Uint32Array(memory, at, length);
    words(x.warp_photo_ptr(), photo.length).set(photo);
    words(x.warp_painted_ptr(), painted.length).set(painted);
    words(x.warp_behind_ptr(), behind.length).set(behind);
    depth.layers.forEach((layer, k) => new Float32Array(memory, x.warp_depth_ptr(k), layer.length).set(layer));
    x.warp_commit();
    const frameView = new Float32Array(memory, x.warp_frame_ptr(), 64);
    const waterNow = words(x.warp_video_now_ptr(), WATER[0] * WATER[1]);

    const size = signal(3);
    const adaptive = signal(1);
    const stats: LabStats = {
      width: 0,
      height: 0,
      active: "",
      frameMs: 0,
      frameMsOf: "page thread",
      bootMs: 0,
      drawn: 0,
      note: "",
    };
    const camera = watchCamera(kernel);
    const governor = createGovernor({ levels: SIZES.length, start: size.peek(), slowMs: 14, fastMs: 9.5 });
    let viewport: [number, number] = [1280, 720];
    let waterMoved = false;
    let repaint = true;
    let uncovered = 0;

    const fit = () => {
      [stats.width, stats.height] = fitWithin(SIZES[size.peek()] ?? 960, viewport[0], viewport[1]);
      camera.force();
    };
    effect(scope, () => {
      size();
      fit();
    });
    effect(scope, () => {
      x.warp_paint(painterly() / PAINTED_AT);
      waterMoved = true;
      repaint = true;
    });

    if (!reducedMotion) {
      watchWater(scope, WATER[0], WATER[1], (rgba) => {
        waterNow.set(rgba);
        waterMoved = true;
      })
        .then((water) => {
          words(x.warp_video_first_ptr(), water.first.length).set(water.first);
          waterNow.set(water.first);
          water.play();
        })
        .catch(() => {});
    }

    return {
      stats,
      controls: [
        { label: "Resolution", min: 0, max: SIZES.length - 1, step: 1, value: size, format: (v) => `${SIZES[v]} wide` },
        { label: "Adaptive resolution", min: 0, max: 1, step: 1, value: adaptive, format: (v) => (v ? "on" : "off") },
      ],
      resize(width, height) {
        viewport = [width, height];
        fit();
      },
      frame() {
        const moved = camera.moved();
        if (!moved && !waterMoved && !repaint) return;
        const started = performance.now();
        const { width, height } = stats;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        if (waterMoved) x.warp_video();
        if (moved) {
          frameView.set(kernel.frame);
          uncovered = x.warp_map(width, height);
        }
        x.warp_shade(width, height);
        const pixels = new Uint8ClampedArray(memory, x.warp_pixels_ptr(), width * height * 4);
        ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
        waterMoved = false;
        repaint = false;
        const ms = performance.now() - started;
        stats.frameMs = stats.drawn === 0 ? ms : stats.frameMs * 0.85 + ms * 0.15;
        stats.drawn++;
        stats.active = `${Math.round((width * height) / 1000)}k px · ${((uncovered * 100) / (width * height)).toFixed(1)}% behind`;
        // Only a full frame shows whether the PC can handle the resolution.
        if (!moved || adaptive.peek() < 1) return;
        const level = governor.push(ms);
        if (level !== null) size.set(level);
      },
    };
  },
};
