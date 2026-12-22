import { FRAME_BYTES, type ZigKernel } from "../bridge";
import { MLP_BUFFER_FLOATS, type NeuralField } from "../neural/mlp";
import type { Scope } from "../scope";
import { createProceduralPass } from "./procedural-pass";
import computeWgsl from "./shaders/compute.wgsl";
import worldWgsl from "./shaders/world.wgsl";
import { createSplatPass, type SplatPass } from "./splat-pass";

export const PARTICLE_COUNT = 16_384;
export const SPLAT_MOTE_COUNT = 3_072;

export type SceneMode = "splat" | "procedural";

export interface GpuEngineTelemetry {
  backend: "webgpu" | "canvas2d-fallback";
  adapterName: string;
  sceneMode: SceneMode;
  splatReady: boolean;
  splatCount: number;
  splatDecodeMs: number;
  livingVideo: boolean;
  particleCount: number;
  fps: number;
  frameMs: number;
  neuralParams: number;
}

export interface GpuEngine {
  readonly telemetry: GpuEngineTelemetry;
  setSceneMode(mode: SceneMode): void;
  setPainterly(amount: number): void;
  setNeuralStrength(strength: number): void;
  uploadNeuralWeights(): void;
  resize(width: number, height: number): void;
  renderFrame(): void;
}

/**
 * Stratum Dual-Path WebGPU Compute + Render Engine:
 *
 *   Path 1 (`splat`):      Native WebGPU 3D Gaussian Splatting (`.sog` v2, 1.18M Gaussians)
 *                          + GPU-to-GPU living cascading water video + sunlit neural dust motes
 *   Path 2 (`procedural`): 100% Procedural zero-asset raymarched 3D stone hall (stepped water,
 *                          skylight god-rays, colonnades, olive trees, sea) + 16k neural motes
 *
 * Both paths share the exact same 256-byte zero-copy Zig Wasm kernel and 3-layer GPU Neural MLP.
 */
export async function createGpuEngine(
  scope: Scope,
  canvas: HTMLCanvasElement,
  kernel: ZigKernel,
  neural: NeuralField,
  initialMode: SceneMode = "splat",
): Promise<GpuEngine> {
  let neuralStrength = 0.85;
  let sceneMode: SceneMode = initialMode;

  if (typeof navigator !== "undefined" && "gpu" in navigator && navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter({
        powerPreference: "high-performance",
      });
      if (adapter) {
        const device = await adapter.requestDevice();
        const context = canvas.getContext("webgpu");
        if (context) {
          return createWebGpuBackend(
            scope,
            canvas,
            device,
            context,
            adapter,
            kernel,
            neural,
            () => neuralStrength,
            (s) => {
              neuralStrength = s;
            },
            () => sceneMode,
            (m) => {
              sceneMode = m;
            },
          );
        }
      }
    } catch (err) {
      console.warn("[stratum:gpu] WebGPU init failed, using Canvas2D fallback:", err);
    }
  }

  return createCanvas2DFallback(
    scope,
    canvas,
    kernel,
    neural,
    () => neuralStrength,
    (s) => {
      neuralStrength = s;
    },
    () => sceneMode,
    (m) => {
      sceneMode = m;
    },
  );
}

function createWebGpuBackend(
  scope: Scope,
  canvas: HTMLCanvasElement,
  device: GPUDevice,
  context: GPUCanvasContext,
  adapter: GPUAdapter,
  kernel: ZigKernel,
  neural: NeuralField,
  getNeuralStrength: () => number,
  setNeuralStrengthVal: (s: number) => void,
  getSceneMode: () => SceneMode,
  setSceneModeVal: (m: SceneMode) => void,
): GpuEngine {
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({
    device,
    format,
    alphaMode: "opaque",
  });

  // 1. Uniform buffer mirroring Zig's 256-byte FrameUniforms
  const uniformBuffer = scope.own(
    device.createBuffer({
      label: "stratum-frame-uniforms",
      size: FRAME_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }),
  );

  // 2. Atmospheric sunlit motes storage buffer (32 bytes each)
  const initialParticles = new Float32Array(PARTICLE_COUNT * 8);
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const seed = (i + 0.5) / PARTICLE_COUNT;
    const base = i * 8;
    initialParticles[base + 0] = (((seed * 97.3) % 1) - 0.5) * 6.0;
    initialParticles[base + 1] = ((seed * 19.7) % 1) * 3.0 - 1.0;
    initialParticles[base + 2] = -2.0 - ((seed * 41.1) % 1) * 6.0;
    initialParticles[base + 3] = 0.45;
    initialParticles[base + 4] = 0;
    initialParticles[base + 5] = 0;
    initialParticles[base + 6] = 0;
    initialParticles[base + 7] = seed;
  }

  const particleBuffer = scope.own(
    device.createBuffer({
      label: "stratum-particles",
      size: initialParticles.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }),
  );
  device.queue.writeBuffer(particleBuffer, 0, initialParticles);

  // 3. Neural network weights storage buffer (512 float32 = 2 KB)
  const neuralBuffer = scope.own(
    device.createBuffer({
      label: "stratum-neural-mlp",
      size: MLP_BUFFER_FLOATS * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }),
  );
  device.queue.writeBuffer(neuralBuffer, 0, neural.weights);

  // 4. Simulation params uniform (16 bytes)
  const simData = new ArrayBuffer(16);
  const simU32 = new Uint32Array(simData);
  const simF32 = new Float32Array(simData);
  simU32[0] = PARTICLE_COUNT;
  simF32[1] = getNeuralStrength();

  const simBuffer = scope.own(
    device.createBuffer({
      label: "stratum-sim-params",
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }),
  );
  device.queue.writeBuffer(simBuffer, 0, simData);

  // 5. Compute pipeline (sunlit dust motes + GPU Neural MLP)
  const computeModule = device.createShaderModule({
    label: "stratum-compute-wgsl",
    code: computeWgsl,
  });
  const computePipeline = device.createComputePipeline({
    label: "stratum-compute-pipeline",
    layout: "auto",
    compute: { module: computeModule, entryPoint: "cs_main" },
  });
  const computeBindGroup = device.createBindGroup({
    layout: computePipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: particleBuffer } },
      { binding: 2, resource: { buffer: neuralBuffer } },
      { binding: 3, resource: { buffer: simBuffer } },
    ],
  });

  // 6. Path 2: Procedural 3D Architectural Hall Pass (instant boot, zero assets)
  const proceduralPass = createProceduralPass(device, format, uniformBuffer);

  // 7. Atmospheric sunlit dust motes render pipeline
  const worldModule = device.createShaderModule({
    label: "stratum-world-wgsl",
    code: worldWgsl,
  });
  const particlePipeline = device.createRenderPipeline({
    label: "stratum-particle-pipeline",
    layout: "auto",
    vertex: { module: worldModule, entryPoint: "vs_particle" },
    fragment: {
      module: worldModule,
      entryPoint: "fs_particle",
      targets: [
        {
          format,
          blend: {
            color: {
              srcFactor: "src-alpha",
              dstFactor: "one",
              operation: "add",
            },
            alpha: {
              srcFactor: "one",
              dstFactor: "one-minus-src-alpha",
              operation: "add",
            },
          },
        },
      ],
    },
    primitive: { topology: "triangle-list" },
  });
  const particleBindGroup = device.createBindGroup({
    layout: particlePipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: particleBuffer } },
    ],
  });

  // 8. Path 1: Native WebGPU SOG v2 Gaussian Splatting + Living Water Video (streams in async!)
  let splatPass: SplatPass | null = null;
  let pendingPainterly = 0.85;
  const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo }).info;
  const adapterName = info?.description || info?.architecture || "WebGPU Hardware";

  const telemetry: GpuEngineTelemetry = {
    backend: "webgpu",
    adapterName,
    sceneMode: getSceneMode(),
    splatReady: false,
    splatCount: 0,
    splatDecodeMs: 0,
    livingVideo: false,
    particleCount: PARTICLE_COUNT,
    fps: 60,
    frameMs: 16.6,
    neuralParams: 484,
  };

  createSplatPass(scope, device, format, uniformBuffer, kernel, {
    sog: "/splat/spring.sog",
    video: "/splat/spring-loop.mp4",
    firstFrame: "/splat/spring-loop-first.jpg",
  })
    .then((pass) => {
      if (scope.disposed) return;
      splatPass = pass;
      pass.setPainterly(pendingPainterly);
      telemetry.splatReady = true;
      telemetry.splatCount = pass.splatCount;
      telemetry.splatDecodeMs = Math.round(pass.decodeMs);
      console.info(
        `[stratum:splat] Decoded ${pass.splatCount.toLocaleString()} Gaussians in ${pass.decodeMs.toFixed(0)} ms (WebGPU native, zero Three/Spark)`,
      );
    })
    .catch((err) => {
      console.error("[stratum:splat] Failed to initialize native WebGPU splat pass:", err);
    });

  scope.onCleanup(() => device.destroy());

  let lastFrameTime = performance.now();
  const workgroups = Math.ceil(PARTICLE_COUNT / 128);

  return {
    telemetry,
    setSceneMode(mode) {
      setSceneModeVal(mode);
      telemetry.sceneMode = mode;
      kernel.setMode(mode);
    },
    setPainterly(amount) {
      pendingPainterly = amount;
      splatPass?.setPainterly(amount);
    },
    setNeuralStrength(strength) {
      setNeuralStrengthVal(strength);
      simF32[1] = strength;
      device.queue.writeBuffer(simBuffer, 0, simData);
    },
    uploadNeuralWeights() {
      device.queue.writeBuffer(neuralBuffer, 0, neural.weights);
    },
    resize(width, height) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
    },
    renderFrame() {
      const now = performance.now();
      const elapsed = now - lastFrameTime;
      lastFrameTime = now;
      if (elapsed > 0.5) {
        telemetry.frameMs = telemetry.frameMs * 0.9 + elapsed * 0.1;
        telemetry.fps = Math.round(1000 / Math.max(telemetry.frameMs, 1));
      }

      const mode = getSceneMode();
      telemetry.livingVideo = Boolean(splatPass?.livingActive);

      // Zero-copy upload straight from Zig Wasm linear memory!
      device.queue.writeBuffer(uniformBuffer, 0, kernel.frameBytes);

      const encoder = device.createCommandEncoder();

      // Compute pass: sunlit neural dust motes & cascading water mist
      const cpass = encoder.beginComputePass();
      cpass.setPipeline(computePipeline);
      cpass.setBindGroup(0, computeBindGroup);
      cpass.dispatchWorkgroups(workgroups);
      cpass.end();

      // Render pass: either Path 1 (Native WebGPU Splat + Living Water) or Path 2 (Procedural 3D Hall)
      const view = context.getCurrentTexture().createView();
      const rpass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view,
            clearValue: { r: 0.07, g: 0.055, b: 0.044, a: 1 },
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });

      if (mode === "splat" && splatPass) {
        splatPass.draw(rpass, canvas.width, canvas.height);
        // Subtle sunlit golden motes floating inside the splat hall
        if (getNeuralStrength() > 0.01) {
          rpass.setPipeline(particlePipeline);
          rpass.setBindGroup(0, particleBindGroup);
          rpass.draw(6, SPLAT_MOTE_COUNT);
        }
      } else {
        // Path 2: 100% Procedural 3D Architectural Hall (also acts as instant fallback while .sog decodes)
        proceduralPass.draw(rpass);
        if (getNeuralStrength() > 0.01) {
          rpass.setPipeline(particlePipeline);
          rpass.setBindGroup(0, particleBindGroup);
          rpass.draw(6, PARTICLE_COUNT);
        }
      }

      rpass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}

/** Graceful Canvas2D fallback driven by the exact same Zig Wasm matrices. */
function createCanvas2DFallback(
  _scope: Scope,
  canvas: HTMLCanvasElement,
  kernel: ZigKernel,
  neural: NeuralField,
  getNeuralStrength: () => number,
  setNeuralStrengthVal: (s: number) => void,
  getSceneMode: () => SceneMode,
  setSceneModeVal: (m: SceneMode) => void,
): GpuEngine {
  const ctx = canvas.getContext("2d");
  const count = 600;
  const pts = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 * 13;
    const r = 0.8 + ((i * 73) % 100) * 0.045;
    pts[i * 3 + 0] = Math.cos(a) * r;
    pts[i * 3 + 1] = (((i * 29) % 100) / 100) * 4.0 - 1.2;
    pts[i * 3 + 2] = -3.0 + Math.sin(a) * r;
  }

  const telemetry: GpuEngineTelemetry = {
    backend: "canvas2d-fallback",
    adapterName: "Software Canvas2D (WebGPU unavailable)",
    sceneMode: getSceneMode(),
    splatReady: false,
    splatCount: 0,
    splatDecodeMs: 0,
    livingVideo: false,
    particleCount: count,
    fps: 60,
    frameMs: 16.6,
    neuralParams: 484,
  };

  let last = performance.now();

  return {
    telemetry,
    setSceneMode(mode) {
      setSceneModeVal(mode);
      telemetry.sceneMode = mode;
      kernel.setMode(mode);
    },
    setPainterly() {},
    setNeuralStrength: setNeuralStrengthVal,
    uploadNeuralWeights() {},
    resize(width, height) {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
    },
    renderFrame() {
      if (!ctx) return;
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      if (dt > 0.001) telemetry.fps = Math.round(1 / dt);

      const w = canvas.width;
      const h = canvas.height;
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#120e0b");
      grad.addColorStop(0.65, "#221a14");
      grad.addColorStop(1, "#0f0c09");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      const vp = kernel.frame;
      const t = vp[48] ?? 0;
      const gain = getNeuralStrength();

      ctx.fillStyle = "rgba(226, 185, 105, 0.72)";
      for (let i = 0; i < count; i++) {
        const px = pts[i * 3 + 0] ?? 0;
        const py = pts[i * 3 + 1] ?? 0;
        const pz = pts[i * 3 + 2] ?? 0;
        const nn =
          i % 4 === 0
            ? neural.forward([px * 0.2, py * 0.2, pz * 0.2, Math.sin(t), Math.cos(t), 0, 0, 0])
            : [0, 0, 0, 0];
        const x = px + (nn[0] ?? 0) * 0.35 * gain;
        const y = py + (nn[1] ?? 0) * 0.35 * gain;
        const z = pz + (nn[2] ?? 0) * 0.35 * gain;

        const cx = (vp[0] ?? 1) * x + (vp[4] ?? 0) * y + (vp[8] ?? 0) * z + (vp[12] ?? 0);
        const cy = (vp[1] ?? 0) * x + (vp[5] ?? 1) * y + (vp[9] ?? 0) * z + (vp[13] ?? 0);
        const cw = (vp[3] ?? 0) * x + (vp[7] ?? 0) * y + (vp[11] ?? 0) * z + (vp[15] ?? 1);
        if (cw <= 0.1) continue;
        const sx = ((cx / cw) * 0.5 + 0.5) * w;
        const sy = (0.5 - (cy / cw) * 0.5) * h;
        const size = Math.max(1, 14 / cw);
        ctx.fillRect(sx, sy, size, size);
      }
    },
  };
}
