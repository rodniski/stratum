import type { ZigKernel } from "../bridge";
import type { Scope } from "../scope";

/** Says whether the camera changed since the last check. The kernel springs sleep, so a stopped camera is truly stopped. */
export function watchCamera(kernel: ZigKernel): { moved(): boolean; force(): void } {
  const last = new Float32Array(16).fill(Number.NaN);
  return {
    force: () => void last.fill(Number.NaN),
    moved() {
      const view = kernel.frame;
      let moved = false;
      for (let i = 0; i < 16; i++) {
        const v = view[i] ?? 0;
        // NaN never passes the comparison, so the first frame always draws.
        if (!(Math.abs(v - (last[i] ?? 0)) < 1e-5)) moved = true;
      }
      if (moved) last.set(view.subarray(0, 16));
      return moved;
    },
  };
}

const VIDEO_URL = "/splat/spring-loop.mp4";
const FIRST_URL = "/splat/spring-loop-first.jpg";

/**
 * The live water for the CPU renderer: each video frame is drawn down to `width`×`height` on a 2D canvas and read back as RGBA.
 * The frame is opaque, so Canvas 2D does not spoil the color (the alpha problem only affects the .sog WebP files).
 */
export async function watchWater(
  scope: Scope,
  width: number,
  height: number,
  onFrame: (rgba: Uint32Array) => void,
  /** Reading a video frame back costs a few ms, so a busy renderer can pass on some. */
  wanted: () => boolean = () => true,
): Promise<{ first: Uint32Array; play(): void }> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error("[cpu-lab] Canvas 2D unavailable");
  const read = (source: CanvasImageSource) => {
    ctx.drawImage(source, 0, 0, width, height);
    return new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
  };

  const response = await fetch(FIRST_URL, { signal: scope.abortController().signal });
  const bitmap = await createImageBitmap(await response.blob());
  const first = read(bitmap);
  bitmap.close();

  const video = document.createElement("video");
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = VIDEO_URL;
  const step = () => {
    if (scope.disposed) return;
    if (!document.hidden && video.readyState >= 2 && wanted()) onFrame(read(video));
    video.requestVideoFrameCallback(step);
  };
  scope.onCleanup(() => {
    video.pause();
    video.removeAttribute("src");
    video.load();
  });
  return {
    first,
    play() {
      if (!("requestVideoFrameCallback" in video)) return;
      video.requestVideoFrameCallback(step);
      video.play().catch(() => {});
    },
  };
}
