const std = @import("std");
const cam = @import("cpu_camera.zig");

/// CPU-only Gaussian Splat rasterizer, using 4-lane SIMD.
///
/// One frame: projects the LOD splats (EWA), sorts them by distance with a 12-bit counting sort, and blends
/// each ellipse back to front on three f32 planes (r, g, b). At the end, the requested band becomes RGBA8 for ImageData.
///
/// Each worker has its own instance and memory, and each draws one band (`y0..y1`). So there is no
/// SharedArrayBuffer and no COOP/COEP.
const V = @Vector(4, f32);

pub const MAX_SPLATS = 122_880;
pub const MAX_WIDTH = 1280;
pub const MAX_HEIGHT = 1280;
const MAX_PIXELS = 1_024_000;
/// Slack at the end of a row: the 4-at-a-time loop can run up to 3 pixels past the edge.
const PAD = 4;
pub const VIDEO_W = 320;
pub const VIDEO_H = 180;

/// Site canvas background (#120e0b), visible where no splat reaches.
const CLEAR = [3]f32{ 18, 14, 11 };

const Field = enum(u32) { x, y, z, c00, c01, c02, c11, c12, c22, r, g, b, a };
const FIELDS = 13;

var field: [FIELDS][MAX_SPLATS]f32 align(16) = undefined;
/// Live color: the LOD color plus what the water video changed in this frame.
var live: [3][MAX_SPLATS]f32 align(16) = undefined;
var seed: [MAX_SPLATS]f32 align(16) = undefined;
/// Video texel each splat sees through the photo lens, and its weight (zero outside the frame).
var texel: [MAX_SPLATS]u32 = undefined;
var texel_weight: [MAX_SPLATS]f32 = undefined;
var video_first: [VIDEO_W * VIDEO_H]u32 = undefined;
var video_now: [VIDEO_W * VIDEO_H]u32 = undefined;

var frame: [64]f32 align(16) = undefined;
var plane: [3][MAX_PIXELS + MAX_HEIGHT * PAD]f32 align(16) = undefined;
var pixels: [MAX_PIXELS]u32 align(16) = undefined;

/// A splat ready to draw. The ellipse is `qa·dx² + 2·qb·dx·dy + qc·dy² <= 1`.
const Stroke = struct {
    x: f32,
    y: f32,
    qa: f32,
    qb: f32,
    qc: f32,
    reach_y: f32,
    alpha: f32,
    /// 0 is a Gaussian, 1 is a brush stroke with a firm edge.
    art: f32,
    rgb: [3]f32,
    /// Bristle direction: the coordinate that crosses the stroke, in bands.
    comb_x: f32,
    comb_y: f32,
    comb_0: f32,
};
var strokes: [MAX_SPLATS]Stroke = undefined;

const BUCKETS = 4096;
var buckets: [BUCKETS]u32 = undefined;
var keys: [MAX_SPLATS]u16 = undefined;
var visible: [MAX_SPLATS]u32 = undefined;
var order: [MAX_SPLATS]u32 = undefined;
var count: usize = 0;
/// Pixels blended in the last frame, to know how much the strokes overlap.
var blended: usize = 0;

inline fn s(v: f32) V {
    return @splat(v);
}

/// Vector `@min` and `@max` become scalar fminf/fmaxf calls in Wasm, because of the NaN rule. With the select,
/// each one is a single SIMD instruction (f32x4.pmin/pmax). Here this made the pixel loop 3 times faster.
inline fn lower(a: V, b: V) V {
    return @select(f32, b < a, b, a);
}

inline fn upper(a: V, b: V) V {
    return @select(f32, a < b, b, a);
}

inline fn clampV(v: V, lo: f32, hi: f32) V {
    return lower(upper(v, s(lo)), s(hi));
}

inline fn smoothV(lo: V, hi: V, v: V) V {
    const t = clampV((v - lo) / (hi - lo), 0, 1);
    return t * t * (s(3) - s(2) * t);
}

inline fn load(source: []const f32, i: usize) V {
    return source[i..][0..4].*;
}

inline fn get(comptime f: Field, i: usize) V {
    return load(&field[@intFromEnum(f)], i);
}

fn fract(v: f32) f32 {
    return v - @floor(v);
}

pub export fn cpu_max_splats() u32 {
    return MAX_SPLATS;
}

pub export fn cpu_field_ptr(index: u32) [*]f32 {
    return &field[@min(index, FIELDS - 1)];
}

pub export fn cpu_frame_ptr() [*]f32 {
    return &frame;
}

pub export fn cpu_blended() u32 {
    return @truncate(blended);
}

pub export fn cpu_pixels_ptr() [*]u32 {
    return &pixels;
}

pub export fn cpu_video_first_ptr() [*]u32 {
    return &video_first;
}

pub export fn cpu_video_now_ptr() [*]u32 {
    return &video_now;
}

/// Finishes loading the LOD: keeps the total, each stroke's seed, and each splat's video texel.
pub export fn cpu_commit(total: u32) void {
    count = @min(total, MAX_SPLATS);
    const xs = &field[@intFromEnum(Field.x)];
    const ys = &field[@intFromEnum(Field.y)];
    const zs = &field[@intFromEnum(Field.z)];
    for (0..count) |i| {
        // Same hash as splat.wgsl.
        var px = fract(xs[i] * 13.7 * 0.1031);
        var py = fract(ys[i] * 13.7 * 0.1031);
        var pz = fract(zs[i] * 13.7 * 0.1031);
        const mix = px * (pz + 31.32) + py * (py + 31.32) + pz * (px + 31.32);
        px += mix;
        py += mix;
        pz += mix;
        seed[i] = fract((px + py) * pz);

        const depth = -zs[i];
        const u = xs[i] / (@max(depth, 0.05) * cam.LENS_X) + 0.5;
        const v = 0.5 - ys[i] / (@max(depth, 0.05) * cam.LENS_Y);
        texel_weight[i] = 0;
        texel[i] = 0;
        if (depth > 0.05 and u > 0 and u < 1 and v > 0 and v < 1) {
            const tx: u32 = @min(@as(u32, @intFromFloat(u * VIDEO_W)), VIDEO_W - 1);
            const ty: u32 = @min(@as(u32, @intFromFloat(v * VIDEO_H)), VIDEO_H - 1);
            texel[i] = ty * VIDEO_W + tx;
            const edge = @min(@min(u, 1 - u) / 0.05, 1) * @min(@min(v, 1 - v) / 0.02, 1);
            // Leaves barely move, while water and sea move as a whole: the same damping as the shader.
            const wet = @min(@max((v - 0.45) / 0.13, 0), 1);
            texel_weight[i] = edge * (0.28 + 0.72 * wet * wet * (3 - 2 * wet));
        }
    }
    cpu_video(0);
}

/// Repaints the live color with the difference between the current video frame and the first one. `on` 0 goes back to the LOD color.
pub export fn cpu_video(on: u32) void {
    const base = [3]*[MAX_SPLATS]f32{ &field[@intFromEnum(Field.r)], &field[@intFromEnum(Field.g)], &field[@intFromEnum(Field.b)] };
    for (0..count) |i| {
        var add = [3]f32{ 0, 0, 0 };
        if (on != 0 and texel_weight[i] > 0) {
            const now = video_now[texel[i]];
            const first = video_first[texel[i]];
            var mag: f32 = 0;
            inline for (0..3) |k| {
                const shift = k * 8;
                const a: f32 = @floatFromInt((now >> shift) & 255);
                const b: f32 = @floatFromInt((first >> shift) & 255);
                add[k] = (a - b) / 255.0;
                mag += add[k] * add[k];
            }
            // Dead zone: removes the compression noise on stone and leaves.
            const t = @min(@max((@sqrt(mag) - 0.035) / 0.075, 0), 1);
            const w = t * t * (3 - 2 * t) * texel_weight[i];
            inline for (0..3) |k| add[k] = @min(@max(add[k], -0.28), 0.28) * w;
        }
        inline for (0..3) |k| live[k][i] = @min(@max(base[k][i] + add[k], 0), 1);
    }
}

/// Draws rows y0..y1 of a `width`×`height` frame. Returns how many splats landed in the frame.
/// `art` is the site's paint dose (0 to 1.6), and `gain` how much each LOD splat grows to close the gaps.
pub export fn cpu_render(width: u32, height: u32, y0: u32, y1: u32, art: f32, gain: f32) u32 {
    // Explicit type: with a known bound, @min shrinks the integer to 11 bits and w * h overflows.
    const w: usize = @min(width, MAX_WIDTH);
    const h: usize = @min(height, MAX_HEIGHT);
    if (w == 0 or h == 0 or w * h > MAX_PIXELS) return 0;
    const seen = project(@floatFromInt(w), @floatFromInt(h), art, gain);
    sortVisible(seen);
    blended = 0;
    const top: usize = @min(y0, h);
    const bottom: usize = @min(y1, h);
    const stride = w + PAD;
    inline for (0..3) |k| @memset(plane[k][top * stride .. bottom * stride], CLEAR[k]);
    for (order[0..seen]) |i| paint(&strokes[i], w, top, bottom, stride);
    resolve(w, top, bottom, stride);
    return @intCast(seen);
}

/// 3D to 2D, four splats at a time, with the vs_splat math: perspective Jacobian, eigenvectors and paint.
fn project(w: f32, h: f32, art: f32, gain: f32) usize {
    const c = cam.Camera.fromFrame(&frame, h);
    // The shader's px measures apply to a 1440 px width.
    const unit = w / 1440.0;
    const cut = 2.8;
    const f = s(c.focal);
    var seen: usize = 0;
    var i: usize = 0;
    while (i < count) : (i += 4) {
        const wx = get(.x, i) - s(c.eye.x);
        const wy = get(.y, i) - s(c.eye.y);
        const wz = get(.z, i) - s(c.eye.z);
        const depth = -(s(c.back.x) * wx + s(c.back.y) * wy + s(c.back.z) * wz);
        const safe = upper(depth, s(0.08));
        const inv = s(1) / safe;
        const tx = (s(c.right.x) * wx + s(c.right.y) * wy + s(c.right.z) * wz) * inv;
        const ty = (s(c.up.x) * wx + s(c.up.y) * wy + s(c.up.z) * wz) * inv;
        const px = s(w * 0.5) + f * tx;
        const py = s(h * 0.5) - f * ty;

        // Rows of T = J·W, with y already pointing down.
        const k = f * inv;
        const t0x = k * (s(c.right.x) + tx * s(c.back.x));
        const t0y = k * (s(c.right.y) + tx * s(c.back.y));
        const t0z = k * (s(c.right.z) + tx * s(c.back.z));
        const t1x = -k * (s(c.up.x) + ty * s(c.back.x));
        const t1y = -k * (s(c.up.y) + ty * s(c.back.y));
        const t1z = -k * (s(c.up.z) + ty * s(c.back.z));
        const c00 = get(.c00, i);
        const c01 = get(.c01, i);
        const c02 = get(.c02, i);
        const c11 = get(.c11, i);
        const c12 = get(.c12, i);
        const c22 = get(.c22, i);
        const ex0 = c00 * t0x + c01 * t0y + c02 * t0z;
        const ey0 = c01 * t0x + c11 * t0y + c12 * t0z;
        const ez0 = c02 * t0x + c12 * t0y + c22 * t0z;
        const ex1 = c00 * t1x + c01 * t1y + c02 * t1z;
        const ey1 = c01 * t1x + c11 * t1y + c12 * t1z;
        const ez1 = c02 * t1x + c12 * t1y + c22 * t1z;
        const a = ex0 * t0x + ey0 * t0y + ez0 * t0z + s(0.15);
        const b = ex0 * t1x + ey0 * t1y + ez0 * t1z;
        const d = ex1 * t1x + ey1 * t1y + ez1 * t1z + s(0.15);

        const mid = (a + d) * s(0.5);
        const half = (a - d) * s(0.5);
        const disc = @sqrt(upper(half * half + b * b, s(1e-4)));
        const l1 = upper(mid + disc, s(0.1));
        const l2 = upper(mid - disc, s(0.1));
        // Major axis. Picks the stable form for writing the eigenvector in each lane.
        const flat = half >= s(0);
        const ex = @select(f32, flat, half + disc, b);
        const ey = @select(f32, flat, b, disc - half);
        const el = upper(@sqrt(ex * ex + ey * ey), s(1e-6));
        const ax = ex / el;
        const ay = ey / el;

        const sd = load(&seed, i);
        const base1 = @sqrt(l1) * s(cut * gain);
        const base2 = @sqrt(l2) * s(cut * gain);
        // A merged splat is already large: the paint stretches less than on the site, and the firm edge holds up to wide strokes.
        const grow = s(art) * (s(1) - smoothV(s(7 * unit), s(26 * unit), base1));
        const curve = grow * grow * s(0.3) + grow * s(0.7);
        const r1 = base1 * (s(1) + curve * (s(0.3) + sd * s(0.35)));
        const r2 = upper(base2 * (s(1) + curve * sd * s(0.12)), s(0.75));
        const firm = s(@min(art, 1.2)) * (s(1) - smoothV(s(60 * unit), s(190 * unit), base1));

        const inv1 = s(1) / (r1 * r1);
        const inv2 = s(1) / (r2 * r2);
        const qa = ax * ax * inv1 + ay * ay * inv2;
        const qb = ax * ay * (inv1 - inv2);
        const qc = ay * ay * inv1 + ax * ax * inv2;
        const reach_x = @sqrt(ax * ax * r1 * r1 + ay * ay * r2 * r2);
        const reach_y = @sqrt(ay * ay * r1 * r1 + ax * ax * r2 * r2);

        // Pigment: groups the color, saturates and warms the light, as in the shader.
        var rgb = [3]V{ load(&live[0], i), load(&live[1], i), load(&live[2], i) };
        const luma = rgb[0] * s(0.299) + rgb[1] * s(0.587) + rgb[2] * s(0.114);
        const warm = smoothV(s(0.22), s(0.78), luma);
        const glaze = [3]V{ s(0.94) + s(0.12) * warm, s(0.96) + s(0.05) * warm, s(0.99) - s(0.07) * warm };
        const tone = s(1) + (sd - s(0.5)) * s(0.12) * lower(firm, s(1));
        const keep = lower(firm * s(0.8), s(0.88));
        inline for (0..3) |n| {
            const quant = @floor(rgb[n] * s(16) + s(0.5)) / s(16);
            const grouped = rgb[n] + (quant - rgb[n]) * lower(firm * s(0.38), s(0.48));
            const sat = luma + (grouped - luma) * (s(1) + firm * s(0.24));
            rgb[n] = clampV(rgb[n] + (sat * glaze[n] * tone - rgb[n]) * keep, 0, 1) * s(255);
        }

        const inside = @as(@Vector(4, u1), @bitCast(depth > s(0.08))) &
            @as(@Vector(4, u1), @bitCast(px + reach_x > s(0))) &
            @as(@Vector(4, u1), @bitCast(px - reach_x < s(w))) &
            @as(@Vector(4, u1), @bitCast(py + reach_y > s(0))) &
            @as(@Vector(4, u1), @bitCast(py - reach_y < s(h)));
        if (@reduce(.Or, inside) == 0) continue;
        // A float's bits are already close to a log2: 16 octaves of d² with 256 steps each give the 12 key bits.
        const d2: @Vector(4, u32) = @bitCast(clampV(wx * wx + wy * wy + wz * wz, 1.0, 65535.0));
        const comb = s(2.6) / r2;
        const alpha = get(.a, i);
        inline for (0..4) |lane| {
            const n = i + lane;
            if (inside[lane] == 1 and n < count) {
                visible[seen] = @intCast(n);
                keys[seen] = @intCast((BUCKETS - 1) - @min(BUCKETS - 1, (d2[lane] - 0x3f80_0000) >> 15));
                strokes[n] = .{
                    .x = px[lane],
                    .y = py[lane],
                    .qa = qa[lane],
                    .qb = qb[lane],
                    .qc = qc[lane],
                    .reach_y = reach_y[lane],
                    .alpha = alpha[lane],
                    .art = @min(firm[lane], 1.0),
                    .rgb = .{ rgb[0][lane], rgb[1][lane], rgb[2][lane] },
                    .comb_x = -ay[lane] * comb[lane],
                    .comb_y = ax[lane] * comb[lane],
                    .comb_0 = sd[lane] * 7.0,
                };
                seen += 1;
            }
        }
    }
    return seen;
}

fn sortVisible(seen: usize) void {
    @memset(&buckets, 0);
    for (keys[0..seen]) |k| buckets[k] += 1;
    var sum: u32 = 0;
    for (&buckets) |*b| {
        const n = b.*;
        b.* = sum;
        sum += n;
    }
    for (keys[0..seen], visible[0..seen]) |k, i| {
        order[buckets[k]] = i;
        buckets[k] += 1;
    }
}

/// Blends one stroke, 4 pixels at a time. Each row's span comes from its own ellipse, so empty space is never visited.
fn paint(k: *const Stroke, w: usize, top: usize, bottom: usize, stride: usize) void {
    const first = @max(@ceil(k.y - k.reach_y - 0.5), @as(f32, @floatFromInt(top)));
    const last = @min(@floor(k.y + k.reach_y - 0.5), @as(f32, @floatFromInt(bottom)) - 1);
    if (last < first) return;
    var y: usize = @intFromFloat(first);
    const end: usize = @intFromFloat(last);
    const lean = k.qb / k.qa;
    const rest = k.qc - k.qb * lean;
    const right: f32 = @as(f32, @floatFromInt(w)) - 1;
    const firm = s(k.art * 0.9);
    const bristle = s(k.art * 0.34);
    const alpha = s(k.alpha);
    const colors = [3]V{ s(k.rgb[0]), s(k.rgb[1]), s(k.rgb[2]) };
    while (y <= end) : (y += 1) {
        const dy = @as(f32, @floatFromInt(y)) + 0.5 - k.y;
        const room = 1.0 - rest * dy * dy;
        if (room <= 0) continue;
        const half = @sqrt(room / k.qa);
        const mid = k.x - lean * dy - 0.5;
        const x0 = @max(@ceil(mid - half), 0);
        const x1 = @min(@floor(mid + half), right);
        if (x1 < x0) continue;
        var at = y * stride + @as(usize, @intFromFloat(x0));
        const stop = y * stride + @as(usize, @intFromFloat(x1));
        blended += stop - at + 1;
        var dx = s(x0 + 0.5 - k.x) + V{ 0, 1, 2, 3 };
        const slope = s(2 * k.qb * dy);
        const lift = s(k.qc * dy * dy);
        const comb = s(k.comb_y * dy + k.comb_0);
        while (at <= stop) : (at += 4) {
            const q = dx * (dx * s(k.qa) + slope) + lift;
            // Cheap Gaussian: (1 - q)^4 tracks exp(-3.92 q) and reaches zero at the edge.
            const soft = upper(s(1) - q, s(0));
            const soft2 = soft * soft;
            const gauss = soft2 * soft2;
            // Stroke: full core and firm edge, with bristle grooves along the line.
            const t = clampV((s(0.92) - q) * s(1.9), 0, 1);
            const dab = t * t * (s(3) - s(2) * t);
            const v = dx * s(k.comb_x) + comb;
            const groove = @abs(v - @floor(v) - s(0.5)) * s(2);
            const shape = gauss + (dab * (s(1) - bristle * groove) - gauss) * firm;
            const cover = shape * alpha;
            inline for (0..3) |n| {
                const cell = plane[n][at..][0..4];
                const old: V = cell.*;
                cell.* = old + (colors[n] - old) * cover;
            }
            dx += s(4);
        }
    }
}

fn resolve(w: usize, top: usize, bottom: usize, stride: usize) void {
    const I = @Vector(4, u32);
    for (top..bottom) |y| {
        var x: usize = 0;
        while (x < w) : (x += 4) {
            const at = y * stride + x;
            var word: I = @splat(0xff00_0000);
            inline for (0..3) |n| {
                const v: V = plane[n][at..][0..4].*;
                const byte: I = @intFromFloat(clampV(v + s(0.5), 0, 255));
                word |= byte << @splat(n * 8);
            }
            const out = y * w + x;
            const left = w - x;
            if (left >= 4) {
                pixels[out..][0..4].* = word;
            } else {
                const tail: [4]u32 = word;
                @memcpy(pixels[out..][0..left], tail[0..left]);
            }
        }
    }
}

fn testSplat(i: usize, x: f32, y: f32, z: f32, sigma: f32, rgb: [3]f32) void {
    const v = [FIELDS]f32{ x, y, z, sigma * sigma, 0, 0, sigma * sigma, 0, sigma * sigma, rgb[0], rgb[1], rgb[2], 1 };
    for (0..FIELDS) |k| field[k][i] = v[k];
}

test "nearer splat covers the farther one, whatever the load order" {
    frame = cam.photoFrame();
    testSplat(0, 0, 0, -4, 0.25, .{ 1, 0, 0 });
    testSplat(1, 0, 0, -8, 0.9, .{ 0, 0, 1 });
    testSplat(2, 0, 0, 6, 0.9, .{ 0, 1, 0 });
    cpu_commit(3);
    try std.testing.expectEqual(@as(u32, 2), cpu_render(320, 180, 0, 180, 0, 1));
    const center = pixels[90 * 320 + 160];
    try std.testing.expect((center & 255) > 240);
    try std.testing.expect(((center >> 8) & 255) < 10);
    try std.testing.expect(((center >> 16) & 255) < 15);
    // In the corner, far from both, is the background.
    try std.testing.expectEqual(@as(u32, 0xff0b0e12), pixels[0]);
}

test "bands drawn separately match the whole frame" {
    frame = cam.photoFrame();
    for (0..64) |i| {
        const n: f32 = @floatFromInt(i);
        testSplat(i, @sin(n) * 1.5, @cos(n * 1.7) * 0.8, -3 - fract(n * 0.37) * 6, 0.12 + 0.05 * fract(n * 0.7), .{ fract(n * 0.3), 0.5, fract(n * 0.9) });
    }
    cpu_commit(64);
    _ = cpu_render(256, 144, 0, 144, 0.95, 1.2);
    const whole = pixels[0 .. 256 * 144].*;
    pixels = @splat(0);
    _ = cpu_render(256, 144, 0, 61, 0.95, 1.2);
    _ = cpu_render(256, 144, 61, 144, 0.95, 1.2);
    try std.testing.expectEqualSlices(u32, &whole, pixels[0 .. 256 * 144]);
}

test "living video only repaints splats whose texel moved" {
    frame = cam.photoFrame();
    testSplat(0, 0, -0.9, -4, 0.2, .{ 0.4, 0.4, 0.4 });
    testSplat(1, 0, 0.9, -4, 0.2, .{ 0.4, 0.4, 0.4 });
    video_first = @splat(0xff646464);
    video_now = @splat(0xff646464);
    cpu_commit(2);
    video_now[texel[0]] = 0xffa0a0a0;
    cpu_video(1);
    try std.testing.expect(live[0][0] > 0.55);
    try std.testing.expectApproxEqAbs(@as(f32, 0.4), live[0][1], 1e-6);
}
