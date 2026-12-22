import type { ZigKernel } from "../bridge";
import type { Scope } from "../scope";
import splatWgsl from "./shaders/splat.wgsl";
import { type DecodedSplatScene, loadSogSplat, SplatDepthSorter } from "./sog-loader";

export interface SplatPass {
  readonly ready: boolean;
  readonly splatCount: number;
  readonly decodeMs: number;
  readonly livingActive: boolean;
  setPainterly(amount: number): void;
  draw(rpass: GPURenderPassEncoder, width: number, height: number): void;
}

/**
 * Native WebGPU 3D Gaussian Splatting + GPU-to-GPU Living Video Pass.
 *
 * Loads `/splat/spring.sog` (1.18M Gaussians) and `/splat/spring-loop.mp4`,
 * projects Gaussians via EWA covariance splatting in WGSL, depth-sorts on
 * camera motion using a 4096-bucket counting sort, and uploads decoded video
 * frames straight into a WebGPU texture on `requestVideoFrameCallback` with
 * zero per-frame BindGroup allocation.
 */
export async function createSplatPass(
  scope: Scope,
  device: GPUDevice,
  format: GPUTextureFormat,
  uniformBuffer: GPUBuffer,
  kernel: ZigKernel,
  urls: {
    sog: string;
    video: string;
    firstFrame: string;
  },
): Promise<SplatPass> {
  const ctrl = scope.abortController();
  const scene: DecodedSplatScene = await loadSogSplat(urls.sog, device, ctrl.signal);
  if (scope.disposed) {
    throw new Error("[stratum:splat] Scope disposed during SOG load");
  }

  // 1. Upload packed 48-byte Gaussians + initial depth order to GPU storage buffers
  const splatBuffer = scope.own(
    device.createBuffer({
      label: "stratum-splat-gaussians",
      size: scene.gpuData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }),
  );
  device.queue.writeBuffer(splatBuffer, 0, scene.gpuData as Float32Array<ArrayBuffer>);

  const indexBuffer = scope.own(
    device.createBuffer({
      label: "stratum-splat-order",
      size: scene.initialOrder.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }),
  );
  device.queue.writeBuffer(indexBuffer, 0, scene.initialOrder as Uint32Array<ArrayBuffer>);

  // SplatParams uniform: mat4 view (64B) + viewport (16B) + video_lens (16B) = 96 bytes
  const paramsData = new Float32Array(24);
  const paramsBuffer = scope.own(
    device.createBuffer({
      label: "stratum-splat-params",
      size: paramsData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }),
  );

  // 2. Load first-frame reference image into two matching GPUTextures (`firstTex` + `nowTex`)
  const firstRes = await fetch(urls.firstFrame, { signal: ctrl.signal });
  const firstBlob = await firstRes.blob();
  const firstBitmap = await createImageBitmap(firstBlob, { colorSpaceConversion: "none" });
  const texW = firstBitmap.width;
  const texH = firstBitmap.height;

  const makeVideoTex = (label: string) =>
    scope.own(
      device.createTexture({
        label,
        size: [texW, texH, 1],
        format: "rgba8unorm",
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.RENDER_ATTACHMENT,
      }),
    );

  const firstTex = makeVideoTex("stratum-living-first");
  const nowTex = makeVideoTex("stratum-living-now");
  device.queue.copyExternalImageToTexture({ source: firstBitmap }, { texture: firstTex }, [
    texW,
    texH,
  ]);
  device.queue.copyExternalImageToTexture({ source: firstBitmap }, { texture: nowTex }, [
    texW,
    texH,
  ]);
  firstBitmap.close();

  // 3. Living loop video: GPU-to-GPU frame upload via requestVideoFrameCallback
  const video = document.createElement("video");
  video.src = urls.video;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous";

  let videoHasFrame = false;
  let videoAlive = true;
  const hasRvfc = typeof (video as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === "function";

  const uploadFrame = () => {
    if (!videoAlive || scope.disposed) return;
    if (video.readyState >= 2 && video.videoWidth > 0) {
      try {
        device.queue.copyExternalImageToTexture(
          { source: video },
          { texture: nowTex },
          [Math.min(texW, video.videoWidth), Math.min(texH, video.videoHeight)],
        );
        videoHasFrame = true;
      } catch {
        // Ignore transient decode frame errors
      }
    }
    if (hasRvfc) {
      (
        video as HTMLVideoElement & {
          requestVideoFrameCallback(cb: () => void): number;
        }
      ).requestVideoFrameCallback(uploadFrame);
    }
  };

  if (hasRvfc) {
    (
      video as HTMLVideoElement & {
        requestVideoFrameCallback(cb: () => void): number;
      }
    ).requestVideoFrameCallback(uploadFrame);
  }
  video.play().catch(() => {});

  scope.onCleanup(() => {
    videoAlive = false;
    video.pause();
    video.removeAttribute("src");
    video.load();
  });

  // 4. WebGPU render pipeline with premultiplied alpha blending (back-to-front)
  const module = device.createShaderModule({
    label: "stratum-splat-wgsl",
    code: splatWgsl,
  });

  const sampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
  });

  const pipeline = device.createRenderPipeline({
    label: "stratum-splat-pipeline",
    layout: "auto",
    vertex: { module, entryPoint: "vs_splat" },
    fragment: {
      module,
      entryPoint: "fs_splat",
      targets: [
        {
          format,
          blend: {
            color: {
              srcFactor: "one",
              dstFactor: "one-minus-src-alpha",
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

  const group0 = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: paramsBuffer } },
      { binding: 2, resource: { buffer: splatBuffer } },
      { binding: 3, resource: { buffer: indexBuffer } },
    ],
  });

  const group1 = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: sampler },
      { binding: 1, resource: nowTex.createView() },
      { binding: 2, resource: firstTex.createView() },
    ],
  });

  // SHARP 30mm equivalent lens for 2000x1125 (16:9) hall photo
  const focal30 = (30 * Math.hypot(2000, 1125)) / Math.hypot(36, 24);
  const lensX = 2000 / focal30;
  const lensY = 1125 / focal30;

  // Depth sorter re-sorts smoothly on camera motion
  const sorter = new SplatDepthSorter(scene.count);
  let lastSortFx = 0;
  let lastSortFy = 0;
  let lastSortFz = -1;
  let lastSortCx = 0;
  let lastSortCy = 0;
  let lastSortCz = 0;
  let framesSinceSort = 0;
  let painterlyAmount = 0.85;

  const writeViewMatrix = (
    ex: number,
    ey: number,
    ez: number,
    tx: number,
    ty: number,
    tz: number,
  ): [number, number, number] => {
    let zx = ex - tx;
    let zy = ey - ty;
    let zz = ez - tz;
    const zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl;
    zy /= zl;
    zz /= zl;

    let xx = zz;
    let xy = 0;
    let xz = -zx;
    const xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl;
    xy /= xl;
    xz /= xl;

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    paramsData[0] = xx;
    paramsData[1] = yx;
    paramsData[2] = zx;
    paramsData[3] = 0;
    paramsData[4] = xy;
    paramsData[5] = yy;
    paramsData[6] = zy;
    paramsData[7] = 0;
    paramsData[8] = xz;
    paramsData[9] = yz;
    paramsData[10] = zz;
    paramsData[11] = 0;
    paramsData[12] = -(xx * ex + xy * ey + xz * ez);
    paramsData[13] = -(yx * ex + yy * ey + yz * ez);
    paramsData[14] = -(zx * ex + zy * ey + zz * ez);
    paramsData[15] = 1;

    return [-zx, -zy, -zz];
  };

  return {
    ready: true,
    splatCount: scene.count,
    decodeMs: scene.decodeMs,
    get livingActive() {
      return videoHasFrame && !video.paused;
    },
    setPainterly(amount: number) {
      painterlyAmount = Math.min(Math.max(amount, 0), 2.0);
    },
    draw(rpass, width, height) {
      const f = kernel.frame;
      const ex = f[32] ?? 0;
      const ey = f[33] ?? 0;
      const ez = f[34] ?? 0;
      const fovRad = f[35] ?? 0.65;
      const tx = f[36] ?? 0;
      const ty = f[37] ?? 0;
      const tz = f[38] ?? -10;

      const [fxDir, fyDir, fzDir] = writeViewMatrix(ex, ey, ez, tx, ty, tz);

      // Fallback upload if browser lacks requestVideoFrameCallback
      if (!hasRvfc && video.readyState >= 2 && video.videoWidth > 0) {
        device.queue.copyExternalImageToTexture(
          { source: video },
          { texture: nowTex },
          [Math.min(texW, video.videoWidth), Math.min(texH, video.videoHeight)],
        );
        videoHasFrame = true;
      }

      // Re-sort Gaussians when camera moves or turns
      framesSinceSort++;
      const dirDot = fxDir * lastSortFx + fyDir * lastSortFy + fzDir * lastSortFz;
      const posMove = Math.hypot(ex - lastSortCx, ey - lastSortCy, ez - lastSortCz);
      if (framesSinceSort >= 6 && (dirDot < 0.996 || posMove > 0.1)) {
        framesSinceSort = 0;
        lastSortFx = fxDir;
        lastSortFy = fyDir;
        lastSortFz = fzDir;
        lastSortCx = ex;
        lastSortCy = ey;
        lastSortCz = ez;
        const order = sorter.sort(scene.positions, ex, ey, ez, fxDir, fyDir, fzDir);
        device.queue.writeBuffer(indexBuffer, 0, order as Uint32Array<ArrayBuffer>);
      }

      const fy = (height * 0.5) / Math.tan(fovRad * 0.5);
      const fx = fy;

      paramsData[16] = width;
      paramsData[17] = height;
      paramsData[18] = fx;
      paramsData[19] = fy;
      paramsData[20] = lensX;
      paramsData[21] = lensY;
      paramsData[22] = videoHasFrame ? 1.0 : 0.0;
      paramsData[23] = painterlyAmount;
      device.queue.writeBuffer(paramsBuffer, 0, paramsData);

      rpass.setPipeline(pipeline);
      rpass.setBindGroup(0, group0);
      rpass.setBindGroup(1, group1);
      rpass.draw(6, scene.count);
    },
  };
}
