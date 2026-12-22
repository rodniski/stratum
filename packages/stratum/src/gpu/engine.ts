import { FRAME_BYTES, type ZigKernel } from "../bridge";
import { MLP_BUFFER_FLOATS, type NeuralField } from "../neural/mlp";
import type { Scope } from "../scope";
import computeWgsl from "./shaders/compute.wgsl";
import worldWgsl from "./shaders/world.wgsl";

export const PARTICLE_COUNT = 65_536;

export interface GpuEngineTelemetry {
  backend: "webgpu" | "canvas2d-fallback";
  adapterName: string;
  particleCount: number;
  fps: number;
  frameMs: number;
  neuralParams: number;
}

export interface GpuEngine {
  readonly telemetry: GpuEngineTelemetry;
  setNeuralStrength(strength: number): void;
  uploadNeuralWeights(): void;
  resize(width: number, height: number): void;
  renderFrame(): void;
}

/**
 * Stratum WebGPU Compute + Render Engine.
 *
 * All GPU resources (buffers, pipelines, device) are owned by the passed `Scope`
 * and destroyed deterministically in LIFO order on disposal.
 * Uploads Zig's 256-byte `FrameUniforms` straight from Wasm linear memory to
 * the GPU without allocating a single JS object per frame.
 */
export async function createGpuEngine(
  scope: Scope,
  canvas: HTMLCanvasElement,
  kernel: ZigKernel,
  neural: NeuralField,
): Promise<GpuEngine> {
  let neuralStrength = 1.0;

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

  // 2. 65,536 particles storage buffer (32 bytes each = 2 MB)
  const initialParticles = new Float32Array(PARTICLE_COUNT * 8);
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const seed = (i + 0.5) / PARTICLE_COUNT;
    const angle = seed * Math.PI * 2 * 37.0;
    const rad = 0.5 + (seed * 97.3 % 1) * 5.0;
    const base = i * 8;
    initialParticles[base + 0] = Math.cos(angle) * rad;
    initialParticles[base + 1] = ((seed * 19.7) % 1) * 4.5 - 1.2;
    initialParticles[base + 2] = Math.sin(angle) * rad;
    initialParticles[base + 3] = 0.6;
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

  // 5. Compute pipeline (65,536 particles + MLP forward pass)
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

  // 6. Render pipelines (Architectural backdrop + Additive sunlit particles)
  const worldModule = device.createShaderModule({
    label: "stratum-world-wgsl",
    code: worldWgsl,
  });

  const backdropPipeline = device.createRenderPipeline({
    label: "stratum-backdrop-pipeline",
    layout: "auto",
    vertex: { module: worldModule, entryPoint: "vs_backdrop" },
    fragment: {
      module: worldModule,
      entryPoint: "fs_backdrop",
      targets: [{ format }],
    },
    primitive: { topology: "triangle-list" },
  });

  const backdropBindGroup = device.createBindGroup({
    layout: backdropPipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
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

  // Cleanly destroy device when scope tears down
  scope.onCleanup(() => device.destroy());

  const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo }).info;
  const adapterName = info?.description || info?.architecture || "WebGPU Hardware";

  const telemetry: GpuEngineTelemetry = {
    backend: "webgpu",
    adapterName,
    particleCount: PARTICLE_COUNT,
    fps: 60,
    frameMs: 16.6,
    neuralParams: 484,
  };

  let lastFrameTime = performance.now();
  const workgroups = Math.ceil(PARTICLE_COUNT / 128);

  return {
    telemetry,
    setNeuralStrength(strength: number) {
      setNeuralStrengthVal(strength);
      simF32[1] = strength;
      device.queue.writeBuffer(simBuffer, 0, simData);
    },
    uploadNeuralWeights() {
      device.queue.writeBuffer(neuralBuffer, 0, neural.weights);
    },
    resize(width: number, height: number) {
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

      // Zero-copy upload straight from Zig Wasm linear memory!
      device.queue.writeBuffer(uniformBuffer, 0, kernel.frameBytes);

      const encoder = device.createCommandEncoder();

      // Compute pass: update 65,536 particles + MLP neural inference
      const cpass = encoder.beginComputePass();
      cpass.setPipeline(computePipeline);
      cpass.setBindGroup(0, computeBindGroup);
      cpass.dispatchWorkgroups(workgroups);
      cpass.end();

      // Render pass: backdrop + 65,536 sunlit motes
      const view = context.getCurrentTexture().createView();
      const rpass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view,
            clearValue: { r: 0.055, g: 0.044, b: 0.036, a: 1 },
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });
      rpass.setPipeline(backdropPipeline);
      rpass.setBindGroup(0, backdropBindGroup);
      rpass.draw(3);

      rpass.setPipeline(particlePipeline);
      rpass.setBindGroup(0, particleBindGroup);
      rpass.draw(6, PARTICLE_COUNT);
      rpass.end();

      device.queue.submit([encoder.finish()]);
    },
  };
}

/** Graceful Canvas2D fallback driven by the exact same Zig Wasm matrices & NeuralField. */
function createCanvas2DFallback(
  _scope: Scope,
  canvas: HTMLCanvasElement,
  kernel: ZigKernel,
  neural: NeuralField,
  getNeuralStrength: () => number,
  setNeuralStrengthVal: (s: number) => void,
): GpuEngine {
  const ctx = canvas.getContext("2d");
  const count = 900;
  const pts = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 * 13;
    const r = 0.8 + ((i * 73) % 100) * 0.045;
    pts[i * 3 + 0] = Math.cos(a) * r;
    pts[i * 3 + 1] = (((i * 29) % 100) / 100) * 4.0 - 1.2;
    pts[i * 3 + 2] = Math.sin(a) * r;
  }

  const telemetry: GpuEngineTelemetry = {
    backend: "canvas2d-fallback",
    adapterName: "Software Canvas2D (WebGPU unavailable)",
    particleCount: count,
    fps: 60,
    frameMs: 16.6,
    neuralParams: 484,
  };

  let last = performance.now();

  return {
    telemetry,
    setNeuralStrength: setNeuralStrengthVal,
    uploadNeuralWeights() {},
    resize(width: number, height: number) {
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
        const sx = (cx / cw * 0.5 + 0.5) * w;
        const sy = (0.5 - cy / cw * 0.5) * h;
        const size = Math.max(1, 14 / cw);
        ctx.fillRect(sx, sy, size, size);
      }
    },
  };
}
