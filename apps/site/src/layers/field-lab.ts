import { NeuralField, type NeuralPreset, type Scope, signal } from "@stratum/core";
import shader from "./field.wgsl";

const GRAINS = 12_000;
const GRAINS_CPU = 900;
const STEPS_PER_FRAME = 60;
const TRAINING_FRAMES = 90;

/** As mesmas oito entradas do WGSL. */
const features = (x: number, y: number, px = 0, py = 0) => [
  x, y, Math.hypot(x, y), Math.sin(x * 3), Math.cos(y * 3), px, py, 1,
];

interface Renderer {
  frame(dt: number, time: number, pointer: readonly [number, number]): void;
  upload(weights: Float32Array): void;
}

/** Simula e desenha na GPU. Devolve null onde não há WebGPU, e a página cai pro canvas 2D. */
async function createGpuRenderer(scope: Scope, canvas: HTMLCanvasElement): Promise<Renderer | null> {
  const adapter = await navigator.gpu?.requestAdapter();
  const device = await adapter?.requestDevice();
  if (!device || scope.disposed) return null;
  scope.own(device);
  const context = canvas.getContext("webgpu");
  if (!context) return null;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "premultiplied" });

  const module = device.createShaderModule({ code: shader });
  const uniforms = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const weights = device.createBuffer({ size: 2048, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const start = new Float32Array(GRAINS * 4);
  for (let i = 0; i < GRAINS; i++) {
    start[i * 4] = Math.random() * 2 - 1;
    start[i * 4 + 1] = Math.random() * 2 - 1;
  }
  const grains = device.createBuffer({ size: start.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(grains, 0, start);

  const simulate = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "step" } });
  const draw = device.createRenderPipeline({
    layout: "auto",
    vertex: { module, entryPoint: "vert" },
    fragment: {
      module,
      entryPoint: "frag",
      targets: [{
        format,
        blend: {
          color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
        },
      }],
    },
    primitive: { topology: "triangle-strip" },
  });
  const simulateGroup = device.createBindGroup({
    layout: simulate.getBindGroupLayout(0),
    entries: [uniforms, grains, weights].map((buffer, binding) => ({ binding, resource: { buffer } })),
  });
  const drawGroup = device.createBindGroup({
    layout: draw.getBindGroupLayout(0),
    entries: [uniforms, grains].map((buffer, binding) => ({ binding, resource: { buffer } })),
  });
  const sim = new Float32Array(8);

  return {
    upload: (data) => device.queue.writeBuffer(weights, 0, new Float32Array(data)),
    frame(dt, time, pointer) {
      sim.set([canvas.width, canvas.height, dt, time, pointer[0], pointer[1], 1.15 * Math.min(devicePixelRatio, 2), 0]);
      device.queue.writeBuffer(uniforms, 0, sim);
      const encoder = device.createCommandEncoder();
      const compute = encoder.beginComputePass();
      compute.setPipeline(simulate);
      compute.setBindGroup(0, simulateGroup);
      compute.dispatchWorkgroups(Math.ceil(GRAINS / 64));
      compute.end();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }],
      });
      pass.setPipeline(draw);
      pass.setBindGroup(0, drawGroup);
      pass.draw(4, GRAINS);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}

/** O mesmo campo em JavaScript, com menos poeira, pra navegador sem WebGPU. */
function createCpuRenderer(canvas: HTMLCanvasElement, field: NeuralField): Renderer | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const place = () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, vx: 0, vy: 0 });
  const grains = Array.from({ length: GRAINS_CPU }, place);
  return {
    upload: () => {},
    frame(dt, _time, pointer) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "#e5738a";
      ctx.lineWidth = 1.5 * Math.min(devicePixelRatio, 2);
      ctx.lineCap = "round";
      ctx.beginPath();
      const blend = Math.min(1, dt * 4);
      for (const g of grains) {
        const [fx, fy] = field.forward(features(g.x, g.y, pointer[0], pointer[1]));
        g.vx += (fx * 1.4 - g.vx) * blend;
        g.vy += (fy * 1.4 - g.vy) * blend;
        g.x += g.vx * dt;
        g.y += g.vy * dt;
        if (Math.abs(g.x) > 1.05 || Math.abs(g.y) > 1.05 || Math.random() < dt * 0.3) Object.assign(g, place());
        const x = ((g.x + 1) / 2) * canvas.width;
        const y = ((g.y + 1) / 2) * canvas.height;
        ctx.moveTo(x, y);
        ctx.lineTo(x - g.vx * canvas.width * 0.03, y - g.vy * canvas.width * 0.03);
      }
      ctx.stroke();
    },
  };
}

export function createFieldLab(scope: Scope) {
  const field = new NeuralField("tidal");
  const canvas = document.createElement("canvas");
  canvas.className = "field-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Dust following a neural field");

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const playing = signal(!calm.matches);
  const preset = signal<NeuralPreset | "swirl">("tidal");
  const loss = signal("");
  const engine = signal<"loading" | "gpu" | "cpu" | "none">("loading");

  let renderer: Renderer | null = null;
  let visible = false;
  let training = 0;
  let dirty = true;
  let preroll = calm.matches ? 90 : 0;
  let time = 0;
  let pointer: readonly [number, number] = [0, 0];

  const start = async () => {
    renderer = await createGpuRenderer(scope, canvas).catch(() => null);
    if (scope.disposed) return;
    engine.set(renderer ? "gpu" : "cpu");
    if (!renderer) renderer = createCpuRenderer(canvas, field);
    if (!renderer) engine.set("none");
    dirty = true;
  };
  void start();

  const load = (name: NeuralPreset) => {
    field.loadPreset(name);
    preset.set(name);
    training = 0;
    loss.set("");
    dirty = true;
    if (!playing.peek()) preroll = 90;
  };

  /** SGD de verdade: pontos ao acaso, com um redemoinho como resposta certa. */
  const train = () => {
    training = TRAINING_FRAMES;
    preset.set("swirl");
    playing.set(true);
  };

  const learn = () => {
    let total = 0;
    for (let i = 0; i < STEPS_PER_FRAME; i++) {
      const x = Math.random() * 2 - 1;
      const y = Math.random() * 2 - 1;
      total += field.trainStep(features(x, y), [-y * 0.8 - x * 0.12, x * 0.8 - y * 0.12, 0, 0], 0.03);
    }
    training--;
    loss.set((total / STEPS_PER_FRAME).toFixed(4));
    dirty = true;
  };

  scope.listen(canvas, "pointermove", (e) => {
    const box = canvas.getBoundingClientRect();
    pointer = [((e.clientX - box.left) / box.width) * 2 - 1, ((e.clientY - box.top) / box.height) * 2 - 1];
  });
  scope.listen(canvas, "pointerleave", () => {
    pointer = [0, 0];
  });
  scope.listen(calm, "change", () => playing.set(!calm.matches));

  const seen = scope.own(
    new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
    }),
  );
  seen.observe(canvas);
  const sized = scope.own(
    new ResizeObserver(() => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (!playing.peek()) preroll = Math.max(preroll, 1);
    }),
  );
  sized.observe(canvas);

  const tick = (dt: number) => {
    if (dirty) renderer?.upload(field.weights);
    dirty = false;
    time += dt;
    renderer?.frame(dt, time, pointer);
  };

  scope.raf((dt) => {
    if (!renderer || !visible) return;
    if (training > 0) learn();
    if (playing.peek()) tick(dt);
    // Pausado, o campo ainda precisa de um quadro que mostre o fluxo.
    else for (; preroll > 0; preroll--) tick(1 / 60);
  });

  return { canvas, playing, preset, loss, engine, load, train, toggle: () => playing.set((p) => !p) };
}
