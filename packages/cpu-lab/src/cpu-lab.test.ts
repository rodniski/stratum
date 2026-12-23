import { describe, expect, test } from "bun:test";
import { encodeDepth, type Layer } from "../../../scripts/cpu-lab/layers";
import { buildLod, encodeLod } from "../../../scripts/cpu-lab/lod";
import type { OfflineScene } from "../../../scripts/cpu-lab/sog-offline";
import { createGovernor } from "@stratum/core/cpu/governor";
import { readDepth, readLod } from "@stratum/core/cpu/readers";
import { fitWithin } from "@stratum/core/cpu/fit";

const inflate = (bytes: Uint8Array) => {
  const raw = Bun.inflateSync(bytes as Uint8Array<ArrayBuffer>);
  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
};

/** A wall of splats equal to 5 m, half red and half blue. */
function wall(side: number): OfflineScene {
  const count = side * side;
  const scene: OfflineScene = {
    count,
    pos: new Float32Array(count * 3),
    cov: new Float32Array(count * 6),
    color: new Float32Array(count * 4),
  };
  const s = 0.03;
  for (let i = 0; i < count; i++) {
    const x = (i % side) / side - 0.5;
    scene.pos.set([x * 4, (Math.floor(i / side) / side - 0.5) * 2, -5], i * 3);
    scene.cov.set([s * s, 0, 0, s * s, 0, 1e-6], i * 6);
    scene.color.set(x < 0 ? [1, 0, 0, 1] : [0, 0, 1, 1], i * 4);
  }
  return scene;
}

describe("LOD", () => {
  test("merging keeps coverage, and never mixes colors across an edge", () => {
    const lod = buildLod(wall(64), 200);
    expect(lod.count).toBe(200);
    for (let i = 0; i < lod.count; i++) {
      const [r = 0, , b = 0, a = 0] = lod.color.subarray(i * 4, i * 4 + 4);
      expect(Math.max(r, b)).toBeCloseTo(1, 4);
      expect(Math.min(r, b)).toBeCloseTo(0, 4);
      expect(a).toBeGreaterThan(0.7);
    }
  });

  test("the .bin round-trips within its quantization", () => {
    const source = buildLod(wall(32), 50);
    const { count, fields } = readLod(inflate(encodeLod(source)));
    expect(count).toBe(50);
    const mean = (k: number) => fields.subarray(k * count, (k + 1) * count).reduce((a, v) => a + v, 0) / count;
    const expected = (k: number) => source.pos.reduce((a, v, i) => a + (i % 3 === k ? v : 0), 0) / count;
    for (const k of [0, 1, 2]) expect(mean(k)).toBeCloseTo(expected(k), 3);
    const spread = source.cov.reduce((a, v, i) => a + (i % 6 === 0 ? v : 0), 0) / count;
    expect(Math.abs(mean(3) / spread - 1)).toBeLessThan(0.06);
  });
});

test("the depth map round-trips to 0.2% of the distance", () => {
  const width = 8;
  const height = 4;
  const layer = (scale: number): Layer => ({
    width,
    height,
    rgb: new Uint8Array(width * height * 3),
    depth: Float32Array.from({ length: width * height }, (_, i) => (1 + i * 0.7) * scale),
  });
  const [front, back] = [layer(1), layer(3)];
  const read = readDepth(inflate(encodeDepth(front, back)));
  expect([read.width, read.height]).toEqual([width, height]);
  for (let i = 0; i < width * height; i++) {
    expect(Math.abs((read.layers[0][i] ?? 0) / (front.depth[i] ?? 1) - 1)).toBeLessThan(0.002);
    expect(Math.abs((read.layers[1][i] ?? 0) / (back.depth[i] ?? 1) - 1)).toBeLessThan(0.002);
  }
});

describe("governor", () => {
  const feed = (g: ReturnType<typeof createGovernor>, ms: number, frames = 15) => {
    let last: number | null = null;
    for (let i = 0; i < frames; i++) last = g.push(ms) ?? last;
    return last;
  };

  test("the warm-up does not count, unless it is hopeless", () => {
    const make = () => createGovernor({ levels: 5, start: 3, slowMs: 15, fastMs: 8, now: () => 0 });
    expect(feed(make(), 30, 40)).toBeNull();
    expect(feed(make(), 500, 4)).toBe(1);
  });

  test("one hiccup changes nothing, fifteen slow frames do", () => {
    const g = createGovernor({ levels: 5, start: 3, slowMs: 15, fastMs: 8, now: () => 0 });
    feed(g, 12, 54);
    expect(g.push(50)).toBeNull();
    expect(feed(g, 20)).toBe(2);
  });

  test("does not climb back to a level that just failed", () => {
    let clock = 0;
    const g = createGovernor({ levels: 5, start: 3, slowMs: 15, fastMs: 8, now: () => clock });
    feed(g, 12, 40);
    expect(feed(g, 20)).toBe(2);
    expect(feed(g, 2)).toBeNull();
    clock = 21_000;
    expect(feed(g, 2)).toBe(3);
  });
});

test("internal size keeps the window's shape, in multiples of four", () => {
  expect(fitWithin(960, 1920, 1080)).toEqual([960, 540]);
  const [w, h] = fitWithin(960, 390, 844);
  expect(w % 4).toBe(0);
  expect(Math.abs(w / h - 390 / 844)).toBeLessThan(0.01);
});
