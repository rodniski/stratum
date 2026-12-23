import { LENS_X, LENS_Y, type OfflineScene } from "./sog-offline";

/**
 * The Depth-Warp layers, drawn offline by the PHOTO camera (at the origin, with the SHARP lens), not by pose 0
 * of the kernel, which sits 5 cm behind with a 1.04 zoom: the depth must land on the right pixel of spring.jpg.
 *
 *   front: the depth of the first surface, and the same scene with the splat.wgsl paint;
 *   back: color and depth of what is BEHIND the front. SHARP already made up this content in the second layer of splats,
 *          so the stone behind the olive tree is the scene's own. Only what it did not cover at all is filled from neighbors.
 */

export interface Layer {
  width: number;
  height: number;
  rgb: Uint8Array;
  /** Distance in front of the camera, in meters. */
  depth: Float32Array;
}

interface Projected {
  x: number;
  y: number;
  z: number;
  /** Major axis (unit length), radii, opacity and how much paint there is. */
  ax: number;
  ay: number;
  r1: number;
  r2: number;
  alpha: number;
  art: number;
  seed: number;
}

const CUT = 2.8;

/**
 * Whether `far` belongs to another surface than `near`: 12% farther, and close enough for the two to slide apart. Past some
 * 30 m nothing moves on screen, so the sea and the sky are one surface however noisy their depth is.
 */
export const isBehind = (far: number, near: number) => far > near * 1.12 && 1 / near - 1 / far > 0.004;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const fract = (v: number) => v - Math.floor(v);

/** Projects a splat with the vs_splat math. `art` 0 is the photo; 0.95 is the site paint. */
function project(s: OfflineScene, i: number, w: number, h: number, art: number): Projected | null {
  const px = s.pos[i * 3]!;
  const py = s.pos[i * 3 + 1]!;
  const z = -s.pos[i * 3 + 2]!;
  if (z < 0.08) return null;
  const f = w / LENS_X;
  const u = px / z;
  const v = py / z;
  const x = w / 2 + f * u;
  const y = h / 2 - f * v;
  if (x < -w * 0.2 || x > w * 1.2 || y < -h * 0.2 || y > h * 1.2) return null;
  const k = (f / z) ** 2;
  const c = s.cov.subarray(i * 6, i * 6 + 6);
  const a = k * (c[0]! + 2 * u * c[2]! + u * u * c[5]!) + 0.3;
  const b = k * (c[1]! + v * c[2]! + u * c[4]! + u * v * c[5]!);
  const d = k * (c[3]! + 2 * v * c[4]! + v * v * c[5]!) + 0.3;
  const mid = (a + d) / 2;
  const disc = Math.sqrt(Math.max(0.01, ((a - d) ** 2) / 4 + b * b));
  const l1 = Math.max(0.1, mid + disc);
  const l2 = Math.max(0.1, mid - disc);
  let ax = b;
  let ay = l1 - a;
  const len = Math.hypot(ax, ay);
  if (len > 1e-3) {
    ax /= len;
    ay /= len;
  } else {
    ax = 1;
    ay = 0;
  }
  // The shader's px measures apply to a 1440 px width.
  const unit = w / 1440;
  const base1 = Math.sqrt(l1) * CUT;
  const base2 = Math.sqrt(l2) * CUT;
  const p = art * (1 - smooth(7 * unit, 20 * unit, base1));
  const curve = p * p * 0.3 + p * 0.7;
  let q = [px * 13.7, py * 13.7, -z * 13.7].map((n) => fract(n * 0.1031)) as [number, number, number];
  const mix = q[0] * (q[2] + 31.32) + q[1] * (q[1] + 31.32) + q[2] * (q[0] + 31.32);
  q = [q[0] + mix, q[1] + mix, q[2] + mix];
  const seed = fract((q[0] + q[1]) * q[2]);
  const dab = curve * (3.2 + 3 * seed) * unit;
  const r1 = Math.min(Math.max(base1 * (1 + curve * (1.85 + seed * 0.95)), dab * 1.35), Math.max(base1, 28 * unit));
  const r2 = Math.min(Math.max(base2 * (1 + curve * (0.65 + seed * 0.35)), dab * 0.65), Math.max(base2, 18 * unit));
  const jitter = curve * 2.2 * unit;
  return {
    x: x + (seed - 0.5) * jitter,
    y: y - (fract(seed * 17.3) - 0.5) * jitter,
    z,
    ax,
    ay: -ay,
    r1,
    r2,
    alpha: s.color[i * 4 + 3]!,
    art: p,
    seed,
  };
}

/** The shader's pigment harmony, in 0..1. */
function pigment(r: number, g: number, b: number, art: number, seed: number): [number, number, number] {
  if (art <= 0.02) return [r, g, b];
  const luma = r * 0.299 + g * 0.587 + b * 0.114;
  const warm = smooth(0.22, 0.78, luma);
  const glaze = [0.94 + 0.12 * warm, 0.96 + 0.05 * warm, 0.99 - 0.07 * warm];
  const tone = 1 + (seed - 0.5) * 0.12 * Math.min(art, 1);
  const keep = Math.min(art * 0.8, 0.88);
  return [r, g, b].map((c, k) => {
    const grouped = c + (Math.floor(c * 16 + 0.5) / 16 - c) * Math.min(art * 0.38, 0.48);
    const sat = luma + (grouped - luma) * (1 + art * 0.24);
    return Math.min(1, Math.max(0, c + (sat * glaze[k]! * tone - c) * keep));
  }) as [number, number, number];
}

/** Draws front to back, with each pixel's transmittance. `behind` hides what does not pass the first surface. */
export function renderLayer(
  scene: OfflineScene,
  width: number,
  height: number,
  art: number,
  behind?: Float32Array,
): Layer & { cover: Float32Array } {
  const n = width * height;
  const order = Uint32Array.from({ length: scene.count }, (_, i) => i).sort(
    (a, b) => scene.pos[b * 3 + 2]! - scene.pos[a * 3 + 2]!,
  );
  const open = new Float32Array(n).fill(1);
  const sum = new Float32Array(n * 3);
  const depth = new Float32Array(n);
  for (const i of order) {
    const s = project(scene, i, width, height, art);
    if (!s) continue;
    const ex = Math.hypot(s.ax * s.r1, s.ay * s.r2);
    const ey = Math.hypot(s.ay * s.r1, s.ax * s.r2);
    const x0 = Math.max(0, Math.ceil(s.x - ex - 0.5));
    const x1 = Math.min(width - 1, Math.floor(s.x + ex - 0.5));
    const y0 = Math.max(0, Math.ceil(s.y - ey - 0.5));
    const y1 = Math.min(height - 1, Math.floor(s.y + ey - 0.5));
    if (x0 > x1 || y0 > y1) continue;
    const c = scene.color.subarray(i * 4, i * 4 + 3);
    const rgb = pigment(c[0]!, c[1]!, c[2]!, s.art, s.seed);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const at = y * width + x;
        const left = open[at]!;
        if (left < 0.004) continue;
        if (behind && s.z < behind[at]! * 1.12) continue;
        const dx = x + 0.5 - s.x;
        const dy = y + 0.5 - s.y;
        const u = ((dx * s.ax + dy * s.ay) / s.r1) * CUT;
        const v = ((-dx * s.ay + dy * s.ax) / s.r2) * CUT;
        const d2 = u * u + v * v;
        if (d2 > CUT * CUT) continue;
        const bristle = Math.sin(v * 5.2 + s.seed * 6.283) * 0.28;
        const dab = smooth(5.8, 2.2, d2 + bristle * 2.5) * (0.82 + 0.18 * Math.cos(u * 2.6));
        const gauss = Math.exp(-0.5 * d2);
        const alpha = s.alpha * (gauss + (dab - gauss) * Math.min(0.9, s.art * 0.85));
        const add = left * alpha;
        const rim = s.art > 0.06 ? smooth(2.2, 4.6, d2) * 0.045 * Math.min(s.art, 1) : 0;
        for (let k = 0; k < 3; k++) sum[at * 3 + k]! += Math.min(1, rgb[k]! + rim) * add;
        open[at] = left - add;
        // First surface: where half the light has already stopped.
        if (depth[at] === 0 && left > 0.5 && left - add <= 0.5) depth[at] = s.z;
      }
    }
  }
  const cover = open.map((v) => 1 - v);
  const rgb = new Uint8Array(n * 3);
  for (let p = 0; p < n; p++) {
    for (let k = 0; k < 3; k++) rgb[p * 3 + k] = Math.round((sum[p * 3 + k]! / Math.max(cover[p]!, 1e-3)) * 255);
  }
  return { width, height, rgb, depth, cover };
}

/**
 * Grows the front objects by `radius` pixels. The stroke and the antialiasing spill a bit past the outline; without this, that
 * band would keep the back depth and would pull away from the object when the camera moves.
 */
export function growNear(depth: Float32Array, width: number, height: number, radius: number): void {
  const reach = (from: Float32Array, step: number, along: (i: number) => number, size: number) => {
    const out = from.slice();
    for (let i = 0; i < from.length; i++) {
      const at = along(i);
      let near = from[i]!;
      for (let d = 1; d <= radius; d++) {
        if (at - d >= 0) near = Math.min(near, from[i - d * step]!);
        if (at + d < size) near = Math.min(near, from[i + d * step]!);
      }
      if (isBehind(from[i]!, near)) out[i] = near;
    }
    return out;
  };
  const rows = reach(depth, 1, (i) => i % width, width);
  depth.set(reach(rows, width, (i) => Math.floor(i / width), height));
}

/** Fills the gaps with the average of valid neighbors, from the finest scale to the coarsest (push-pull). */
export function inpaint(layer: Layer, valid: Uint8Array): void {
  type Level = { w: number; h: number; v: Float32Array; m: Float32Array };
  const base: Level = {
    w: layer.width,
    h: layer.height,
    v: new Float32Array(layer.width * layer.height * 4),
    m: Float32Array.from(valid),
  };
  for (let i = 0; i < valid.length; i++) {
    for (let k = 0; k < 3; k++) base.v[i * 4 + k] = layer.rgb[i * 3 + k]!;
    base.v[i * 4 + 3] = Math.log(Math.max(layer.depth[i]!, 0.05));
  }
  const levels = [base];
  while (Math.min(levels.at(-1)!.w, levels.at(-1)!.h) > 2) {
    const a = levels.at(-1)!;
    const w = Math.ceil(a.w / 2);
    const h = Math.ceil(a.h / 2);
    const b: Level = { w, h, v: new Float32Array(w * h * 4), m: new Float32Array(w * h) };
    for (let y = 0; y < a.h; y++) {
      for (let x = 0; x < a.w; x++) {
        const s = y * a.w + x;
        const d = (y >> 1) * w + (x >> 1);
        const m = Math.min(1, a.m[s]!);
        b.m[d]! += m;
        for (let k = 0; k < 4; k++) b.v[d * 4 + k]! += a.v[s * 4 + k]! * m;
      }
    }
    for (let i = 0; i < w * h; i++) if (b.m[i]! > 0) for (let k = 0; k < 4; k++) b.v[i * 4 + k]! /= b.m[i]!;
    levels.push(b);
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const a = levels[l]!;
    const b = levels[l + 1]!;
    for (let y = 0; y < a.h; y++) {
      for (let x = 0; x < a.w; x++) {
        const i = y * a.w + x;
        if (a.m[i]! > 0) continue;
        const fx = Math.min(b.w - 1, Math.max(0, x / 2 - 0.25));
        const fy = Math.min(b.h - 1, Math.max(0, y / 2 - 0.25));
        const bx = Math.floor(fx);
        const by = Math.floor(fy);
        for (let k = 0; k < 4; k++) {
          const at = (xx: number, yy: number) => b.v[(Math.min(b.h - 1, yy) * b.w + Math.min(b.w - 1, xx)) * 4 + k]!;
          const top = at(bx, by) + (at(bx + 1, by) - at(bx, by)) * (fx - bx);
          const low = at(bx, by + 1) + (at(bx + 1, by + 1) - at(bx, by + 1)) * (fx - bx);
          a.v[i * 4 + k] = top + (low - top) * (fy - by);
        }
      }
    }
    a.m.fill(1);
  }
  for (let i = 0; i < valid.length; i++) {
    if (valid[i]) continue;
    for (let k = 0; k < 3; k++) layer.rgb[i * 3 + k] = Math.round(base.v[i * 4 + k]!);
    layer.depth[i] = Math.exp(base.v[i * 4 + 3]!);
  }
}

/**
 * Splits the painted hall in two images, pixel by pixel: `front` takes only the splats of the near surface, and `back` only
 * what lies past it. `near` is the depth of the near surface, already grown past the outline by `growNear`.
 *
 * At rest, front over back gives the painting back. When the camera moves, the outline keeps the real edge of the
 * brushstroke, with its own transparency and none of the background color baked in.
 */
export function splitLayers(
  scene: OfflineScene,
  width: number,
  height: number,
  art: number,
  near: Float32Array,
): { front: Layer & { cover: Float32Array }; back: Layer & { cover: Float32Array } } {
  const n = width * height;
  const order = Uint32Array.from({ length: scene.count }, (_, i) => i).sort(
    (a, b) => scene.pos[b * 3 + 2]! - scene.pos[a * 3 + 2]!,
  );
  const make = () => ({ open: new Float32Array(n).fill(1), sum: new Float32Array(n * 3), depth: new Float32Array(n) });
  const sides = [make(), make()] as const;
  for (const i of order) {
    const s = project(scene, i, width, height, art);
    if (!s) continue;
    const ex = Math.hypot(s.ax * s.r1, s.ay * s.r2);
    const ey = Math.hypot(s.ay * s.r1, s.ax * s.r2);
    const x0 = Math.max(0, Math.ceil(s.x - ex - 0.5));
    const x1 = Math.min(width - 1, Math.floor(s.x + ex - 0.5));
    const y0 = Math.max(0, Math.ceil(s.y - ey - 0.5));
    const y1 = Math.min(height - 1, Math.floor(s.y + ey - 0.5));
    if (x0 > x1 || y0 > y1) continue;
    const c = scene.color.subarray(i * 4, i * 4 + 3);
    const rgb = pigment(c[0]!, c[1]!, c[2]!, s.art, s.seed);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const at = y * width + x;
        const side = sides[isBehind(s.z, near[at]!) ? 1 : 0];
        const left = side.open[at]!;
        if (left < 0.004) continue;
        const add = left * strokeAlpha(s, x, y);
        if (add <= 0) continue;
        for (let k = 0; k < 3; k++) side.sum[at * 3 + k]! += rgb[k]! * add;
        side.open[at] = left - add;
        if (side.depth[at] === 0 && left - add <= 0.5) side.depth[at] = s.z;
      }
    }
  }
  const [front, back] = sides.map(({ open, sum, depth }) => {
    const rgb = new Uint8Array(n * 3);
    for (let p = 0; p < n; p++) {
      const cover = Math.max(1 - open[p]!, 1e-3);
      for (let k = 0; k < 3; k++) rgb[p * 3 + k] = Math.round(Math.min(1, sum[p * 3 + k]! / cover) * 255);
    }
    return { width, height, rgb, depth, cover: open.map((v) => 1 - v) };
  });
  return { front: front!, back: back! };
}

/** The brush shape of fs_splat, times the splat's own opacity. */
function strokeAlpha(s: Projected, x: number, y: number): number {
  const dx = x + 0.5 - s.x;
  const dy = y + 0.5 - s.y;
  const u = ((dx * s.ax + dy * s.ay) / s.r1) * CUT;
  const v = ((-dx * s.ay + dy * s.ax) / s.r2) * CUT;
  const d2 = u * u + v * v;
  if (d2 > CUT * CUT) return 0;
  const bristle = Math.sin(v * 5.2 + s.seed * 6.283) * 0.28;
  const dab = smooth(5.8, 2.2, d2 + bristle * 2.5) * (0.82 + 0.18 * Math.cos(u * 2.6));
  const gauss = Math.exp(-0.5 * d2);
  return s.alpha * (gauss + (dab - gauss) * Math.min(0.9, s.art * 0.85));
}

/**
 * Marks the near side of every depth step, up to `radius` pixels in. Only the object in front has a see-through edge; the
 * surface it covers is solid right up to it.
 */
export function nearSide(depth: Float32Array, width: number, height: number, radius: number): Uint8Array {
  // The farthest depth around each pixel, and the pixel is on the near side if that is another surface.
  const farthest = (from: Float32Array, step: number, along: (i: number) => number, size: number) => {
    const out = from.slice();
    for (let i = 0; i < from.length; i++) {
      const at = along(i);
      for (let d = 1; d <= radius; d++) {
        if (at - d >= 0) out[i] = Math.max(out[i]!, from[i - d * step]!);
        if (at + d < size) out[i] = Math.max(out[i]!, from[i + d * step]!);
      }
    }
    return out;
  };
  const far = farthest(
    farthest(depth, 1, (i) => i % width, width),
    width,
    (i) => Math.floor(i / width),
    height,
  );
  return Uint8Array.from(far, (v, i) => (isBehind(v, depth[i]!) ? 1 : 0));
}

/** What each point of the 960×540 map is: 0 empty, 1 solid, 2 see-through edge. Looks only at texels of its own surface. */
export function sortPoints(matte: Uint8Array, near: Float32Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(960 * 540);
  for (let y = 0; y < 540; y++) {
    for (let x = 0; x < 960; x++) {
      const tx = Math.floor(((x + 0.5) * width) / 960);
      const ty = Math.floor(((y + 0.5) * height) / 540);
      const z = near[ty * width + tx]!;
      let low = 255;
      let high = 0;
      for (let v = Math.max(0, ty - 2); v <= Math.min(height - 1, ty + 2); v++) {
        for (let u = Math.max(0, tx - 2); u <= Math.min(width - 1, tx + 2); u++) {
          const o = near[v * width + u]!;
          if (isBehind(o, z) || isBehind(z, o)) continue;
          low = Math.min(low, matte[v * width + u]!);
          high = Math.max(high, matte[v * width + u]!);
        }
      }
      out[y * 960 + x] = low >= 240 ? 1 : high <= 8 ? 0 : 2;
    }
  }
  return out;
}

/**
 * spring-depth.bin, compressed with deflate: u32 "DEP1", u16 width, u16 height, f32 min and f32 max of the log of
 * distance, then both layers (front and back) as u16, each pixel stored as a difference from its left neighbor.
 */
export const DEPTH_MAGIC = 0x31504544;

export function encodeDepth(front: Layer, back: Layer): Uint8Array {
  const n = front.width * front.height;
  const logs = [front, back].map((l) => l.depth.map((v) => Math.log(v)));
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const l of logs) for (const v of l) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const out = new Uint8Array(16 + n * 4);
  const head = new DataView(out.buffer);
  head.setUint32(0, DEPTH_MAGIC, true);
  head.setUint16(4, front.width, true);
  head.setUint16(6, front.height, true);
  head.setFloat32(8, lo, true);
  head.setFloat32(12, hi, true);
  logs.forEach((l, k) => {
    // 12 bits are enough: 4,096 steps in the log give 0.15% error in distance.
    let last = 0;
    for (let i = 0; i < n; i++) {
      const q = Math.round(((l[i]! - lo) / (hi - lo)) * 4095);
      const d = (q - (i % front.width === 0 ? 0 : last)) & 0xffff;
      last = q;
      out[16 + (k * 2 + 0) * n + i] = d >> 8;
      out[16 + (k * 2 + 1) * n + i] = d & 255;
    }
  });
  return Bun.deflateSync(out, { level: 9 });
}
