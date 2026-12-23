import {
  createGovernor,
  fetchInflated,
  fitWithin,
  type LabStats,
  type LabStrategy,
  readLod,
  watchCamera,
  watchWater,
} from "@stratum/cpu-lab";
import { effect, signal } from "@stratum/core";
import lod120Url from "./assets/spring-lod-120k.bin?url";
import lod40Url from "./assets/spring-lod-40k.bin?url";
import lod80Url from "./assets/spring-lod.bin?url";
import wasmUrl from "./assets/splat-cpu.wasm?url";
import type { FromWorker, ToWorker } from "./raster.worker";
import { openSplatWasm, VIDEO } from "./splat-wasm";

/**
 * 100% CPU splat. Zig projects, sorts and paints; here live the loading, the split into bands and the resolution adjustment.
 *
 * With helpers, each worker draws one horizontal band and the page only pastes the result: it stays free while the frame
 * is built. With zero helpers, everything runs on the page, and the ImageData points straight at Wasm memory.
 */
const LODS = [
  { count: 40_000, url: lod40Url },
  { count: 80_000, url: lod80Url },
  { count: 120_000, url: lod120Url },
] as const;
/** Base widths, for a 16:9 window. */
const SIZES = [480, 560, 640, 720, 800, 960] as const;
/** How much each merged splat grows to touch its neighbor. Above this, it only wastes time and blurs. */
const GAIN = 1.04;

interface Helper {
  worker: Worker;
  buffer: ArrayBuffer;
}

export const strategy: LabStrategy = {
  name: "Zig Wasm SIMD Splat",
  summary: "Gaussian splatting on the CPU: 80k merged splats, 12-bit sort and SIMD blending in Zig. No WebGPU, no WebGL.",

  async create({ scope, canvas, kernel, painterly, reducedMotion }) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is unavailable");
    const abort = scope.abortController().signal;
    const cores = navigator.hardwareConcurrency || 2;

    const lod = signal(1);
    const size = signal(3);
    const adaptive = signal(1);
    const helpers = signal(Math.min(4, Math.max(1, cores - 1)));
    const stats: LabStats = {
      width: 0,
      height: 0,
      active: "loading",
      frameMs: 0,
      frameMsOf: "",
      bootMs: 0,
      drawn: 0,
      note: "",
    };

    const load = async (level: number) => readLod(await fetchInflated(LODS[level]?.url ?? lod80Url, abort));
    const [module, first] = await Promise.all([
      WebAssembly.compileStreaming(fetch(wasmUrl, { signal: abort })),
      load(1),
    ]);
    let splats = first;
    const here = openSplatWasm(module);
    here.load(splats.fields, splats.count);
    const camera = watchCamera(kernel);

    let team: Helper[] = [];
    let waterFirst = new Uint32Array(VIDEO.width * VIDEO.height);
    let waterNow: Uint32Array | null = null;
    const tell = (helper: Helper, message: ToWorker, transfer: Transferable[] = []) =>
      helper.worker.postMessage(message, transfer);

    let viewport: [number, number] = [1280, 720];
    /** Where each band starts, as a fraction of the height. Bands adjust so they all take the same time. */
    let cuts: number[] = [0, 1];
    /** Width of the frame in flight. The next size can be chosen while the bands of this one are still coming back. */
    let flightWidth = 0;
    let pending = 0;
    let frameId = 0;
    let started = 0;
    let dirty = true;
    let lastMove = 0;
    let bands: { y0: number; y1: number; ms: number }[] = [];

    const governor = createGovernor({ levels: SIZES.length, start: size.peek(), slowMs: 15, fastMs: 9 });
    const fit = () => {
      [stats.width, stats.height] = fitWithin(SIZES[size.peek()] ?? 720, viewport[0], viewport[1]);
      camera.force();
      dirty = true;
    };

    const finish = (ms: number, seen: number) => {
      stats.frameMs = stats.drawn === 0 ? ms : stats.frameMs * 0.85 + ms * 0.15;
      stats.drawn++;
      stats.active = `${(seen / 1000).toFixed(0)}k of ${(splats.count / 1000).toFixed(0)}k splats`;
      if (adaptive.peek() < 1) return;
      const level = governor.push(ms);
      if (level !== null) size.set(level);
    };

    const receive = (index: number, helper: Helper) => ({ data }: MessageEvent<FromWorker>) => {
      helper.buffer = data.buffer;
      const band = bands[index];
      if (data.id !== frameId || !band) return;
      band.ms = data.ms;
      // Pastes each band as soon as it arrives: all of them land in the same page frame.
      ctx.putImageData(new ImageData(new Uint8ClampedArray(data.buffer), flightWidth, band.y1 - band.y0), 0, band.y0);
      if (--pending > 0) return;
      balance();
      finish(performance.now() - started, data.seen);
    };

    /** Moves the cuts to even out the band times, a third of the way per frame. */
    const balance = () => {
      const total = bands.reduce((sum, b) => sum + b.ms, 0);
      if (bands.length < 2 || total <= 0) return;
      const next = [0];
      let acc = 0;
      let b = 0;
      for (let k = 1; k < bands.length; k++) {
        const goal = (total * k) / bands.length;
        while (b < bands.length - 1 && acc + (bands[b]?.ms ?? 0) < goal) acc += bands[b++]?.ms ?? 0;
        const band = bands[b];
        if (!band) return;
        const y = band.y0 + ((goal - acc) / Math.max(band.ms, 0.01)) * (band.y1 - band.y0);
        const old = cuts[k] ?? k / bands.length;
        next.push(old + (y / canvas.height - old) * 0.33);
      }
      cuts = [...next, 1];
    };

    const hire = (count: number) => {
      for (const h of team) h.worker.terminate();
      team = [];
      pending = 0;
      frameId++;
      cuts = Array.from({ length: Math.max(count, 1) + 1 }, (_, i) => i / Math.max(count, 1));
      for (let i = 0; i < count; i++) {
        try {
          const worker = new Worker(new URL("./raster.worker.ts", import.meta.url), { type: "module" });
          const helper: Helper = { worker, buffer: new ArrayBuffer(0) };
          worker.onmessage = receive(i, helper);
          worker.onerror = () => {
            stats.note = "Workers failed here, so drawing moved to the page thread.";
            helpers.set(0);
          };
          tell(helper, { type: "open", module, first: waterFirst });
          tell(helper, { type: "splats", fields: splats.fields, count: splats.count });
          tell(helper, { type: "water", rgba: waterNow });
          team.push(helper);
        } catch {
          stats.note = "Workers are unavailable here, so drawing runs on the page thread.";
          break;
        }
      }
      stats.frameMsOf = team.length > 0 ? `${team.length} threads` : "page thread";
      stats.drawn = Math.max(stats.drawn, 0);
      governor.reset(size.peek());
      fit();
    };
    scope.onCleanup(() => {
      for (const h of team) h.worker.terminate();
    });

    effect(scope, () => hire(Math.round(helpers())));
    effect(scope, () => {
      size();
      fit();
    });
    effect(scope, () => {
      painterly();
      dirty = true;
    });
    let wanted = 1;
    effect(scope, () => {
      const level = lod();
      if (level === wanted) return;
      wanted = level;
      load(level)
        .then((next) => {
          if (scope.disposed || wanted !== level) return;
          splats = next;
          here.load(next.fields, next.count);
          for (const h of team) {
            tell(h, { type: "splats", fields: next.fields, count: next.count });
            tell(h, { type: "water", rgba: waterNow });
          }
          dirty = true;
        })
        .catch((error: unknown) => {
          if (!abort.aborted) stats.note = `Could not load that LOD: ${String(error)}`;
        });
    });

    if (!reducedMotion) {
      let odd = false;
      watchWater(scope, VIDEO.width, VIDEO.height, (rgba) => {
        // Here the water costs a whole frame. With the camera still, 12 per second is enough and saves half the CPU.
        odd = !odd;
        if (odd && performance.now() - lastMove > 400) return;
        waterNow = rgba;
        here.water(rgba);
        for (const h of team) tell(h, { type: "water", rgba });
        dirty = true;
      })
        .then((water) => {
          waterFirst = water.first as Uint32Array<ArrayBuffer>;
          here.waterFirst(waterFirst);
          hire(team.length);
          water.play();
        })
        .catch(() => {});
    }

    return {
      stats,
      controls: [
        { label: "Splats", min: 0, max: 2, step: 1, value: lod, format: (v) => `${(LODS[v]?.count ?? 0) / 1000}k` },
        { label: "Resolution", min: 0, max: SIZES.length - 1, step: 1, value: size, format: (v) => `${SIZES[v]} wide` },
        { label: "Adaptive resolution", min: 0, max: 1, step: 1, value: adaptive, format: (v) => (v ? "on" : "off") },
        {
          label: "Threads",
          min: 0,
          max: Math.min(8, cores),
          step: 1,
          value: helpers,
          format: (v) => (v ? String(v) : "page only"),
        },
      ],
      resize(width, height) {
        viewport = [width, height];
        fit();
      },
      frame() {
        if (pending > 0) return;
        const moved = camera.moved();
        if (!moved && !dirty) return;
        if (moved) lastMove = performance.now();
        dirty = false;
        const { width, height } = stats;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        const call = { width, height, art: painterly.peek(), gain: GAIN };
        started = performance.now();
        if (team.length === 0) {
          const seen = here.draw(kernel.frame, { ...call, y0: 0, y1: height });
          ctx.putImageData(new ImageData(here.pixels(0, width * height), width, height), 0, 0);
          finish(performance.now() - started, seen);
          return;
        }
        frameId++;
        flightWidth = width;
        pending = team.length;
        const rows = cuts.map((c) => Math.round(c * height));
        bands = team.map((_, i) => ({ y0: rows[i] ?? 0, y1: Math.max(rows[i + 1] ?? height, (rows[i] ?? 0) + 1), ms: 0 }));
        const frame = kernel.frame.slice();
        team.forEach((helper, i) => {
          const band = bands[i];
          if (!band) return;
          const buffer = helper.buffer;
          tell(helper, { type: "draw", id: frameId, frame, call: { ...call, y0: band.y0, y1: band.y1 }, buffer }, [buffer]);
        });
      },
    };
  },
};
