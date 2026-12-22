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
import { createGpuEngine, type GpuEngine, type SceneMode } from "@stratum/gpu";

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
    formation: "The Spring · Stone Hall Open to the Sea",
    notes: [],
  },
  {
    index: 1,
    path: "/works",
    numeral: "I",
    name: "Designs",
    subtitle: "Systems, interfaces, and engines built by hand.",
    formation: "The Atelier · Drafting Table & Models",
    notes: [
      {
        title: "Stratum Engine",
        meta: "2026 · Zig Wasm + Native WebGPU Splat + Procedural 3D + .rdnk",
        body: "Zero-VDOM UI runtime, deterministic ownership scopes, 17 KB Zig physics kernel, native 1.18M WebGPU Gaussian Splat + living water video, procedural raymarched twin, and a 3-layer GPU Neural MLP.",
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
    formation: "The Library · Double-Height Colonnade",
    notes: [
      {
        title: "Care is a craft, and it shows in the details",
        meta: "Architecture · WebGPU · Ownership",
        body: "Replacing Three.js, Spark (3.4 MB), React, GSAP, and Lenis with one deterministic Zig clock, scoped WebGPU buffers, and native HTML.",
      },
    ],
  },
  {
    index: 3,
    path: "/meditations",
    numeral: "III",
    name: "Meditations",
    subtitle: "Dated notes from the workshop.",
    formation: "The Sea · Leather Armchair by the Waves",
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
  sceneMode: SceneMode;
  splatStatus: string;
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
  readonly sceneMode: Signal<SceneMode>;
  readonly painterly: Signal<number>;
  readonly neuralStrength: Signal<number>;
  readonly neuralPreset: Signal<NeuralPreset>;
  readonly telemetry: Signal<LiveTelemetry>;
  setSceneMode(mode: SceneMode): void;
  setPainterly(val: number): void;
  setPreset(preset: NeuralPreset): void;
  setNeuralStrength(val: number): void;
  trainLive(steps?: number): void;
  importWeightsFile(file: File): Promise<void>;
  exportWeightsFile(): void;
}

export function createStage(
  scope: Scope,
  canvas: HTMLCanvasElement,
  router: Router,
): StageController {
  const ready = signal(false);
  const activeStop = signal(stopIndexForPath(router.path()));
  const sceneMode = signal<SceneMode>("splat");
  const painterly = signal(0.95);
  const neuralStrength = signal(0.75);
  const neuralPreset = signal<NeuralPreset>("spring");

  const neural = new NeuralField("spring");

  const telemetry = signal<LiveTelemetry>({
    backend: "booting...",
    adapter: "initializing",
    sceneMode: "splat",
    splatStatus: "decoding .sog...",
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
    const t = gpu.telemetry;
    const splatStatus = t.splatReady
      ? `${(t.splatCount / 1_000_000).toFixed(2)}M · ${t.splatDecodeMs}ms${t.livingVideo ? " · LIVE" : ""}`
      : "decoding .sog...";
    telemetry.set({
      backend: t.backend,
      adapter: t.adapterName,
      sceneMode: t.sceneMode,
      splatStatus,
      fps: t.fps,
      wasmKb: (kernel.telemetry.wasmBytes / 1024).toFixed(2),
      zigMicros: kernel.telemetry.avgStepMicros.toFixed(1),
      particles: t.particleCount,
      neuralSource: neural.sourceLabel,
      neuralLoss: neural.trainSteps > 0 ? neural.lastLoss.toFixed(4) : "—",
      neuralSteps: neural.trainSteps,
      resources: scope.resourceCount,
      domMutations: getDomMutationCount(),
      invariantsOk: kernel.telemetry.invariantsOk,
    });
  };

  router.path.subscribe(scope, (pathname) => {
    const idx = stopIndexForPath(pathname);
    activeStop.set(idx);
    scrollAccum = idx;
    kernel?.setStop(idx, false);
  });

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

  const onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    kernel?.resize(w, h);
    gpu?.resize(w, h);
  };
  scope.listen(window, "resize", onResize, { passive: true });

  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  const syncMotion = () => kernel?.setReducedMotion(mq.matches);
  mq.addEventListener("change", syncMotion);
  scope.onCleanup(() => mq.removeEventListener("change", syncMotion));

  const boot = async () => {
    const k = await ZigKernel.load("/stratum-kernel.wasm");
    if (scope.disposed) return;

    k.init(window.innerWidth, window.innerHeight);
    k.setMode(sceneMode.peek());
    k.setReducedMotion(mq.matches);
    const startStop = stopIndexForPath(router.path.peek());
    k.setStop(startStop, true);
    kernel = k;

    const engine = await createGpuEngine(scope, canvas, k, neural, sceneMode.peek());
    if (scope.disposed) return;

    engine.resize(window.innerWidth, window.innerHeight);
    engine.setPainterly(painterly.peek());
    engine.setNeuralStrength(neuralStrength.peek());
    gpu = engine;
    ready.set(true);
    refreshTelemetry();

    let hudTick = 0;
    scope.raf((dt) => {
      const dirty = k.step(dt);
      engine.renderFrame();
      hudTick++;
      if ((dirty & DIRTY_DOM && hudTick % 12 === 0) || hudTick % 20 === 0) {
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
    sceneMode,
    painterly,
    neuralStrength,
    neuralPreset,
    telemetry,

    setSceneMode(mode) {
      sceneMode.set(mode);
      gpu?.setSceneMode(mode);
      refreshTelemetry();
    },

    setPainterly(val) {
      const clamped = Math.min(Math.max(val, 0), 1.8);
      painterly.set(clamped);
      gpu?.setPainterly(clamped);
    },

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
      const stop = activeStop.peek();
      for (let s = 0; s < steps; s++) {
        const theta = (s / steps) * Math.PI * 2;
        const r = 0.6 + (s % 5) * 0.25;
        const x = Math.cos(theta) * r;
        const y = ((s % 7) - 3) * 0.25;
        const z = Math.sin(theta) * r;
        const inp = [x, y, z, Math.sin(theta), Math.cos(theta), 0, 0, stop / 3];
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
