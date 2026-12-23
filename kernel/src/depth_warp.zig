const std = @import("std");
const cam = @import("cpu_camera.zig");

/// 2.5D parallax: the hall photo seen from another camera, using a depth map.
///
/// Two passes. `warp_map` runs only when the camera moves: it projects each photo point onto the new screen and keeps the nearest
/// one, and finds which spot of the photo each pixel comes from. `warp_shade` reads the colors at those spots, and also runs when only the water
/// changed. A still camera costs only the second pass.
///
/// The scene has two layers, split offline in scripts/cpu-lab. The front carries the opacity of the brushstroke along every
/// outline, so an object ends in a soft edge and not in a step of pixels. When it moves out of place, the back layer shows
/// what was behind it.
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
var behind: [TEX_W * TEX_H]u32 align(16) = undefined;
/// Opacity of the near layer at each texel: 255 inside, fading along the edge of the brushstroke.
var matte: [TEX_W * TEX_H]u8 = undefined;
/// What each point of the depth map is: 0 empty, 1 solid, 2 see-through edge (scripts/cpu-lab/layers.ts, sortPoints).
var points: [DEPTH_W * DEPTH_H]u8 = undefined;
/// Distance in front of the photo camera, in meters: front and back layers.
var depth: [2][DEPTH_W * DEPTH_H]f32 align(16) = undefined;
/// Back-layer points that may show up: only the neighbors of a depth step.
var hidden: [DEPTH_W * DEPTH_H]u32 = undefined;
var hidden_count: usize = 0;
/// Both lists keep the points of even rows and columns first: a small screen draws only those.
var hidden_even: usize = 0;
var edge_even: usize = 0;
/// Points on a see-through edge. They are drawn over the finished picture, never into it.
var edge: [DEPTH_W * DEPTH_H]u32 = undefined;
var edge_count: usize = 0;
/// Depth of the solid part of the near layer. Points that are not solid get a negative depth and fall behind the camera.
var solid_depth: [DEPTH_W * DEPTH_H]f32 align(16) = undefined;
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
/// Pixels where two surfaces meet, the only places `clean` looks at.
var seam: [MAX_PIXELS]u32 = undefined;
var seam_count: usize = 0;
/// The see-through edge in front of each pixel: its depth (FAR when there is none) and where it comes from.
var edge_near: [MAX_PIXELS]f32 align(16) = undefined;
var edge_x: [MAX_PIXELS]i32 align(16) = undefined;
var edge_y: [MAX_PIXELS]i32 align(16) = undefined;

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
pub export fn warp_matte_ptr() [*]u8 {
    return &matte;
}
pub export fn warp_points_ptr() [*]u8 {
    return &points;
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
            reach[at] = if (far > z * 1.1 and 1 / z - 1 / far > 0.004) @min((1 / z - 1 / far) * shift + 2, 90) else 0;
        }
    }
    for (0..DEPTH_H) |y| spread(y * DEPTH_W, 1, DEPTH_W);
    for (0..DEPTH_W) |x| spread(x, DEPTH_W, DEPTH_H);
    hidden_count = 0;
    // By pointer: by value, the 2 MB would go onto the Wasm stack.
    for (&reach, 0..) |r, at| {
        // On the far side of a step the back layer is only filling. Its depth hugs the front one there, and the points would
        // win over the real surface by rounding, as loose dots along the outline.
        const own = depth[0][at];
        const back = depth[1][at];
        if (r <= 0 or back < own * 1.1 or 1 / own - 1 / back < 0.003) continue;
        hidden[hidden_count] = @intCast(at);
        hidden_count += 1;
    }
    hidden_even = evenFirst(hidden[0..hidden_count]);
    sortEdges();
    edge_even = evenFirst(edge[0..edge_count]);
    return @intCast(hidden_count);
}

/// Moves the points with even row and column to the start of the list, and returns how many there are.
fn evenFirst(list: []u32) usize {
    var even: usize = 0;
    for (list, 0..) |at, i| {
        if ((at % DEPTH_W) % 2 != 0 or (at / DEPTH_W) % 2 != 0) continue;
        list[i] = list[even];
        list[even] = at;
        even += 1;
    }
    return even;
}

/// Splits the near layer in solid, edge and empty points, as sorted offline.
fn sortEdges() void {
    edge_count = 0;
    for (&points, 0..) |kind, at| {
        solid_depth[at] = if (kind == 1) depth[0][at] else -5;
        if (kind != 2) continue;
        edge[edge_count] = @intCast(at);
        edge_count += 1;
    }
    // The matte travels in the alpha byte of both pictures, so sampling a color brings its opacity along.
    for (&photo, &painted, &matte) |*a, *b, m| {
        const alpha = @as(u32, m) << 24;
        a.* = (a.* & 0xff_ffff) | alpha;
        b.* = (b.* & 0xff_ffff) | alpha;
    }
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
            // The brushstroke does not sit exactly on the video's detail, so the sum can overshoot into black or white. The
            // result stays between the still color and the one in the video.
            const seen = unpack(now);
            const add = @divTrunc(@min(@max(diff, n(-71)), n(71)) * n(w), n(256));
            const base = (y * 2) * TEX_W + x * 2;
            inline for (.{ 0, 1, TEX_W, TEX_W + 1 }) |o| {
                const calm = unpack(still[base + o]);
                const c: B = @min(@max(calm + add, @min(calm, seen)), @max(calm, seen));
                front[base + o] = (pack(c) & 0xff_ffff) | (still[base + o] & 0xff00_0000);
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
    const coarse = Scatter.init(&c, w, h).step == 2;
    scatterList(&c, w, h, hidden[0..if (coarse) hidden_even else hidden_count], 1);
    closeCracks(w, h);
    fillHoles(w, h);
    @memset(edge_near[0 .. w * h], FAR);
    scatterList(&c, w, h, edge[0..if (coarse) edge_even else edge_count], 2);
    gatherEdges(&c, w, h);
    findSeams(w, h);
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
        const step: usize = if (pitch < 1.0) 2 else 1;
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
        const row = solid_depth[y * DEPTH_W ..][0..DEPTH_W];
        var px = skip + s(0.5);
        var x: usize = 0;
        while (x < DEPTH_W) : (x += 4 * sc.step) {
            const z: V = if (sc.step == 1) row[x..][0..4].* else .{ row[x], row[x + 2], row[x + 4], row[x + 6] };
            plot(sc.project(px, py, z), w, h, 0);
            px += s(4) * s(@floatFromInt(sc.step));
        }
    }
}

/// Projects a list of points: the back layer into the picture, or the see-through edges into their own buffer.
fn scatterList(c: *const cam.Camera, w: usize, h: usize, list: []const u32, comptime which: u8) void {
    const sc = Scatter.init(c, w, h);
    const z_from = if (which == 1) &depth[1] else &depth[0];
    var i: usize = 0;
    while (i < list.len) : (i += 4) {
        var px: V = undefined;
        var py: V = undefined;
        var z: V = undefined;
        inline for (0..4) |k| {
            // The tail of the list repeats its last point.
            const at = list[@min(i + k, list.len - 1)];
            px[k] = @as(f32, @floatFromInt(at % DEPTH_W)) + 0.5;
            py[k] = @as(f32, @floatFromInt(at / DEPTH_W)) + 0.5;
            z[k] = z_from[at];
        }
        plot(sc.project(px, py, z), w, h, which);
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
                    if (which == 2) {
                        // An edge only counts in front of something farther. Over its own object, the solid part wins.
                        if (z < edge_near[at] and z < nearest[at] * 0.96) edge_near[at] = z;
                    } else if (z < nearest[at]) {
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
            const end = y * w + w - 1;
            var next = y * w + 1;
            while (next < end) {
                // Most of the picture is solid: four pixels at a time go by in one test.
                if (next + 4 <= end and allSolid(next)) {
                    next += 4;
                    continue;
                }
                const at = next;
                next += 1;
                if (solid(at)) continue;
                var near: u32 = 0;
                var z: f32 = 0;
                var least: f32 = FAR;
                inline for (.{ at - w - 1, at - w, at - w + 1, at - 1, at + 1, at + w - 1, at + w, at + w + 1 }) |k| {
                    if (solid(k)) {
                        near += 1;
                        z = @max(z, nearest[k]);
                        least = @min(least, nearest[k]);
                    }
                }
                if (near < 5 or z > least * 1.08) continue;
                nearest[at] = z;
                layer[at] = 0;
            }
        }
    }
}

inline fn allSolid(at: usize) bool {
    const z: V = nearest[at..][0..4].*;
    const kinds: u32 = @bitCast(layer[at..][0..4].*);
    return kinds == 0 and @reduce(.And, z < s(FAR));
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
            const z = @max(left, right);
            @memset(row[x..end], if (z > 0) z else 8.0);
            @memset(kind[x..end], 1);
            x = end;
        }
    }
}

fn findSeams(w: usize, h: usize) void {
    seam_count = 0;
    for (1..h - 1) |y| {
        for (y * w + 1..y * w + w - 1) |at| {
            const z = nearest[at];
            var meets = false;
            inline for (.{ at - 1, at + 1, at - w, at + w }) |k| {
                meets = meets or layer[k] != layer[at] or @abs(nearest[k] - z) > z * 0.05 or (edge_near[k] == FAR) != (edge_near[at] == FAR);
            }
            if (!meets) continue;
            seam[seam_count] = @intCast(at);
            seam_count += 1;
        }
    }
}

/// Takes loose pixels off the seams. Where two surfaces meet, rounding leaves dots of the wrong one; a pixel that looks like at
/// most three of its eight neighbors gets the median of them.
fn clean(w: usize) void {
    for (seam[0..seam_count]) |at| {
        const around = [8]u32{ at - @as(u32, @intCast(w)) - 1, at - @as(u32, @intCast(w)), at - @as(u32, @intCast(w)) + 1, at - 1, at + 1, at + @as(u32, @intCast(w)) - 1, at + @as(u32, @intCast(w)), at + @as(u32, @intCast(w)) + 1 };
        const own = luma(pixels[at]);
        var colors: [8]u32 = undefined;
        var alike: u32 = 0;
        for (around, &colors) |k, *c| {
            c.* = pixels[k];
            if (@abs(luma(c.*) - own) < 22) alike += 1;
        }
        if (alike > 3) continue;
        // Insertion sort by brightness: eight items, and only for the few pixels that got here.
        for (1..8) |i| {
            const c = colors[i];
            var j = i;
            while (j > 0 and luma(colors[j - 1]) > luma(c)) : (j -= 1) colors[j] = colors[j - 1];
            colors[j] = c;
        }
        pixels[at] = colors[4];
    }
}

inline fn luma(c: u32) i32 {
    return @intCast(((c & 255) * 77 + ((c >> 8) & 255) * 150 + ((c >> 16) & 255) * 29) >> 8);
}

/// Same walk back to the photo as `gather`, only for the pixels that have a see-through edge in front.
fn gatherEdges(c: *const cam.Camera, w: usize, h: usize) void {
    const inv = 1.0 / c.focal;
    const cx = @as(f32, @floatFromInt(w)) * 0.5;
    const cy = @as(f32, @floatFromInt(h)) * 0.5;
    for (0..h) |y| {
        const ny = (cy - @as(f32, @floatFromInt(y)) - 0.5) * inv;
        var next: usize = 0;
        while (next < w) {
            const x = next;
            const at = y * w + x;
            if (x + 4 <= w and @reduce(.And, @as(V, edge_near[at..][0..4].*) == s(FAR))) {
                next += 4;
                continue;
            }
            next += 1;
            const z = edge_near[at];
            if (z == FAR) continue;
            const nx = (@as(f32, @floatFromInt(x)) + 0.5 - cx) * inv;
            const wx = c.eye.x + (c.right.x * nx + c.up.x * ny - c.back.x) * z;
            const wy = c.eye.y + (c.right.y * nx + c.up.y * ny - c.back.y) * z;
            const wz = c.eye.z + (c.right.z * nx + c.up.z * ny - c.back.z) * z;
            const p = 1 / @max(-wz, 0.05);
            const tx = @min(@max((wx * p / cam.LENS_X + 0.5) * TEX_W - 0.5, 0), TEX_W - 1.004);
            const ty = @min(@max((0.5 - wy * p / cam.LENS_Y) * TEX_H - 0.5, 0), TEX_H - 1.004);
            edge_x[at] = @intFromFloat(tx * 256);
            edge_y[at] = @intFromFloat(ty * 256);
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
        const base = if (layer[at] == 0)
            sample(&front, TEX_W, from_x[at], from_y[at])
        else
            sample(&behind, TEX_W, from_x[at], from_y[at]);
        pixels[at] = (if (edge_near[at] == FAR) base else over(sample(&front, TEX_W, edge_x[at], edge_y[at]), base)) | 0xff00_0000;
    }
    clean(width);
}

/// Lays an edge color over what is behind it, by the opacity in its alpha byte.
inline fn over(top: u32, base: u32) u32 {
    const U = @Vector(4, u16);
    const a: u16 = @intCast(top >> 24);
    const t: U = @as(@Vector(4, u8), @bitCast(top));
    const b: U = @as(@Vector(4, u8), @bitCast(base));
    return @bitCast(@as(@Vector(4, u8), @intCast((t * @as(U, @splat(a)) + b * @as(U, @splat(255 - a))) / @as(U, @splat(255)))));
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
    return @as(u32, @bitCast(@as(@Vector(4, u8), @intCast(mix))));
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
    matte = @splat(255);
    points = @splat(1);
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

test "a half-transparent edge blends the object with what is behind it" {
    testScene();
    for (0..DEPTH_H) |y| for (400..560) |x| {
        depth[0][y * DEPTH_W + x] = 2;
    };
    // A half-open strip along the right side of the object.
    for (0..TEX_H) |y| for (900..930) |x| {
        matte[y * TEX_W + x] = 128;
    };
    for (0..DEPTH_H) |y| for (538..560) |x| {
        points[y * DEPTH_W + x] = 2;
    };
    photo = @splat(0xff000000);
    _ = warp_commit();
    warp_paint(0);
    frame[32] = 0.4;
    frame[36] = 0.4;
    _ = warp_map(960, 540);
    warp_shade(960, 540);
    var half: usize = 0;
    for (pixels[270 * 960 ..][0..960]) |c| {
        if ((c & 255) > 110 and (c & 255) < 145) half += 1;
    }
    try std.testing.expect(half >= 10);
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
