import { type Router, type Scope, type Signal, signal, ZigKernel } from "@stratum/core";
import { stopIndexForPath } from "@rdnsk/engine/stops";
import type { LabControl, LabRenderer, LabStrategy } from "./types";

/**
 * The stage for the CPU-only copies: the same kernel, the same inputs and the same clock as apps/rdnsk/src/engine/hall-controller.ts, with the
 * renderer swapped for each copy's strategy. The neural dust is left out in all three: on the CPU it does not pay for its cost.
 */
export interface LabTelemetry {
  fps: number;
  drawnPerSecond: number;
  frameMs: number;
  frameMsOf: string;
  resolution: string;
  active: string;
  bootMs: number;
  kernel: string;
  note: string;
}

export interface LabStage {
  readonly activeStop: Signal<number>;
  readonly telemetry: Signal<LabTelemetry>;
  readonly controls: Signal<readonly LabControl[]>;
}

export function createLabStage(
  scope: Scope,
  canvas: HTMLCanvasElement,
  router: Router,
  strategy: LabStrategy,
): LabStage {
  const activeStop = signal(stopIndexForPath(router.path()));
  const painterly = signal(0.95);
  const controls = signal<readonly LabControl[]>([]);
  const telemetry = signal<LabTelemetry>({
    fps: 0,
    drawnPerSecond: 0,
    frameMs: 0,
    frameMsOf: "",
    resolution: "loading",
    active: "loading",
    bootMs: 0,
    kernel: "loading",
    note: "",
  });

  let kernel: ZigKernel | null = null;
  let renderer: LabRenderer | null = null;
  let scroll = activeStop.peek();
  let lastWheel = 0;

  router.path.subscribe(scope, (path) => {
    const stop = stopIndexForPath(path);
    activeStop.set(stop);
    scroll = stop;
    kernel?.setStop(stop, false);
  });

  scope.listen(
    window,
    "pointermove",
    (e) => {
      kernel?.setPointer(
        (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1,
        1 - (e.clientY / Math.max(window.innerHeight, 1)) * 2,
      );
    },
    { passive: true },
  );

  scope.listen(
    window,
    "wheel",
    (e) => {
      const now = performance.now();
      if (router.path.peek() !== "/" || now - lastWheel < 30) return;
      lastWheel = now;
      scroll = Math.min(Math.max(scroll + e.deltaY * 0.0014, 0), 3);
      kernel?.setScroll(scroll);
      activeStop.set(Math.round(scroll));
    },
    { passive: true },
  );

  scope.listen(
    window,
    "resize",
    () => {
      kernel?.resize(window.innerWidth, window.innerHeight);
      renderer?.resize(window.innerWidth, window.innerHeight);
    },
    { passive: true },
  );

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  scope.listen(motion as unknown as EventTarget, "change", () => kernel?.setReducedMotion(motion.matches));

  const boot = async () => {
    const started = performance.now();
    const k = await ZigKernel.load("/stratum-kernel.wasm");
    if (scope.disposed) return;
    k.init(window.innerWidth, window.innerHeight);
    k.setReducedMotion(motion.matches);
    k.setStop(stopIndexForPath(router.path.peek()), true);
    k.step(1 / 60);
    kernel = k;

    const r = await strategy.create({ scope, canvas, kernel: k, painterly, reducedMotion: motion.matches });
    if (scope.disposed) return;
    r.resize(window.innerWidth, window.innerHeight);
    renderer = r;
    controls.set([
      { label: "Art ↔ Realism", min: 0, max: 1.6, step: 0.05, value: painterly, format: (v) => v.toFixed(2) },
      ...r.controls,
    ]);

    let frames = 0;
    let drawn = r.stats.drawn;
    let since = performance.now();
    scope.raf((dt) => {
      k.step(dt);
      r.frame();
      if (r.stats.bootMs === 0 && r.stats.drawn > 0) r.stats.bootMs = performance.now() - started;
      frames++;
      const now = performance.now();
      if (now - since < 500) return;
      const seconds = (now - since) / 1000;
      telemetry.set({
        fps: Math.round(frames / seconds),
        drawnPerSecond: Math.round((r.stats.drawn - drawn) / seconds),
        frameMs: r.stats.frameMs,
        frameMsOf: r.stats.frameMsOf,
        resolution: `${r.stats.width}×${r.stats.height}`,
        active: r.stats.active,
        bootMs: Math.round(r.stats.bootMs),
        kernel: `${(k.telemetry.wasmBytes / 1024).toFixed(1)} KB · ${k.telemetry.avgStepMicros.toFixed(1)} µs`,
        note: r.stats.note,
      });
      frames = 0;
      drawn = r.stats.drawn;
      since = now;
    });
  };

  boot().catch((error: unknown) => {
    console.error("[cpu-lab] boot:", error);
    // The poster stays under the canvas: the page stays whole, just without the live scene.
    telemetry.set({
      ...telemetry.peek(),
      resolution: "poster only",
      active: "none",
      kernel: kernel ? "running" : "failed",
      note: error instanceof Error ? error.message : String(error),
    });
  });

  return { activeStop, telemetry, controls };
}
