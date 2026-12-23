const std = @import("std");
const m = @import("math.zig");

/// The kernel camera, read from the 256-byte block (`FrameUniforms`), for the CPU rasterizers.
/// Conventions match splat-pass.ts: x to the right, y up, -z forward.
pub const Camera = struct {
    eye: m.Vec3,
    /// Rows of the view rotation: right, up and back.
    right: m.Vec3,
    up: m.Vec3,
    back: m.Vec3,
    /// Focal length in pixels of the internal image.
    focal: f32,

    pub fn fromFrame(frame: *const [64]f32, height: f32) Camera {
        const eye = m.Vec3.init(frame[32], frame[33], frame[34]);
        const target = m.Vec3.init(frame[36], frame[37], frame[38]);
        const back = m.Vec3.normalize(m.Vec3.sub(eye, target));
        const right = m.Vec3.normalize(m.Vec3.cross(m.Vec3.init(0, 1, 0), back));
        return .{
            .eye = eye,
            .right = right,
            .up = m.Vec3.cross(back, right),
            .back = back,
            .focal = height * 0.5 / @tan(frame[35] * 0.5),
        };
    }
};

/// Photo lens (30 mm equivalent on 2000×1125): frame width and height at 1 m from the camera.
pub const LENS_X: f32 = 1.2570041;
pub const LENS_Y: f32 = 0.7070648;

/// A test frame: camera at the origin, looking down -z, with the photo lens.
pub fn photoFrame() [64]f32 {
    var frame: [64]f32 = @splat(0);
    frame[35] = 2.0 * std.math.atan(LENS_Y * 0.5);
    frame[38] = -10.0;
    return frame;
}

test "camera at the origin looks down -z with the photo lens" {
    const frame = photoFrame();
    const cam = Camera.fromFrame(&frame, 540);
    try std.testing.expectApproxEqAbs(@as(f32, 1.0), cam.right.x, 1e-5);
    try std.testing.expectApproxEqAbs(@as(f32, 1.0), cam.up.y, 1e-5);
    try std.testing.expectApproxEqAbs(@as(f32, 1.0), cam.back.z, 1e-5);
    try std.testing.expectApproxEqAbs(@as(f32, 540.0) / LENS_Y, cam.focal, 0.1);
}
