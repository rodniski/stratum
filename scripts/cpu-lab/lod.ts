import { LENS_X, LENS_Y, type OfflineScene } from "./sog-offline";

/**
 * Merge LOD: joins 1.18 million splats into a few thousand without opening holes.
 *
 * Picking only the largest would leave gaps, because almost all of them have the same size on screen (they are the photo's pixels, in two
 * layers). Here the scene starts as one group, and the group with the most error is cut in half until it fits the budget. The error
 * sums four things: size in the photo, depth, color and mass. So a smooth wall becomes a wide stroke, and a leaf
 * keeps small strokes. Each group becomes one splat with the mean and covariance of the set.
 */

/** How much each axis weighs in the cut: x and y of the photo, log of depth, r, g, b. */
const WEIGHTS = [150, 84, 14, 7, 7, 7] as const;
const DIMS = WEIGHTS.length;

interface Group {
  start: number;
  end: number;
  axis: number;
  mean: number;
  error: number;
}

export function buildLod(scene: OfflineScene, target: number): OfflineScene {
  const { count, pos, cov, color } = scene;
  const feat = new Float32Array(count * DIMS);
  const mass = new Float32Array(count);
  const area = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = pos[i * 3]!;
    const y = pos[i * 3 + 1]!;
    const z = Math.max(0.05, -pos[i * 3 + 2]!);
    feat[i * DIMS] = (x / (z * LENS_X)) * WEIGHTS[0];
    feat[i * DIMS + 1] = (y / (z * LENS_Y)) * WEIGHTS[1];
    feat[i * DIMS + 2] = Math.log(z) * WEIGHTS[2];
    for (let k = 0; k < 3; k++) feat[i * DIMS + 3 + k] = color[i * 4 + k]! * WEIGHTS[3 + k]!;
    area[i] = projectedArea(cov, i, x, y, z);
    mass[i] = color[i * 4 + 3]! * Math.max(area[i]!, 1e-9);
  }

  const order = Uint32Array.from({ length: count }, (_, i) => i);
  const scratch = new Uint32Array(count);
  // Saturated mass: one huge sky splat must not eat the whole budget.
  const typical = median(mass);
  const weight = mass.map((v) => Math.min(v / typical, 4));

  const measure = (start: number, end: number): Group => {
    const sum = new Float64Array(DIMS);
    const sq = new Float64Array(DIMS);
    let w = 0;
    for (let n = start; n < end; n++) {
      const i = order[n]!;
      const wi = weight[i]!;
      w += wi;
      for (let d = 0; d < DIMS; d++) {
        const v = feat[i * DIMS + d]!;
        sum[d]! += v * wi;
        sq[d]! += v * v * wi;
      }
    }
    let axis = 0;
    let worst = -1;
    let total = 0;
    for (let d = 0; d < DIMS; d++) {
      const variance = Math.max(0, sq[d]! / w - (sum[d]! / w) ** 2);
      total += variance;
      if (variance > worst) {
        worst = variance;
        axis = d;
      }
    }
    return { start, end, axis, mean: sum[axis]! / w, error: end - start > 1 ? total * Math.sqrt(w) : 0 };
  };

  // Priority queue by error (binary heap).
  const heap: Group[] = [measure(0, count)];
  const push = (g: Group) => {
    let i = heap.push(g) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up]!.error >= g.error) break;
      heap[i] = heap[up]!;
      i = up;
    }
    heap[i] = g;
  };
  const pop = (): Group => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length === 0) return top;
    let i = 0;
    for (;;) {
      let next = i * 2 + 1;
      if (next >= heap.length) break;
      if (next + 1 < heap.length && heap[next + 1]!.error > heap[next]!.error) next++;
      if (heap[next]!.error <= last.error) break;
      heap[i] = heap[next]!;
      i = next;
    }
    heap[i] = last;
    return top;
  };

  while (heap.length < target) {
    const g = pop();
    if (g.error <= 0) {
      push(g);
      break;
    }
    let left = g.start;
    let right = g.end;
    for (let n = g.start; n < g.end; n++) {
      const i = order[n]!;
      if (feat[i * DIMS + g.axis]! < g.mean) scratch[left++] = i;
      else scratch[--right] = i;
    }
    // Equal values on the axis: cut in the middle to guarantee the group shrinks.
    if (left === g.start || left === g.end) left = (g.start + g.end) >> 1;
    order.set(scratch.subarray(g.start, g.end), g.start);
    push(measure(g.start, left));
    push(measure(left, g.end));
  }

  const out: OfflineScene = {
    count: heap.length,
    pos: new Float32Array(heap.length * 3),
    cov: new Float32Array(heap.length * 6),
    color: new Float32Array(heap.length * 4),
  };
  heap.forEach((g, n) => {
    let w = 0;
    let cover = 0;
    const p = [0, 0, 0];
    const c = [0, 0, 0];
    for (let k = g.start; k < g.end; k++) {
      const i = order[k]!;
      const m = mass[i]!;
      w += m;
      cover += m;
      for (let d = 0; d < 3; d++) {
        p[d]! += pos[i * 3 + d]! * m;
        c[d]! += color[i * 4 + d]! * m;
      }
    }
    for (let d = 0; d < 3; d++) {
      p[d]! /= w;
      c[d]! /= w;
    }
    const s = new Float64Array(6);
    for (let k = g.start; k < g.end; k++) {
      const i = order[k]!;
      const m = mass[i]! / w;
      const dx = pos[i * 3]! - p[0]!;
      const dy = pos[i * 3 + 1]! - p[1]!;
      const dz = pos[i * 3 + 2]! - p[2]!;
      s[0]! += m * (cov[i * 6]! + dx * dx);
      s[1]! += m * (cov[i * 6 + 1]! + dx * dy);
      s[2]! += m * (cov[i * 6 + 2]! + dx * dz);
      s[3]! += m * (cov[i * 6 + 3]! + dy * dy);
      s[4]! += m * (cov[i * 6 + 4]! + dy * dz);
      s[5]! += m * (cov[i * 6 + 5]! + dz * dz);
    }
    out.pos.set(p, n * 3);
    out.cov.set(s, n * 6);
    // Opacity that keeps the group's coverage over the area the new splat covers.
    const merged = projectedArea(out.cov, n, p[0]!, p[1]!, Math.max(0.05, -p[2]!));
    out.color.set([c[0]!, c[1]!, c[2]!, Math.min(1, Math.max(0.02, cover / Math.max(merged, 1e-9)))], n * 4);
  });
  return out;
}

/** Area (without 2π) of the ellipse projected onto the photo. */
function projectedArea(cov: Float32Array, i: number, x: number, y: number, z: number): number {
  const c = cov.subarray(i * 6, i * 6 + 6);
  const u = x / z;
  const v = y / z;
  // Derivative of (x/z, y/z), with z growing into the scene (the kernel's axis points the other way).
  const a = c[0]! + 2 * u * c[2]! + u * u * c[5]!;
  const b = c[1]! + v * c[2]! + u * c[4]! + u * v * c[5]!;
  const d = c[3]! + 2 * v * c[4]! + v * v * c[5]!;
  return Math.sqrt(Math.max(1e-16, a * d - b * b)) / (z * z);
}

function median(values: Float32Array): number {
  const sorted = values.slice().sort();
  return sorted[sorted.length >> 1]!;
}

/* ── .bin format ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * 32-byte header and one block per field, all compressed with deflate:
 *   u32 "LOD1", u32 count, f32×6 (min and max of the log of each axis)
 *   u16×3 position, u8×3 log of the deviation on each axis, i16×3 correlations, u8×4 color and opacity: 19 bytes per splat.
 */
export const LOD_MAGIC = 0x31444f4c;
const logAxis = (v: number) => Math.sign(v) * Math.log1p(Math.abs(v));

export function encodeLod(scene: OfflineScene): Uint8Array {
  const n = scene.count;
  const out = new Uint8Array(32 + n * 19);
  const head = new DataView(out.buffer);
  head.setUint32(0, LOD_MAGIC, true);
  head.setUint32(4, n, true);
  // Morton order on the photo: neighbors stay together, which deflate likes.
  const key = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const z = Math.max(0.05, -scene.pos[i * 3 + 2]!);
    const u = Math.min(1023, Math.max(0, (scene.pos[i * 3]! / (z * LENS_X) + 0.5) * 1023)) | 0;
    const v = Math.min(1023, Math.max(0, (0.5 - scene.pos[i * 3 + 1]! / (z * LENS_Y)) * 1023)) | 0;
    let m = 0;
    for (let b = 9; b >= 0; b--) m = m * 4 + (((v >> b) & 1) * 2 + ((u >> b) & 1));
    key[i] = m;
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => key[a]! - key[b]!);

  let at = 32;
  for (let k = 0; k < 3; k++) {
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < n; i++) {
      const v = logAxis(scene.pos[i * 3 + k]!);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    head.setFloat32(8 + k * 8, lo, true);
    head.setFloat32(12 + k * 8, hi, true);
    for (const [j, i] of order.entries()) {
      const q = Math.round(((logAxis(scene.pos[i * 3 + k]!) - lo) / (hi - lo)) * 65535);
      out[at + j] = q >> 8;
      out[at + n + j] = q & 255;
    }
    at += n * 2;
  }
  const DIAG = [0, 3, 5] as const;
  const CROSS = [
    [1, 0, 3],
    [2, 0, 5],
    [4, 3, 5],
  ] as const;
  for (const d of DIAG) {
    for (const [j, i] of order.entries()) out[at + j] = encodeSigma(Math.sqrt(scene.cov[i * 6 + d]!));
    at += n;
  }
  for (const [c, a, b] of CROSS) {
    for (const [j, i] of order.entries()) {
      const r = scene.cov[i * 6 + c]! / Math.sqrt(scene.cov[i * 6 + a]! * scene.cov[i * 6 + b]!);
      const q = Math.round(Math.max(-1, Math.min(1, r)) * 32767) & 0xffff;
      out[at + j] = q >> 8;
      out[at + n + j] = q & 255;
    }
    at += n * 2;
  }
  for (let k = 0; k < 4; k++) {
    for (const [j, i] of order.entries()) out[at + j] = Math.round(Math.min(1, scene.color[i * 4 + k]!) * 255);
    at += n;
  }
  return Bun.deflateSync(out, { level: 9 });
}

/** Deviation from 2^-13 to 2^6 meters in 256 steps of 5%. The reader is packages/cpu-lab/src/lod-reader.ts. */
const encodeSigma = (s: number) => Math.round(Math.max(0, Math.min(255, ((Math.log2(s) + 13) / 19) * 255)));
