/** The kernel/src/splat_cpu.zig module, with views of its memory. Serves the page and the workers. */
interface Exports {
  memory: WebAssembly.Memory;
  cpu_max_splats(): number;
  cpu_field_ptr(index: number): number;
  cpu_frame_ptr(): number;
  cpu_pixels_ptr(): number;
  cpu_video_first_ptr(): number;
  cpu_video_now_ptr(): number;
  cpu_commit(count: number): void;
  cpu_video(on: number): void;
  cpu_render(width: number, height: number, y0: number, y1: number, art: number, gain: number): number;
}

export const FIELDS = 13;
/** Must match VIDEO_W and VIDEO_H in the Zig code. */
export const VIDEO = { width: 320, height: 180 } as const;

export interface DrawCall {
  width: number;
  height: number;
  y0: number;
  y1: number;
  art: number;
  gain: number;
}

export interface SplatWasm {
  load(fields: Float32Array, count: number): void;
  waterFirst(rgba: Uint32Array): void;
  water(rgba: Uint32Array | null): void;
  /** Draws one band and returns how many splats landed in the frame. */
  draw(frame: Float32Array, call: DrawCall): number;
  /** Direct view of Wasm memory, no copy: valid until the next `draw`. */
  pixels(offset: number, length: number): Uint8ClampedArray<ArrayBuffer>;
}

export function openSplatWasm(module: WebAssembly.Module): SplatWasm {
  const x = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
  const buffer = x.memory.buffer as ArrayBuffer;
  const frameView = new Float32Array(buffer, x.cpu_frame_ptr(), 64);
  const first = new Uint32Array(buffer, x.cpu_video_first_ptr(), VIDEO.width * VIDEO.height);
  const now = new Uint32Array(buffer, x.cpu_video_now_ptr(), VIDEO.width * VIDEO.height);
  return {
    load(fields, count) {
      const n = Math.min(count, x.cpu_max_splats());
      for (let k = 0; k < FIELDS; k++) {
        new Float32Array(buffer, x.cpu_field_ptr(k), n).set(fields.subarray(k * count, k * count + n));
      }
      x.cpu_commit(n);
    },
    waterFirst: (rgba) => first.set(rgba),
    water(rgba) {
      if (rgba) now.set(rgba);
      x.cpu_video(rgba ? 1 : 0);
    },
    draw(frame, c) {
      frameView.set(frame);
      return x.cpu_render(c.width, c.height, c.y0, c.y1, c.art, c.gain);
    },
    pixels: (offset, length) => new Uint8ClampedArray(buffer, x.cpu_pixels_ptr() + offset * 4, length * 4),
  };
}
