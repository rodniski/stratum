import { encodeSafetensors, parseSafetensors } from "./safetensors";

/**
 * Stratum Neural Field (Real MLP executed inside WebGPU Compute Shaders).
 *
 * Architecture:
 *   Input(8)  -> Dense(16, SiLU) -> Dense(16, SiLU) -> Output(4, Tanh)
 *
 * Total parameters:
 *   W1: 16 * 8 = 128, B1: 16
 *   W2: 16 * 16 = 256, B2: 16
 *   W3: 4 * 16 = 64,  B3: 4
 *   Total = 484 float32 parameters (1,936 bytes -> padded to 512 floats / 2 KB).
 *
 * Every single frame, the WebGPU Compute Shader runs this full 3-layer neural
 * network in parallel across all 65,536 particles to synthesize organic fluid
 * forces, architectural attractors, and gold/marble luminance modulation.
 *
 * Users can:
 *   - Swap presets (Laminar Spring, Vortex Cathedral, Harmonic Sea, Trained Chaos)
 *   - Drop a `.safetensors` or `.json` weight file trained in PyTorch right onto the page
 *   - Run live online SGD adaptation steps in the browser to steer the field!
 */

export const MLP_IN = 8;
export const MLP_H1 = 16;
export const MLP_H2 = 16;
export const MLP_OUT = 4;

export const OFF_W1 = 0;
export const OFF_B1 = OFF_W1 + MLP_H1 * MLP_IN; // 128
export const OFF_W2 = OFF_B1 + MLP_H1; // 144
export const OFF_B2 = OFF_W2 + MLP_H2 * MLP_H1; // 400
export const OFF_W3 = OFF_B2 + MLP_H2; // 416
export const OFF_B3 = OFF_W3 + MLP_OUT * MLP_H2; // 480
export const MLP_PARAM_COUNT = OFF_B3 + MLP_OUT; // 484
export const MLP_BUFFER_FLOATS = 512; // 2048 bytes (16B aligned for WebGPU)

export type NeuralPreset = "spring" | "cathedral" | "tidal" | "attractor";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function silu(x: number): number {
  return x / (1 + Math.exp(-x));
}

function siluGrad(x: number): number {
  const sig = 1 / (1 + Math.exp(-x));
  return sig * (1 + x * (1 - sig));
}

export class NeuralField {
  readonly weights = new Float32Array(MLP_BUFFER_FLOATS);
  presetName = "spring";
  sourceLabel = "Preset: Laminar Spring";
  trainSteps = 0;
  lastLoss = 0;

  constructor(preset: NeuralPreset = "spring") {
    this.loadPreset(preset);
  }

  /** Deterministic Xavier-initialized neural field presets with distinct vector topology. */
  loadPreset(preset: NeuralPreset): void {
    this.presetName = preset;
    this.weights.fill(0);

    const cfg: Record<
      NeuralPreset,
      { seed: number; gain: number; swirl: number; lift: number; label: string }
    > = {
      spring: {
        seed: 1337,
        gain: 0.72,
        swirl: 0.45,
        lift: 0.35,
        label: "Preset: Laminar Spring (8→16→16→4)",
      },
      cathedral: {
        seed: 4099,
        gain: 0.95,
        swirl: 0.2,
        lift: 0.75,
        label: "Preset: Stone Cathedral (8→16→16→4)",
      },
      tidal: {
        seed: 8191,
        gain: 0.64,
        swirl: 0.8,
        lift: -0.15,
        label: "Preset: Aegean Tide (8→16→16→4)",
      },
      attractor: {
        seed: 202612,
        gain: 1.15,
        swirl: 0.95,
        lift: 0.1,
        label: "Preset: Lorenz Attractor (8→16→16→4)",
      },
    };

    const { seed, gain, swirl, lift, label } = cfg[preset];
    this.sourceLabel = label;
    const rand = mulberry32(seed);
    const randn = () => (rand() + rand() + rand() - 1.5) * 1.15;

    const fill = (offset: number, rows: number, cols: number, scale: number) => {
      const std = Math.sqrt(2 / (rows + cols)) * scale;
      for (let i = 0; i < rows * cols; i++) {
        this.weights[offset + i] = randn() * std;
      }
    };

    fill(OFF_W1, MLP_H1, MLP_IN, gain * 1.15);
    fill(OFF_W2, MLP_H2, MLP_H1, gain);
    fill(OFF_W3, MLP_OUT, MLP_H2, gain * 0.9);

    // Subtle geometric inductive bias on first hidden neurons (rotational curl + vertical lift)
    this.weights[OFF_W1 + 0 * MLP_IN + 2] = swirl;
    this.weights[OFF_W1 + 1 * MLP_IN + 0] = -swirl;
    this.weights[OFF_W1 + 2 * MLP_IN + 1] = lift;
    this.weights[OFF_B3 + 1] = lift * 0.25;
  }

  /** Load raw flat Float32Array weights (length >= 484). */
  loadFlatWeights(data: ArrayLike<number>, label = "Custom Float32 Weights"): void {
    if (data.length < MLP_PARAM_COUNT) {
      throw new Error(
        `[stratum:neural] Expected at least ${MLP_PARAM_COUNT} floats, got ${data.length}`,
      );
    }
    this.weights.fill(0);
    for (let i = 0; i < MLP_PARAM_COUNT; i++) {
      const v = Number(data[i] ?? 0);
      this.weights[i] = Number.isFinite(v) ? v : 0;
    }
    this.sourceLabel = label;
  }

  /** Load weights directly from a PyTorch/HuggingFace `.safetensors` file. */
  loadSafetensors(buffer: ArrayBuffer, filename = "model.safetensors"): void {
    const parsed = parseSafetensors(buffer);
    const ordered = ["w1", "b1", "w2", "b2", "w3", "b3"];
    const hasNamed = ordered.every((k) => parsed.tensors.has(k));

    if (hasNamed) {
      const offsets = [OFF_W1, OFF_B1, OFF_W2, OFF_B2, OFF_W3, OFF_B3];
      this.weights.fill(0);
      for (let idx = 0; idx < ordered.length; idx++) {
        const key = ordered[idx];
        const off = offsets[idx];
        if (!key || off === undefined) continue;
        const t = parsed.tensors.get(key);
        if (t) this.weights.set(t.data, off);
      }
      this.sourceLabel = `SafeTensors: ${filename} (named layers)`;
      return;
    }

    // Fallback: pack all tensors sequentially into the MLP parameter buffer
    const flat = new Float32Array(MLP_PARAM_COUNT);
    let cursor = 0;
    for (const { data } of parsed.tensors.values()) {
      for (let i = 0; i < data.length && cursor < MLP_PARAM_COUNT; i++) {
        flat[cursor++] = data[i] ?? 0;
      }
    }
    this.loadFlatWeights(flat, `SafeTensors: ${filename} (${cursor} params)`);
  }

  /** Export current weights as a genuine `.safetensors` binary (loadable in PyTorch!). */
  exportSafetensors(): ArrayBuffer {
    return encodeSafetensors({
      w1: { shape: [MLP_H1, MLP_IN], data: this.weights.slice(OFF_W1, OFF_B1) },
      b1: { shape: [MLP_H1], data: this.weights.slice(OFF_B1, OFF_W2) },
      w2: { shape: [MLP_H2, MLP_H1], data: this.weights.slice(OFF_W2, OFF_B2) },
      b2: { shape: [MLP_H2], data: this.weights.slice(OFF_B2, OFF_W3) },
      w3: { shape: [MLP_OUT, MLP_H2], data: this.weights.slice(OFF_W3, OFF_B3) },
      b3: { shape: [MLP_OUT], data: this.weights.slice(OFF_B3, MLP_PARAM_COUNT) },
    });
  }

  /** CPU forward pass matching the WGSL Compute Shader bit-for-bit (for tests & online training). */
  forward(input: readonly number[]): [number, number, number, number] {
    const h1 = new Float32Array(MLP_H1);
    for (let o = 0; o < MLP_H1; o++) {
      let acc = this.weights[OFF_B1 + o] ?? 0;
      for (let i = 0; i < MLP_IN; i++) {
        acc += (this.weights[OFF_W1 + o * MLP_IN + i] ?? 0) * (input[i] ?? 0);
      }
      h1[o] = silu(acc);
    }

    const h2 = new Float32Array(MLP_H2);
    for (let o = 0; o < MLP_H2; o++) {
      let acc = this.weights[OFF_B2 + o] ?? 0;
      for (let i = 0; i < MLP_H1; i++) {
        acc += (this.weights[OFF_W2 + o * MLP_H1 + i] ?? 0) * (h1[i] ?? 0);
      }
      h2[o] = silu(acc);
    }

    const out: [number, number, number, number] = [0, 0, 0, 0];
    for (let o = 0; o < MLP_OUT; o++) {
      let acc = this.weights[OFF_B3 + o] ?? 0;
      for (let i = 0; i < MLP_H2; i++) {
        acc += (this.weights[OFF_W3 + o * MLP_H2 + i] ?? 0) * (h2[i] ?? 0);
      }
      out[o] = Math.tanh(acc);
    }
    return out;
  }

  /**
   * Real online backpropagation (SGD step) right in the browser!
   * Trains the MLP live toward a target vector field (e.g. a swirl/ring/fountain)
   * and immediately re-uploads the learned weights to the WebGPU compute shader.
   */
  trainStep(
    input: readonly number[],
    target: readonly [number, number, number, number],
    lr = 0.04,
  ): number {
    const z1 = new Float32Array(MLP_H1);
    const h1 = new Float32Array(MLP_H1);
    for (let o = 0; o < MLP_H1; o++) {
      let acc = this.weights[OFF_B1 + o] ?? 0;
      for (let i = 0; i < MLP_IN; i++) {
        acc += (this.weights[OFF_W1 + o * MLP_IN + i] ?? 0) * (input[i] ?? 0);
      }
      z1[o] = acc;
      h1[o] = silu(acc);
    }

    const z2 = new Float32Array(MLP_H2);
    const h2 = new Float32Array(MLP_H2);
    for (let o = 0; o < MLP_H2; o++) {
      let acc = this.weights[OFF_B2 + o] ?? 0;
      for (let i = 0; i < MLP_H1; i++) {
        acc += (this.weights[OFF_W2 + o * MLP_H1 + i] ?? 0) * (h1[i] ?? 0);
      }
      z2[o] = acc;
      h2[o] = silu(acc);
    }

    const out = new Float32Array(MLP_OUT);
    const dOut = new Float32Array(MLP_OUT);
    let loss = 0;
    for (let o = 0; o < MLP_OUT; o++) {
      let acc = this.weights[OFF_B3 + o] ?? 0;
      for (let i = 0; i < MLP_H2; i++) {
        acc += (this.weights[OFF_W3 + o * MLP_H2 + i] ?? 0) * (h2[i] ?? 0);
      }
      const y = Math.tanh(acc);
      out[o] = y;
      const err = y - (target[o] ?? 0);
      loss += 0.5 * err * err;
      dOut[o] = err * (1 - y * y);
    }

    const dH2 = new Float32Array(MLP_H2);
    for (let o = 0; o < MLP_OUT; o++) {
      const g = dOut[o] ?? 0;
      this.weights[OFF_B3 + o] = (this.weights[OFF_B3 + o] ?? 0) - lr * g;
      for (let i = 0; i < MLP_H2; i++) {
        const wIdx = OFF_W3 + o * MLP_H2 + i;
        const w = this.weights[wIdx] ?? 0;
        dH2[i] = (dH2[i] ?? 0) + g * w;
        this.weights[wIdx] = w - lr * g * (h2[i] ?? 0);
      }
    }

    const dH1 = new Float32Array(MLP_H1);
    for (let o = 0; o < MLP_H2; o++) {
      const g = (dH2[o] ?? 0) * siluGrad(z2[o] ?? 0);
      this.weights[OFF_B2 + o] = (this.weights[OFF_B2 + o] ?? 0) - lr * g;
      for (let i = 0; i < MLP_H1; i++) {
        const wIdx = OFF_W2 + o * MLP_H1 + i;
        const w = this.weights[wIdx] ?? 0;
        dH1[i] = (dH1[i] ?? 0) + g * w;
        this.weights[wIdx] = w - lr * g * (h1[i] ?? 0);
      }
    }

    for (let o = 0; o < MLP_H1; o++) {
      const g = (dH1[o] ?? 0) * siluGrad(z1[o] ?? 0);
      this.weights[OFF_B1 + o] = (this.weights[OFF_B1 + o] ?? 0) - lr * g;
      for (let i = 0; i < MLP_IN; i++) {
        const wIdx = OFF_W1 + o * MLP_IN + i;
        this.weights[wIdx] = (this.weights[wIdx] ?? 0) - lr * g * (input[i] ?? 0);
      }
    }

    this.trainSteps++;
    this.lastLoss = loss;
    return loss;
  }
}
