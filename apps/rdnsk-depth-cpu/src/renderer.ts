import type { LabStats, LabStrategy } from "@stratum/cpu-lab";
import { effect, signal } from "@stratum/core";
import { createDepthWarp, DEPTH_SIZES } from "@stratum/core/cpu/depth-warp";

/** The fallback Stratum ships (packages/stratum/src/cpu/depth-warp.ts), with its knobs in the drawer. */
export const strategy: LabStrategy = {
  name: "Zig Wasm Depth-Warp 2.5D",
  summary: "The painted photo, moved in depth by Zig SIMD, with a second layer behind every edge. No WebGPU, no WebGL.",

  async create({ scope, canvas, kernel, painterly, reducedMotion }) {
    const hall = await createDepthWarp({ scope, canvas, kernel, reducedMotion });
    const size = signal(hall.level);
    const adaptive = signal(1);
    effect(scope, () => {
      // The governor moves the slider too, and that must not come back as an order.
      if (size() !== hall.level) hall.setLevel(size());
    });
    effect(scope, () => hall.setAdaptive(adaptive() > 0));
    effect(scope, () => hall.setPainterly(painterly()));

    const stats: LabStats = {
      width: 0,
      height: 0,
      active: "",
      frameMs: 0,
      frameMsOf: "page thread",
      bootMs: 0,
      drawn: 0,
      note: "",
    };
    return {
      stats,
      controls: [
        { label: "Resolution", min: 0, max: DEPTH_SIZES.length - 1, step: 1, value: size, format: (v) => `${DEPTH_SIZES[v]} wide` },
        { label: "Adaptive resolution", min: 0, max: 1, step: 1, value: adaptive, format: (v) => (v ? "on" : "off") },
      ],
      resize: hall.resize,
      frame() {
        hall.frame();
        const { width, height, frameMs, drawn, uncovered } = hall.stats;
        Object.assign(stats, { width, height, frameMs, drawn });
        stats.active = `${Math.round((width * height) / 1000)}k px · ${(uncovered * 100).toFixed(1)}% behind`;
        if (size.peek() !== hall.level) size.set(hall.level);
      },
    };
  },
};
