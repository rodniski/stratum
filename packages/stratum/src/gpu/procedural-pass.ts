import proceduralHallWgsl from "./shaders/procedural-hall.wgsl";

export interface ProceduralPass {
  draw(rpass: GPURenderPassEncoder): void;
}

/**
 * Stratum Path 2 ("Caminho 2") — Zero-asset Procedural 3D Architectural Hall Pass.
 *
 * Renders the sunlit Mediterranean stone hall interior, stepped reflecting pool
 * with animated cascading water sheets, double-height colonnade, mezzanine
 * balconies, atelier drafting table, recessed library, ocean-view opening,
 * sculptural olive trees, and volumetric skylight god-rays in a single
 * full-screen WebGPU raymarching pass.
 */
export function createProceduralPass(
  device: GPUDevice,
  format: GPUTextureFormat,
  uniformBuffer: GPUBuffer,
): ProceduralPass {
  const shaderModule = device.createShaderModule({
    label: "stratum-procedural-hall-wgsl",
    code: proceduralHallWgsl,
  });

  if (typeof shaderModule.getCompilationInfo === "function") {
    void shaderModule.getCompilationInfo().then((info) => {
      for (const msg of info.messages) {
        if (msg.type === "error") {
          console.error(
            `[stratum:procedural-hall] WGSL error (line ${msg.lineNum}:${msg.linePos}): ${msg.message}`,
          );
        }
      }
    });
  }

  const pipeline = device.createRenderPipeline({
    label: "stratum-procedural-hall-pipeline",
    layout: "auto",
    vertex: {
      module: shaderModule,
      entryPoint: "vs_hall",
    },
    fragment: {
      module: shaderModule,
      entryPoint: "fs_hall",
      targets: [{ format }],
    },
    primitive: {
      topology: "triangle-list",
    },
  });

  const bindGroup = device.createBindGroup({
    label: "stratum-procedural-hall-bind-group",
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
  });

  return {
    draw(rpass: GPURenderPassEncoder) {
      rpass.setPipeline(pipeline);
      rpass.setBindGroup(0, bindGroup);
      rpass.draw(3);
    },
  };
}
