const std = @import("std");
const cam = @import("cpu_camera.zig");

/// 2.5D parallax: the hall photo seen from another camera, using a depth map.
///
/// Two passes. `warp_map` runs only when the camera moves: it projects each photo point onto the new screen and keeps the nearest
/// one, and finds which spot of the photo each pixel comes from. `warp_shade` reads the colors at those spots, and also runs when only the water
/// changed. A still camera costs only the second pass.
///
/// The scene has two layers, front and back (generated offline in scripts/cpu-lab). When a column moves out of place, the
/// gap shows the back layer instead of stretching the edge.
const V = @Vector(4, f32);
const I = @Vector(4, i32);

pub const TEX_W = 1600;
pub const TEX_H = 900;
pub const DEPTH_W = 960;
pub const DEPTH_H = 540;
pub const VIDEO_W = 800;
pub const VIDEO_H = 450;
const MAX_PIXELS = 1_024_000;
const MAX_WIDTH = 1280;
const FAR: f32 = 1e9;

/// Photo and paint: the blend of the two at the chosen dose, and the blend with the water in the current frame.
var photo: [TEX_W * TEX_H]u32 align(16) = undefined;
var painted: [TEX_W * TEX_H]u32 align(16) = undefined;
var still: [TEX_W * TEX_H]u32 align(16) = undefined;
var front: [TEX_W * TEX_H]u32 align(16) = undefined;
var behind: [DEPTH_W * DEPTH_H]u32 align(16) = undefined;
/// Distance in front of the photo camera, in meters: front and back layers.
var depth: [2][DEPTH_W * DEPTH_H]f32 align(16) = undefined;
/// Back-layer points that may show up: only the neighbors of a depth step.
var hidden: [DEPTH_W * DEPTH_H]u32 = undefined;
var hidden_count: usize = 0;
var reach: [DEPTH_W * DEPTH_H]f32 = undefined;

var video_first: [VIDEO_W * VIDEO_H]u32 align(16) = undefined;
var video_now: [VIDEO_W * VIDEO_H]u32 align(16) = undefined;
/// Video cell that differs from the still photo, so it can be reverted.
var wet: [VIDEO_W * VIDEO_H]bool = @splat(false);

var frame: [64]f32 align(16) = undefined;
var nearest: [MAX_PIXELS]f32 align(16) = undefined;
var layer: [MAX_PIXELS]u8 align(16) = undefined;
/// Where each pixel comes from, in 1/256 of a texel of its layer.
var from_x: [MAX_PIXELS]i32 align(16) = undefined;
var from_y: [MAX_PIXELS]i32 align(16) = undefined;
var pixels: [MAX_PIXELS]u32 align(16) = undefined;

inline fn s(v: f32) V {
    return @splat(v);
}

inline fn n(v: i32) I {
    return @splat(v);
}

/// Vector `@min` and `@max` become scalar fminf/fmaxf calls in Wasm, because of the NaN rule. With the select,
/// each one is a single SIMD instruction (f32x4.pmin/pmax).
inline fn lower(a: V, b: V) V {
    return @select(f32, b < a, b, a);
}

inline fn upper(a: V, b: V) V {
    return @select(f32, a < b, b, a);
}

pub export fn warp_frame_ptr() [*]f32 {
    return &frame;
}
pub export fn warp_photo_ptr() [*]u32 {
    return &photo;
}
pub export fn warp_painted_ptr() [*]u32 {
    return &painted;
}
pub export fn warp_behind_ptr() [*]u32 {
    return &behind;
}
pub export fn warp_depth_ptr(which: u32) [*]f32 {
    return &depth[@min(which, 1)];
}
pub export fn warp_video_first_ptr() [*]u32 {
    return &video_first;
}
pub export fn warp_video_now_ptr() [*]u32 {
    return &video_now;
}
pub export fn warp_pixels_ptr() [*]u32 {
    return &pixels;
}

/// Finishes loading: separates the back-layer points that may show up. Each depth step finds a band
/// proportional to how far the two sides separate on screen, with the camera at the farthest point of the photo.
pub export fn warp_commit() u32 {
    // The camera moves at most about 0.75 m (kernel poses plus the pointer sway).
    const shift = 0.75 * DEPTH_W / cam.LENS_X;
    for (0..DEPTH_H) |y| {
        for (0..DEPTH_W) |x| {
            const at = y * DEPTH_W + x;
            const z = depth[0][at];
            var far = z;
            if (x + 2 < DEPTH_W) far = @max(far, depth[0][at + 2]);
            if (x >= 2) far = @max(far, depth[0][at - 2]);
            if (y + 2 < DEPTH_H) far = @max(far, depth[0][at + 2 * DEPTH_W]);
            if (y >= 2) far = @max(far, depth[0][at - 2 * DEPTH_W]);
            // A floor in perspective also recedes, but gradually: a step is anything above 10%.
            reach[at] = if (far > z * 1.1) @min((1 / z - 1 / far) * shift + 2, 90) else 0;
        }
    }
    for (0..DEPTH_H) |y| spread(y * DEPTH_W, 1, DEPTH_W);
    for (0..DEPTH_W) |x| spread(x, DEPTH_W, DEPTH_H);
    hidden_count = 0;
    // By pointer: by value, the 2 MB would go onto the Wasm stack.
    for (&reach, 0..) |r, at| {
        if (r <= 0) continue;
        hidden[hidden_count] = @intCast(at);
        hidden_count += 1;
    }
    return @intCast(hidden_count);
}

/// Spreads the range along a row or column, losing 1 per pixel.
fn spread(start: usize, step: usize, len: usize) void {
    var carry: f32 = 0;
    for (0..len) |i| {
        carry = @max(carry - 1, reach[start + i * step]);
        reach[start + i * step] = carry;
    }
    carry = 0;
    for (0..len) |i| {
        const at = start + (len - 1 - i) * step;
        carry = @max(carry - 1, reach[at]);
        reach[at] = carry;
    }
}

/// Blends photo and paint. `amount` 0 is the photo and 1 is the site paint.
pub export fn warp_paint(amount: f32) void {
    const W16 = @Vector(16, u16);
    const t: u16 = @intFromFloat(@min(@max(amount, 0), 1) * 256);
    const a = std.mem.sliceAsBytes(&photo);
    const b = std.mem.sliceAsBytes(&painted);
    const out = std.mem.sliceAsBytes(&still);
    var i: usize = 0;
    while (i < out.len) : (i += 16) {
        const pa: W16 = @as(@Vector(16, u8), a[i..][0..16].*);
        const pb: W16 = @as(@Vector(16, u8), b[i..][0..16].*);
        const mix = (pa * @as(W16, @splat(256 - t)) + pb * @as(W16, @splat(t))) >> @splat(8);
        out[i..][0..16].* = @as(@Vector(16, u8), @intCast(mix));
    }
    @memcpy(&front, &still);
    wet = @splat(false);
}

/// Adds to the texture what the water changed since the video's first frame. Returns how many cells changed.
pub export fn warp_video() u32 {
    const B = @Vector(4, i32);
    const Bytes = @Vector(16, u8);
    var moved: u32 = 0;
    for (0..VIDEO_H) |y| {
        const v = (@as(f32, @floatFromInt(y)) + 0.5) / VIDEO_H;
        const t = @min(@max((v - 0.45) / 0.13, 0), 1);
        const damp = 0.28 + 0.72 * t * t * (3 - 2 * t);
        var skip = false;
        for (0..VIDEO_W) |x| {
            const at = y * VIDEO_W + x;
            // Four at a time: if no channel moved more than 5 levels and nothing was wet, the whole group stays as is.
            if (x % 4 == 0) {
                const a: Bytes = @bitCast(video_now[at..][0..4].*);
                const b: Bytes = @bitCast(video_first[at..][0..4].*);
                const quiet = @reduce(.Max, @max(a, b) - @min(a, b)) <= 5;
                skip = quiet and !(wet[at] or wet[at + 1] or wet[at + 2] or wet[at + 3]);
            }
            if (skip) continue;
            const now = video_now[at];
            const first = video_first[at];
            const diff = unpack(now) - unpack(first);
            const mag2: f32 = @floatFromInt(@reduce(.Add, diff * diff));
            // Same dead zone as the shader: below 3.5% is compression noise.
            const live = mag2 > 80 and damp > 0;
            if (!live and !wet[at]) continue;
            wet[at] = live;
            const g = @min(@max((@sqrt(mag2) / 255 - 0.035) / 0.075, 0), 1);
            const w: i32 = @intFromFloat(g * g * (3 - 2 * g) * damp * 256);
            const add = @divTrunc(@min(@max(diff, n(-71)), n(71)) * n(w), n(256));
            const base = (y * 2) * TEX_W + x * 2;
            inline for (.{ 0, 1, TEX_W, TEX_W + 1 }) |o| {
                const c: B = @min(@max(unpack(still[base + o]) + add, n(0)), n(255));
                front[base + o] = pack(c);
            }
            moved += 1;
        }
    }
    return moved;
}

inline fn unpack(c: u32) I {
    return .{ @intCast(c & 255), @intCast((c >> 8) & 255), @intCast((c >> 16) & 255), 0 };
}

inline fn pack(c: I) u32 {
    return @as(u32, @intCast(c[0])) | @as(u32, @intCast(c[1])) << 8 | @as(u32, @intCast(c[2])) << 16 | 0xff00_0000;
}

/// Finds where each pixel of a `width`×`height` screen comes from. Returns how many came from the back layer.
pub export fn warp_map(width: u32, height: u32) u32 {
    const w: usize = width;
    const h: usize = height;
    if (w == 0 or h == 0 or w > MAX_WIDTH or w * h > MAX_PIXELS) return 0;
    const c = cam.Camera.fromFrame(&frame, @floatFromInt(h));
    @memset(nearest[0 .. w * h], FAR);
    @memset(layer[0 .. w * h], 0);
    scatterFront(&c, w, h);
    scatterHidden(&c, w, h);
    closeCracks(w, h);
    fillHoles(w, h);
    return gather(&c, w, h);
}

const Scatter = struct {
    c: *const cam.Camera,
    cx: f32,
    cy: f32,
    /// Size of one photo point on screen, at 1 m depth on both sides.
    pitch: f32,
    step: usize,
    /// Half side of each point's block, a bit larger than the step so a tilted surface does not open a crack.
    size: f32,

    fn init(c: *const cam.Camera, w: usize, h: usize) Scatter {
        const pitch = cam.LENS_X / DEPTH_W * c.focal;
        // On a small screen, one point every two already covers everything.
        const step: usize = if (pitch < 0.75) 2 else 1;
        return .{
            .c = c,
            .cx = @as(f32, @floatFromInt(w)) * 0.5,
            .cy = @as(f32, @floatFromInt(h)) * 0.5,
            .pitch = pitch,
            .step = step,
            .size = if (step == 2) 1.12 else 0.58,
        };
    }

    const Out = struct { x: V, y: V, z: V, half: V };

    /// Photo point (in map texels) with depth `z`, projected to screen.
    inline fn project(self: *const Scatter, px: V, py: V, z: V) Out {
        const c = self.c;
        const wx = (px * s(cam.LENS_X / @as(f32, DEPTH_W)) - s(cam.LENS_X * 0.5)) * z - s(c.eye.x);
        const wy = (s(cam.LENS_Y * 0.5) - py * s(cam.LENS_Y / @as(f32, DEPTH_H))) * z - s(c.eye.y);
        const wz = -z - s(c.eye.z);
        const d = -(s(c.back.x) * wx + s(c.back.y) * wy + s(c.back.z) * wz);
        const inv = s(c.focal) / upper(d, s(0.05));
        return .{
            .x = s(self.cx) + (s(c.right.x) * wx + s(c.right.y) * wy + s(c.right.z) * wz) * inv,
            .y = s(self.cy) - (s(c.up.x) * wx + s(c.up.y) * wy + s(c.up.z) * wz) * inv,
            .z = d,
            .half = z * s(self.pitch * self.size) / upper(d, s(0.05)),
        };
    }
};

fn scatterFront(c: *const cam.Camera, w: usize, h: usize) void {
    const sc = Scatter.init(c, w, h);
    const skip = V{ 0, 1, 2, 3 } * s(@floatFromInt(sc.step));
    var y: usize = 0;
    while (y < DEPTH_H) : (y += sc.step) {
        const py = s(@as(f32, @floatFromInt(y)) + 0.5);
        const row = depth[0][y * DEPTH_W ..][0..DEPTH_W];
        var px = skip + s(0.5);
        var x: usize = 0;
        while (x < DEPTH_W) : (x += 4 * sc.step) {
            const z: V = if (sc.step == 1) row[x..][0..4].* else .{ row[x], row[x + 2], row[x + 4], row[x + 6] };
            plot(sc.project(px, py, z), w, h, 0);
            px += s(4) * s(@floatFromInt(sc.step));
        }
    }
}

fn scatterHidden(c: *const cam.Camera, w: usize, h: usize) void {
    const sc = Scatter.init(c, w, h);
    var i: usize = 0;
    while (i < hidden_count) : (i += 4) {
        var px: V = undefined;
        var py: V = undefined;
        var z: V = undefined;
        inline for (0..4) |k| {
            // For the remainder of the division by 4, repeats the last point.
            const at = hidden[@min(i + k, hidden_count - 1)];
            px[k] = @as(f32, @floatFromInt(at % DEPTH_W)) + 0.5;
            py[k] = @as(f32, @floatFromInt(at / DEPTH_W)) + 0.5;
            z[k] = depth[1][at];
        }
        plot(sc.project(px, py, z), w, h, 1);
    }
}

/// Marks the pixels each point covers, if nothing closer is already there.
inline fn plot(p: Scatter.Out, w: usize, h: usize, comptime which: u8) void {
    const fw = s(@as(f32, @floatFromInt(w)) - 1);
    const fh = s(@as(f32, @floatFromInt(h)) - 1);
    const lo_x = upper(@ceil(p.x - p.half - s(0.5)), s(0));
    const hi_x = lower(@floor(p.x + p.half - s(0.5)), fw);
    const lo_y = upper(@ceil(p.y - p.half - s(0.5)), s(0));
    const hi_y = lower(@floor(p.y + p.half - s(0.5)), fh);
    const on = @as(@Vector(4, u1), @bitCast(p.z > s(0.08))) & @as(@Vector(4, u1), @bitCast(hi_x >= lo_x)) & @as(@Vector(4, u1), @bitCast(hi_y >= lo_y));
    if (@reduce(.Or, on) == 0) return;
    inline for (0..4) |k| {
        if (on[k] == 1) {
            const x0: usize = @intFromFloat(lo_x[k]);
            const x1: usize = @intFromFloat(hi_x[k]);
            const y1: usize = @intFromFloat(hi_y[k]);
            var y: usize = @intFromFloat(lo_y[k]);
            // The back layer only takes over where a real gap is left, never from rounding differences.
            const z = if (which == 1) p.z[k] * 1.03 else p.z[k];
            while (y <= y1) : (y += 1) {
                for (y * w + x0..y * w + x1 + 1) |at| {
                    if (z < nearest[at]) {
                        nearest[at] = z;
                        if (which == 1) layer[at] = 1;
                    }
                }
            }
        }
    }
}

/// Closes cracks in the middle of the front layer. A real gap is a band; a crack is rounding, and would leave a
/// dotted pattern of background along the outlines. A pixel counts as a crack if 5 of its 8 neighbors are in front, over two passes:
/// the second pass catches cracks 2 or 3 pixels wide, diagonals included.
fn closeCracks(w: usize, h: usize) void {
    for (0..2) |_| {
        for (1..h - 1) |y| {
            for (y * w + 1..y * w + w - 1) |at| {
                if (solid(at)) continue;
                var near: u32 = 0;
                var z: f32 = 0;
                inline for (.{ at - w - 1, at - w, at - w + 1, at - 1, at + 1, at + w - 1, at + w, at + w + 1 }) |k| {
                    if (solid(k)) {
                        near += 1;
                        z = @max(z, nearest[k]);
                    }
                }
                if (near < 5) continue;
                nearest[at] = z;
                layer[at] = 0;
            }
        }
    }
}

inline fn solid(at: usize) bool {
    return layer[at] == 0 and nearest[at] != FAR;
}

/// What is still empty takes the depth of the deepest neighbor in the row.
fn fillHoles(w: usize, h: usize) void {
    for (0..h) |y| {
        const row = nearest[y * w ..][0..w];
        const kind = layer[y * w ..][0..w];
        var x: usize = 0;
        while (x < w) {
            if (row[x] != FAR) {
                x += 1;
                continue;
            }
            var end = x;
            while (end < w and row[end] == FAR) end += 1;
            const left: f32 = if (x > 0) row[x - 1] else 0;
            const right: f32 = if (end < w) row[end] else 0;
            const from = if (left >= right and x > 0) x - 1 else @min(end, w - 1);
            const z = @max(left, right);
            const which = kind[from];
            @memset(row[x..end], if (z > 0) z else 8.0);
            @memset(kind[x..end], which);
            x = end;
        }
    }
}

/// With each pixel's depth, retraces the path back to the photo and stores the address in 1/256 of a texel.
fn gather(c: *const cam.Camera, w: usize, h: usize) u32 {
    const inv = 1.0 / c.focal;
    const cx = @as(f32, @floatFromInt(w)) * 0.5;
    const cy = @as(f32, @floatFromInt(h)) * 0.5;
    var uncovered: u32 = 0;
    for (0..h) |y| {
        const ny = (cy - @as(f32, @floatFromInt(y)) - 0.5) * inv;
        var nx = (V{ 0.5, 1.5, 2.5, 3.5 } - s(cx)) * s(inv);
        var x: usize = 0;
        while (x < w) : (x += 4) {
            const at = y * w + x;
            const z: V = nearest[at..][0..4].*;
            const wx = s(c.eye.x) + (s(c.right.x) * nx + s(c.up.x * ny - c.back.x)) * z;
            const wy = s(c.eye.y) + (s(c.right.y) * nx + s(c.up.y * ny - c.back.y)) * z;
            const wz = s(c.eye.z) + (s(c.right.z) * nx + s(c.up.z * ny - c.back.z)) * z;
            const p = s(1) / upper(-wz, s(0.05));
            const u = wx * p * s(1.0 / cam.LENS_X) + s(0.5);
            const v = s(0.5) - wy * p * s(1.0 / cam.LENS_Y);
            const tx = lower(upper(u * s(TEX_W) - s(0.5), s(0)), s(TEX_W - 1.004));
            const ty = lower(upper(v * s(TEX_H) - s(0.5), s(0)), s(TEX_H - 1.004));
            from_x[at..][0..4].* = @as(I, @intFromFloat(tx * s(256)));
            from_y[at..][0..4].* = @as(I, @intFromFloat(ty * s(256)));
            nx += s(4 * inv);
        }
        for (y * w..y * w + w) |at| {
            if (layer[at] == 0) continue;
            // The back layer has a different resolution.
            from_x[at] = @min(@divTrunc(from_x[at] * 3, 5), (DEPTH_W - 1) * 256 - 1);
            from_y[at] = @min(@divTrunc(from_y[at] * 3, 5), (DEPTH_H - 1) * 256 - 1);
            uncovered += 1;
        }
    }
    return uncovered;
}

/// Reads the colors (bilinear) at the addresses from the last `warp_map`.
pub export fn warp_shade(width: u32, height: u32) void {
    const total = @as(usize, width) * height;
    if (total > MAX_PIXELS) return;
    for (0..total) |at| {
        pixels[at] = if (layer[at] == 0)
            sample(&front, TEX_W, from_x[at], from_y[at])
        else
            sample(&behind, DEPTH_W, from_x[at], from_y[at]);
    }
    soften(width, height);
}

inline fn sample(tex: []const u32, comptime stride: usize, x: i32, y: i32) u32 {
    const U = @Vector(8, u16);
    const at = @as(usize, @intCast(y >> 8)) * stride + @as(usize, @intCast(x >> 8));
    const top: U = @as(@Vector(8, u8), @bitCast(tex[at..][0..2].*));
    const low: U = @as(@Vector(8, u8), @bitCast(tex[at + stride ..][0..2].*));
    const fy: u16 = @intCast(y & 255);
    const fx: u16 = @intCast(x & 255);
    const rows = (top * @as(U, @splat(256 - fy)) + low * @as(U, @splat(fy))) >> @splat(8);
    const l = @shuffle(u16, rows, undefined, [4]i32{ 0, 1, 2, 3 });
    const r = @shuffle(u16, rows, undefined, [4]i32{ 4, 5, 6, 7 });
    const mix = (l * @as(@Vector(4, u16), @splat(256 - fx)) + r * @as(@Vector(4, u16), @splat(fx))) >> @splat(8);
    return @as(u32, @bitCast(@as(@Vector(4, u8), @intCast(mix)))) | 0xff00_0000;
}

/// Removes jagged edges only where depth has a step: averages with the row and column neighbors.
fn soften(w: usize, h: usize) void {
    for (1..h - 1) |y| {
        var x: usize = 1;
        while (x < w - 1) : (x += 1) {
            const at = y * w + x;
            const z = nearest[at];
            const step = @max(@abs(nearest[at + 1] - z), @abs(nearest[at + w] - z));
            if (step < z * 0.06) continue;
            const a = average(pixels[at], pixels[at + 1]);
            const b = average(pixels[at + w], pixels[at - 1]);
            pixels[at] = average(average(a, b), pixels[at]);
        }
    }
}

/// Averages two RGBA8 values without unpacking.
inline fn average(a: u32, b: u32) u32 {
    return (a & b) + (((a ^ b) >> 1) & 0x7f7f7f7f);
}

fn testScene() void {
    frame = cam.photoFrame();
    for (0..TEX_H) |y| for (0..TEX_W) |x| {
        const c: u32 = @intCast(0xff000000 | (x * 255 / TEX_W) | ((y * 255 / TEX_H) << 8));
        photo[y * TEX_W + x] = c;
        painted[y * TEX_W + x] = 0xff404040;
    };
    depth[0] = @splat(5);
    depth[1] = @splat(9);
    behind = @splat(0xff0000ff);
    _ = warp_commit();
    warp_paint(0);
}

test "photo camera gives the photo back" {
    testScene();
    try std.testing.expectEqual(@as(u32, 0), warp_map(960, 540));
    warp_shade(960, 540);
    for ([_][2]usize{ .{ 100, 60 }, .{ 480, 270 }, .{ 900, 500 } }) |p| {
        const c = pixels[p[1] * 960 + p[0]];
        try std.testing.expectApproxEqAbs(@as(f32, @floatFromInt(p[0] * 255 / 960)), @as(f32, @floatFromInt(c & 255)), 2);
        try std.testing.expectApproxEqAbs(@as(f32, @floatFromInt(p[1] * 255 / 540)), @as(f32, @floatFromInt((c >> 8) & 255)), 2);
    }
}

test "stepping aside uncovers the layer behind a near object" {
    testScene();
    for (0..DEPTH_H) |y| for (400..560) |x| {
        depth[0][y * DEPTH_W + x] = 2;
    };
    try std.testing.expect(warp_commit() > 0);
    try std.testing.expectEqual(@as(u32, 0), warp_map(960, 540));
    frame[32] = 0.4;
    frame[36] = 0.4;
    const uncovered = warp_map(960, 540);
    // 0.4 m wide at 2 m and at 5 m separates the edges by about 102 px; only part of that goes past the back layer.
    try std.testing.expect(uncovered > 540 * 20);
    warp_shade(960, 540);
    var red: usize = 0;
    for (pixels[270 * 960 ..][0..960]) |c| {
        if (c == 0xff0000ff) red += 1;
    }
    try std.testing.expect(red > 20);
}

test "water moves only the cells the video changed, and goes back" {
    testScene();
    video_first = @splat(0xff505050);
    video_now = @splat(0xff505050);
    const cell = 400 * VIDEO_W + 300;
    video_now[cell] = 0xff808080;
    try std.testing.expectEqual(@as(u32, 1), warp_video());
    const at = 800 * TEX_W + 600;
    try std.testing.expect((front[at] & 255) > (still[at] & 255));
    try std.testing.expectEqual(still[at + 2], front[at + 2]);
    video_now[cell] = 0xff505050;
    _ = warp_video();
    try std.testing.expectEqual(still[at], front[at]);
}
