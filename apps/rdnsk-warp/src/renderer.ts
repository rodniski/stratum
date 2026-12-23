import { createGovernor, fitWithin, type LabStats, type LabStrategy, watchCamera } from "@stratum/cpu-lab";
import { effect, signal } from "@stratum/core";
import { loadSogSplat, SplatDepthSorter } from "@stratum/core/gpu/sog-loader";
import { rankSplats } from "./lod";
import splatWgsl from "./splat-lod.wgsl";

/**
 * The site's WebGPU path on a software adapter (WARP on Windows, SwiftShader elsewhere), with fewer splats and fewer
 * pixels. Frame time runs from submit until the adapter reports done, because the work happens outside the page.
 */
const TOTAL = 1_177_484;
const KEEP = 300_000;
const BUDGETS = [60, 90, 120, 150, 180, 220, 260, 300].map((k) => k * 1000);
const SCALES = [0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.75, 1] as const;
const LENS = [1.2570041, 0.7070648] as const;
const COPY = 0x8;

async function openAdapter(): Promise<{ adapter: GPUAdapter; note: string; software: boolean }> {
  if (!navigator.gpu) throw new Error("This browser has no WebGPU at all, so the poster stays on screen.");
  const software = await navigator.gpu.requestAdapter({ forceFallbackAdapter: true });
  if (software) return { adapter: software, note: "", software: true };
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    throw new Error("No WebGPU adapter here, hardware or software. This is what a PC without a GPU gets, so the poster stays on screen.");
  }
  return {
    adapter,
    software: false,
    note: "TEST MODE, not CPU: this browser offers no software adapter (forceFallbackAdapter returned null), so the LOD runs on your GPU. To test on the CPU, start Chrome with --use-webgpu-adapter=swiftshader --enable-unsafe-webgpu.",
  };
}

export const strategy: LabStrategy = {
  name: "WARP WebGPU LOD",
  summary: "The site's WebGPU splats on a software adapter, with fewer splats and fewer pixels.",

  async create({ scope, canvas, kernel, painterly, reducedMotion }) {
    const { adapter, note, software } = await openAdapter();
    const device = await adapter.requestDevice();
    scope.onCleanup(() => device.destroy());
    const context = canvas.getContext("webgpu");
    if (!context) throw new Error("WebGPU canvas is unavailable");
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });
    const info = adapter.info;
    const name = [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(" ") || "unknown adapter";

    const abort = scope.abortController().signal;
    const ranked = rankSplats(await loadSogSplat("/splat/spring.sog", device, abort), KEEP);

    const make = (size: number, usage: number) => scope.own(device.createBuffer({ size, usage: usage | COPY }));
    const splatBuffer = make(ranked.gpuData.byteLength, GPUBufferUsage.STORAGE);
    device.queue.writeBuffer(splatBuffer, 0, ranked.gpuData as Float32Array<ArrayBuffer>);
    const orderBuffer = make(KEEP * 4, GPUBufferUsage.STORAGE);
    const params = new Float32Array(40);
    const paramsBuffer = make(params.byteLength, GPUBufferUsage.UNIFORM);

    const firstBitmap = await createImageBitmap(
      await (await fetch("/splat/spring-loop-first.jpg", { signal: abort })).blob(),
      { resizeWidth: 800, resizeHeight: 450 },
    );
    const texture = () =>
      scope.own(
        device.createTexture({
          size: [800, 450],
          format: "rgba8unorm",
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        }),
      );
    const waterFirst = texture();
    const waterNow = texture();
    for (const t of [waterFirst, waterNow]) {
      device.queue.copyExternalImageToTexture({ source: firstBitmap }, { texture: t }, [800, 450]);
    }

    const module = device.createShaderModule({ code: splatWgsl });
    const blend = { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } as const;
    const pipeline = await device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format, blend: { color: blend, alpha: blend } }] },
      primitive: { topology: "triangle-strip" },
    });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: paramsBuffer } },
        { binding: 1, resource: { buffer: splatBuffer } },
        { binding: 2, resource: { buffer: orderBuffer } },
        { binding: 3, resource: device.createSampler({ magFilter: "linear", minFilter: "linear" }) },
        { binding: 4, resource: waterNow.createView() },
        { binding: 5, resource: waterFirst.createView() },
      ],
    });

    const budget = signal(4);
    const scale = signal(4);
    const adaptive = signal(1);
    const stats: LabStats = {
      width: 0,
      height: 0,
      active: "",
      frameMs: 0,
      frameMsOf: software ? "software adapter" : "GPU (test mode)",
      bootMs: 0,
      drawn: 0,
      note: note || `Running on ${name}.`,
    };
    // One level drives both buttons: budget and resolution go down together.
    const governor = createGovernor({ levels: SCALES.length, start: 4, slowMs: 30, fastMs: 12 });
    const camera = watchCamera(kernel);
    let viewport: [number, number] = [1280, 720];
    let sorter = new SplatDepthSorter(BUDGETS[4] ?? 180_000);
    let busy = false;
    let dirty = true;
    let sortedAt = [Number.NaN, 0, 0];
    let water = 0;

    const fit = () => {
      const s = SCALES[scale.peek()] ?? 0.5;
      [stats.width, stats.height] = fitWithin(1280, viewport[0] * s, viewport[1] * s, 1280);
      dirty = true;
    };
    effect(scope, () => {
      scale();
      fit();
    });
    effect(scope, () => {
      sorter = new SplatDepthSorter(Math.min(BUDGETS[budget()] ?? 180_000, KEEP));
      sortedAt = [Number.NaN, 0, 0];
      dirty = true;
    });
    effect(scope, () => {
      painterly();
      dirty = true;
    });

    if (!reducedMotion) {
      const video = document.createElement("video");
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.src = "/splat/spring-loop.mp4";
      const small = new OffscreenCanvas(800, 450);
      const pen = small.getContext("2d", { alpha: false });
      const step = () => {
        if (scope.disposed) return;
        // One video frame per drawn frame: advancing the water does not help if the adapter is busy.
        if (!busy && pen && video.readyState >= 2) {
          pen.drawImage(video, 0, 0, 800, 450);
          device.queue.copyExternalImageToTexture({ source: small }, { texture: waterNow }, [800, 450]);
          water = 1;
          dirty = true;
        }
        video.requestVideoFrameCallback(step);
      };
      if ("requestVideoFrameCallback" in video) {
        video.requestVideoFrameCallback(step);
        video.play().catch(() => {});
      }
      scope.onCleanup(() => {
        video.pause();
        video.removeAttribute("src");
        video.load();
      });
    }

    return {
      stats,
      controls: [
        { label: "Splat budget", min: 0, max: BUDGETS.length - 1, step: 1, value: budget, format: (v) => `${(BUDGETS[v] ?? 0) / 1000}k` },
        { label: "Render scale", min: 0, max: SCALES.length - 1, step: 1, value: scale, format: (v) => `${SCALES[v]}×` },
        { label: "Adaptive LOD", min: 0, max: 1, step: 1, value: adaptive, format: (v) => (v ? "on" : "off") },
      ],
      resize(width, height) {
        viewport = [width, height];
        fit();
      },
      frame() {
        if (busy) return;
        const moved = camera.moved();
        if (!moved && !dirty) return;
        dirty = false;
        const { width, height } = stats;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        const started = performance.now();
        const f = kernel.frame;
        const n = (i: number) => f[i] ?? 0;
        const eye = [n(32), n(33), n(34)] as const;
        if (!(Math.hypot(eye[0] - (sortedAt[0] ?? 0), eye[1] - (sortedAt[1] ?? 0), eye[2] - (sortedAt[2] ?? 0)) < 0.05)) {
          sortedAt = [...eye];
          const order = sorter.sort(ranked.positions, eye[0], eye[1], eye[2], 0, 0, -1);
          device.queue.writeBuffer(orderBuffer, 0, order as Uint32Array<ArrayBuffer>);
        }

        // Column-major view, as in splat-pass.ts.
        const back = unit(eye[0] - n(36), eye[1] - n(37), eye[2] - n(38));
        const right = unit(back[2], 0, -back[0]);
        const up = [
          back[1] * right[2] - back[2] * right[1],
          back[2] * right[0] - back[0] * right[2],
          back[0] * right[1] - back[1] * right[0],
        ] as const;
        for (let c = 0; c < 3; c++) params.set([right[c] ?? 0, up[c] ?? 0, back[c] ?? 0, 0], c * 4);
        const along = (a: readonly number[]) => -((a[0] ?? 0) * eye[0] + (a[1] ?? 0) * eye[1] + (a[2] ?? 0) * eye[2]);
        params.set([along(right), along(up), along(back), 1], 12);
        params.set(f.subarray(0, 16), 16);
        params.set([width, height, (height * 0.5) / Math.tan(n(35) * 0.5), painterly.peek()], 32);
        // Fewer splats, each one larger: the total covered area stays the same.
        params.set([Math.sqrt(TOTAL / sorter.count) * 0.92, water, LENS[0], LENS[1]], 36);
        device.queue.writeBuffer(paramsBuffer, 0, params);

        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: context.getCurrentTexture().createView(),
              clearValue: { r: 0.07, g: 0.055, b: 0.044, a: 1 },
              loadOp: "clear",
              storeOp: "store",
            },
          ],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(4, sorter.count);
        pass.end();
        device.queue.submit([encoder.finish()]);
        busy = true;
        const count = sorter.count;
        device.queue.onSubmittedWorkDone().then(
          () => {
            busy = false;
            const ms = performance.now() - started;
            stats.frameMs = stats.drawn === 0 ? ms : stats.frameMs * 0.85 + ms * 0.15;
            stats.drawn++;
            stats.active = `${count / 1000}k of 1,177k splats`;
            if (adaptive.peek() < 1) return;
            const level = governor.push(ms);
            if (level === null) return;
            scale.set(level);
            budget.set(level);
          },
          () => {
            busy = false;
          },
        );
      },
    };
  },
};

function unit(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}
