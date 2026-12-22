import {
  DIRTY_DOM,
  getDomMutationCount,
  NeuralField,
  type NeuralPreset,
  type Router,
  type Scope,
  type Signal,
  signal,
  ZigKernel,
} from "@stratum/core";
import { createGpuEngine, type GpuEngine } from "@stratum/gpu";

export interface StopDef {
  index: number;
  path: string;
  numeral: string;
  name: string;
  subtitle: string;
  formation: string;
  notes: readonly { title: string; meta: string; body: string }[];
}

export const STOPS: readonly StopDef[] = [
  {
    index: 0,
    path: "/",
    numeral: "0",
    name: "RDNSK",
    subtitle: "Guilherme Rodniski · Software Engineer",
    formation: "The Source · 65,536 GPU motes",
    notes: [],
  },
  {
    index: 1,
    path: "/works",
    numeral: "I",
    name: "Designs",
    subtitle: "Systems, interfaces, and engines built by hand.",
    formation: "The Atelier · Precision Astrolabe",
    notes: [
      {
        title: "Stratum Engine",
        meta: "2026 · Zig Wasm + WebGPU + .rdnk",
        body: "Zero-VDOM UI runtime, deterministic ownership scopes, 256-byte zero-copy Zig physics kernel, and a 3-layer MLP neural field evaluated inside a 65,536-particle WGSL compute shader.",
      },
      {
        title: "Vetro",
        meta: "2026 · C# / Iris Physics",
        body: "Desktop craft and spring-driven geometry where every interaction preserves momentum.",
      },
    ],
  },
  {
    index: 2,
    path: "/writing",
    numeral: "II",
    name: "Writing",
    subtitle: "Essays on UI craft, systems engineering, and first principles.",
    formation: "The Archive · Stone Monoliths",
    notes: [
      {
        title: "Care is a craft, and it shows in the details",
        meta: "Architecture · WebGPU · Ownership",
        body: "Replacing five overlapping frontend libraries with one deterministic Zig clock, scoped GPU buffers, and native HTML.",
      },
    ],
  },
  {
    index: 3,
    path: "/meditations",
    numeral: "III",
    name: "Meditations",
    subtitle: "Dated notes from the workshop.",
    formation: "The Sea · Sculptural Horizon",
    notes: [
      {
        title: "I · Do not build things just to build them",
        meta: "2026 · Book I",
        body: "Every layer exists because removing it would make the work weaker. Everything else is ornament.",
      },
    ],
  },
];

export function stopIndexForPath(pathname: string): number {
  if (pathname.startsWith("/works")) return 1;
  if (pathname.startsWith("/writing")) return 2;
  if (pathname.startsWith("/meditations")) return 3;
  return 0;
}

export interface LiveTelemetry {
  backend: string;
  adapter: string;
  fps: number;
  wasmKb: string;
  zigMicros: string;
  particles: number;
  neuralSource: string;
  neuralLoss: string;
  neuralSteps: number;
  resources: number;
  domMutations: number;
  invariantsOk: boolean;
}

export interface StageController {
  readonly ready: Signal<boolean>;
  readonly activeStop: Signal<number>;
  readonly neuralStrength: Signal<number>;
  readonly neuralPreset: Signal<NeuralPreset>;
  readonly telemetry: Signal<LiveTelemetry>;
  readonly parallaxX: Signal<number>;
  readonly parallaxY: Signal<number>;
  setPreset(preset: NeuralPreset): void;
  setNeuralStrength(val: number): void;
  trainLive(steps?: number): void;
  importWeightsFile(file: File): Promise<void>;
  exportWeightsFile(): void;
}

/**
 * Bootstraps the full Stratum Engine inside a single Scope:
 *   Zig Wasm Kernel <-> Zero-Copy FrameUniforms <-> WebGPU Compute & Neural Field <-> DOM
 */
export function createStage(
  scope: Scope,
  canvas: HTMLCanvasElement,
  router: Router,
): StageController {
  const ready = signal(false);
  const activeStop = signal(stopIndexForPath(router.path()));
  const neuralStrength = signal(1.0);
  const neuralPreset = signal<NeuralPreset>("spring");
  const parallaxX = signal(0);
  const parallaxY = signal(0);

  const neural = new NeuralField("spring");

  const telemetry = signal<LiveTelemetry>({
    backend: "booting...",
    adapter: "initializing",
    fps: 0,
    wasmKb: "0.0",
    zigMicros: "0.0",
    particles: 0,
    neuralSource: neural.sourceLabel,
    neuralLoss: "—",
    neuralSteps: 0,
    resources: scope.resourceCount,
    domMutations: getDomMutationCount(),
    invariantsOk: true,
  });

  let kernel: ZigKernel | null = null;
  let gpu: GpuEngine | null = null;
  let scrollAccum = stopIndexForPath(router.path());
  let lastWheelAt = 0;

  const refreshTelemetry = () => {
    if (!kernel || !gpu) return;
    telemetry.set({
      backend: gpu.telemetry.backend,
      adapter: gpu.telemetry.adapterName,
      fps: gpu.telemetry.fps,
      wasmKb: (kernel.telemetry.wasmBytes / 1024).toFixed(2),
      zigMicros: kernel.telemetry.avgStepMicros.toFixed(1),
      particles: gpu.telemetry.particleCount,
      neuralSource: neural.sourceLabel,
      neuralLoss: neural.trainSteps > 0 ? neural.lastLoss.toFixed(4) : "—",
      neuralSteps: neural.trainSteps,
      resources: scope.resourceCount,
      domMutations: getDomMutationCount(),
      invariantsOk: kernel.telemetry.invariantsOk,
    });
  };

  // Sync route changes to Zig camera stops without unmounting anything
  router.path.subscribe(scope, (pathname) => {
    const idx = stopIndexForPath(pathname);
    activeStop.set(idx);
    scrollAccum = idx;
    kernel?.setStop(idx, false);
  });

  // Pointer tracking -> Zig kernel NDC space
  scope.listen(
    window,
    "pointermove",
    (e) => {
      const ndcX = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ndcY = 1 - (e.clientY / Math.max(window.innerHeight, 1)) * 2;
      kernel?.setPointer(ndcX, ndcY);
    },
    { passive: true },
  );

  // Smooth wheel journey on the landing route (scroll morphs all 4 formations)
  scope.listen(
    window,
    "wheel",
    (e) => {
      if (router.path.peek() !== "/") return;
      const now = performance.now();
      if (now - lastWheelAt < 30) return;
      lastWheelAt = now;
      scrollAccum = Math.min(Math.max(scrollAccum + e.deltaY * 0.0014, 0), 3);
      kernel?.setScroll(scrollAccum);
      const nearest = Math.round(scrollAccum);
      if (nearest !== activeStop.peek()) {
        activeStop.set(nearest);
      }
    },
    { passive: true },
  );

  // Resize ownership
  const onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    kernel?.resize(w, h);
    gpu?.resize(w, h);
  };
  scope.listen(window, "resize", onResize, { passive: true });

  // Respect prefers-reduced-motion
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  const syncMotion = () => kernel?.setReducedMotion(mq.matches);
  mq.addEventListener("change", syncMotion);
  scope.onCleanup(() => mq.removeEventListener("change", syncMotion));

  // Async boot of Zig Wasm + WebGPU Engine inside this scope
  const boot = async () => {
    const k = await ZigKernel.load("/stratum-kernel.wasm");
    if (scope.disposed) return;

    k.init(window.innerWidth, window.innerHeight);
    k.setReducedMotion(mq.matches);
    const startStop = stopIndexForPath(router.path.peek());
    k.setStop(startStop, true);
    kernel = k;

    const engine = await createGpuEngine(scope, canvas, k, neural);
    if (scope.disposed) return;

    engine.resize(window.innerWidth, window.innerHeight);
    engine.setNeuralStrength(neuralStrength.peek());
    gpu = engine;
    ready.set(true);
    refreshTelemetry();

    let hudTick = 0;
    scope.raf((dt) => {
      const dirty = k.step(dt);
      engine.renderFrame();

      if (dirty & DIRTY_DOM) {
        parallaxX.set(k.domParallaxX);
        parallaxY.set(k.domParallaxY);
      }

      hudTick++;
      if (hudTick % 15 === 0) {
        refreshTelemetry();
      }
    });
  };

  boot().catch((err) => {
    console.error("[stratum:stage] Boot failed:", err);
  });

  return {
    ready,
    activeStop,
    neuralStrength,
    neuralPreset,
    telemetry,
    parallaxX,
    parallaxY,

    setPreset(preset) {
      neuralPreset.set(preset);
      neural.loadPreset(preset);
      gpu?.uploadNeuralWeights();
      refreshTelemetry();
    },

    setNeuralStrength(val) {
      const clamped = Math.min(Math.max(val, 0), 2.5);
      neuralStrength.set(clamped);
      gpu?.setNeuralStrength(clamped);
    },

    trainLive(steps = 60) {
      // Online backpropagation training the 3-layer MLP toward a sculpted golden vortex
      const stop = activeStop.peek();
      for (let s = 0; s < steps; s++) {
        const theta = (s / steps) * Math.PI * 2;
        const r = 0.6 + (s % 5) * 0.25;
        const x = Math.cos(theta) * r;
        const y = ((s % 7) - 3) * 0.25;
        const z = Math.sin(theta) * r;
        const inp = [x, y, z, Math.sin(theta), Math.cos(theta), 0, 0, stop / 3];
        // Target force: tangential orbital lift + golden glow
        const target: [number, number, number, number] = [
          -Math.sin(theta) * 0.85,
          Math.cos(theta * 2) * 0.55 + 0.2,
          Math.cos(theta) * 0.85,
          0.9,
        ];
        neural.trainStep(inp, target, 0.045);
      }
      neural.sourceLabel = `Live Trained MLP (${neural.trainSteps} SGD steps)`;
      gpu?.uploadNeuralWeights();
      refreshTelemetry();
    },

    async importWeightsFile(file) {
      const name = file.name.toLowerCase();
      if (name.endsWith(".safetensors")) {
        const buf = await file.arrayBuffer();
        neural.loadSafetensors(buf, file.name);
      } else {
        const text = await file.text();
        const json = JSON.parse(text) as number[] | { weights?: number[] };
        const arr = Array.isArray(json) ? json : (json.weights ?? []);
        neural.loadFlatWeights(arr, `JSON: ${file.name}`);
      }
      gpu?.uploadNeuralWeights();
      refreshTelemetry();
    },

    exportWeightsFile() {
      const bin = neural.exportSafetensors();
      const blob = new Blob([bin], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `stratum-${neural.presetName}-mlp.safetensors`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  };
}
