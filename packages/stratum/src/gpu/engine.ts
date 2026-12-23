import { FRAME_BYTES, type ZigKernel } from "../bridge";
import { MLP_BUFFER_FLOATS, type NeuralField } from "../neural/mlp";
import type { Scope } from "../scope";
import computeWgsl from "./shaders/compute.wgsl";
import worldWgsl from "./shaders/world.wgsl";
import { createSplatPass, type SplatPass } from "./splat-pass";

export const PARTICLE_COUNT = 3_072;

export interface GpuEngineTelemetry {
  backend: "webgpu" | "cpu-depth-warp" | "canvas2d-fallback";
  adapterName: string;
  splatReady: boolean;
  splatCount: number;
  splatDecodeMs: number;
  livingVideo: boolean;
  /** What is on screen, in words, when it is not the splat scene. */
  sceneStatus?: string;
  particleCount: number;
  fps: number;
  frameMs: number;
  neuralParams: number;
}

export interface GpuEngine {
  readonly telemetry: GpuEngineTelemetry;
  setPainterly(amount: number): void;
  setNeuralStrength(strength: number): void;
  uploadNeuralWeights(): void;
  resize(width: number, height: number): void;
  renderFrame(): void;
}

/**
 * Stratum Native WebGPU Gaussian Splat + Living Video + Neural Field Compute Engine.
 *
 * Zero Three.js, zero Spark: decodes PlayCanvas SOG v2 (1.18M Gaussians) bit-exactly
 * via WebGPU, projects directional oil-painting brushstrokes that crystallize into
 * sharp photorealism on approach/gaze, repaints living water GPU-to-GPU, and floats
 * sunlit dust motes driven by a real 3-layer MLP in WGSL Compute Shaders.
 *
 * Without a real GPU the same hall runs on the CPU (../cpu/depth-warp.ts). A software WebGPU adapter counts as no GPU: it
 * would take every core and still not reach one frame per second. If the CPU version cannot load, the poster stays.
 */
export async function createGpuEngine(
  scope: Scope,
  canvas: HTMLCanvasElement,
  kernel: ZigKernel,
  neural: NeuralField,
  options: { forceCpu?: boolean } = {},
): Promise<GpuEngine> {
  let neuralStrength = 0.75;

  if (!options.forceCpu && typeof navigator !== "undefined" && "gpu" in navigator && navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter({
        powerPreference: "high-performance",
      });
      if (adapter && !isSoftware(adapter)) {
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
          );
        }
      }
    } catch (err) {
      console.warn("[stratum:gpu] WebGPU init failed, drawing on the CPU:", err);
    }
  }

  try {
    return await createCpuBackend(scope, canvas, kernel);
  } catch (err) {
    if (!scope.disposed) console.warn("[stratum:cpu] Depth warp failed, keeping the poster:", err);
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
  );
}

function isSoftware(adapter: GPUAdapter): boolean {
  const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo & { isFallbackAdapter?: boolean } }).info;
  return Boolean(info?.isFallbackAdapter);
}

/** The hall on the CPU. Loaded on demand, so a visitor with a GPU never downloads it. */
async function createCpuBackend(scope: Scope, canvas: HTMLCanvasElement, kernel: ZigKernel): Promise<GpuEngine> {
  const { createDepthWarp } = await import("../cpu/depth-warp");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hall = await createDepthWarp({ scope, canvas, kernel, reducedMotion });
  const telemetry: GpuEngineTelemetry = {
    backend: "cpu-depth-warp",
    adapterName: "Zig Wasm SIMD on the CPU",
    splatReady: false,
    splatCount: 0,
    splatDecodeMs: Math.round(hall.stats.loadMs),
    livingVideo: false,
    sceneStatus: "depth warp",
    particleCount: 0,
    fps: 60,
    frameMs: 16.6,
    neuralParams: 484,
  };
  let last = performance.now();
  return {
    telemetry,
    setPainterly: hall.setPainterly,
    // The neural dust needs a compute shader.
    setNeuralStrength() {},
    uploadNeuralWeights() {},
    resize: hall.resize,
    renderFrame() {
      hall.frame();
      const now = performance.now();
      telemetry.frameMs = telemetry.frameMs * 0.9 + (now - last) * 0.1;
      telemetry.fps = Math.round(1000 / Math.max(telemetry.frameMs, 1));
      last = now;
      telemetry.livingVideo = hall.stats.water;
      telemetry.sceneStatus = `CPU depth warp · ${hall.stats.width}×${hall.stats.height} · ${hall.stats.frameMs.toFixed(1)}ms${hall.stats.water ? " · LIVE" : ""}`;
    },
  };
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
): GpuEngine {
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({
    device,
    format,
    alphaMode: "premultiplied",
  });

  // 1. Uniform buffer mirroring Zig's 256-byte FrameUniforms
  const uniformBuffer = scope.own(
    device.createBuffer({
      label: "stratum-frame-uniforms",
      size: FRAME_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }),
  );

  // 2. Atmospheric sunlit motes storage buffer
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

  // 6. Sunlit dust motes render pipeline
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

  // 7. Native WebGPU SOG v2 Gaussian Splatting + Living Water Video
  let splatPass: SplatPass | null = null;
  let pendingPainterly = 0.95;
  const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo }).info;
  const adapterName = info?.description || info?.architecture || "WebGPU Hardware";

  const telemetry: GpuEngineTelemetry = {
    backend: "webgpu",
    adapterName,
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

      telemetry.livingVideo = Boolean(splatPass?.livingActive);
      device.queue.writeBuffer(uniformBuffer, 0, kernel.frameBytes);

      const encoder = device.createCommandEncoder();

      const cpass = encoder.beginComputePass();
      cpass.setPipeline(computePipeline);
      cpass.setBindGroup(0, computeBindGroup);
      cpass.dispatchWorkgroups(workgroups);
      cpass.end();

      const view = context.getCurrentTexture().createView();
      const rpass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view,
            // Transparent clear while .sog decodes (~500ms) so the server poster shines smoothly behind
            clearValue: splatPass
              ? { r: 0.07, g: 0.055, b: 0.044, a: 1 }
              : { r: 0, g: 0, b: 0, a: 0 },
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });

      if (splatPass) {
        splatPass.draw(rpass, canvas.width, canvas.height);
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

function createCanvas2DFallback(
  _scope: Scope,
  canvas: HTMLCanvasElement,
  _kernel: ZigKernel,
  _neural: NeuralField,
  _getNeuralStrength: () => number,
  setNeuralStrengthVal: (s: number) => void,
): GpuEngine {
  const ctx = canvas.getContext("2d");
  const telemetry: GpuEngineTelemetry = {
    backend: "canvas2d-fallback",
    adapterName: "Static Poster Fallback (WebGPU unavailable)",
    splatReady: false,
    splatCount: 0,
    splatDecodeMs: 0,
    livingVideo: false,
    particleCount: 0,
    fps: 60,
    frameMs: 16.6,
    neuralParams: 484,
  };

  return {
    telemetry,
    setPainterly() {},
    setNeuralStrength: setNeuralStrengthVal,
    uploadNeuralWeights() {},
    resize(width, height) {
      canvas.width = Math.max(1, Math.floor(width));
      canvas.height = Math.max(1, Math.floor(height));
    },
    renderFrame() {
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}
