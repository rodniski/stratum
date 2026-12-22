const std = @import("std");
const m = @import("math.zig");
const sp = @import("spring.zig");

/// Dirty flags returned by `stratum_step` so JS wakes only affected layers.
pub const DIRTY_CAMERA: u32 = 1 << 0;
pub const DIRTY_DOM: u32 = 1 << 1;
pub const DIRTY_STOP: u32 = 1 << 2;
pub const DIRTY_SPRINGS: u32 = 1 << 3;

pub const Pose = struct {
    pos: m.Vec3,
    target: m.Vec3,
    /// Zoom factor relative to SHARP coverFov (1.0 = full hall).
    zoom: f32,
};

/// Real 3D physical steps inside the Castalia stone hall (SHARP metric space):
/// Foreground tables, olive trees, stepped water pool, and distant sea shift with real parallax.
const SPLAT_POSES = [4]Pose{
    // 0 · Arrival: standing at the threshold looking down the stepped water pool to the sea
    .{ .pos = m.Vec3.init(0.0, 0.02, 0.05), .target = m.Vec3.init(0.0, -0.04, -10.0), .zoom = 1.04 },
    // 1 · Designs: stepping forward-left toward the wooden drafting table & models
    .{ .pos = m.Vec3.init(-0.42, -0.11, -0.58), .target = m.Vec3.init(-2.45, -1.18, -10.0), .zoom = 1.48 },
    // 2 · Writing: stepping forward-right & lifting gaze to the double-height library balconies
    .{ .pos = m.Vec3.init(0.38, 0.14, -0.55), .target = m.Vec3.init(2.35, 1.05, -10.0), .zoom = 1.50 },
    // 3 · Meditations: stepping toward the leather armchair and open window to the Aegean sea
    .{ .pos = m.Vec3.init(0.46, -0.14, -0.62), .target = m.Vec3.init(2.75, -1.10, -10.0), .zoom = 1.62 },
};

/// 256-byte, 16-byte-aligned uniform block shared ZERO-COPY between Zig Wasm,
/// WebGPU (`queue.writeBuffer` straight from Wasm linear memory) and TS DOM sync.
pub const FrameUniforms = extern struct {
    view_proj: [16]f32, // offset 0
    inv_view_proj: [16]f32, // offset 64
    camera_pos: [4]f32, // offset 128 (xyz, fov_rad)
    camera_target: [4]f32, // offset 144 (xyz, aspect)
    pointer: [4]f32, // offset 160 (ndc_x, ndc_y, smooth_x, smooth_y)
    pointer_world: [4]f32, // offset 176 (world_x, world_y, world_z, speed)
    time_params: [4]f32, // offset 192 (time, dt, scroll_progress, reserved)
    scene_params: [4]f32, // offset 208 (active_stop, prev_stop, transition_t, reduced_motion)
    dom_sync: [8]f32, // offset 224
};

comptime {
    if (@sizeOf(FrameUniforms) != 256) {
        @compileError("FrameUniforms must remain exactly 256 bytes for WebGPU alignment");
    }
}

const MAX_SPRINGS = 64;

// SHARP 30mm equivalent horizontal/vertical FOV for the 2000x1125 (16:9) hall image
const PHOTO_FOV_H_DEG: f32 = 58.7155;
const PHOTO_FOV_V_DEG: f32 = 35.4893;

fn coverFovDeg(aspect: f32) f32 {
    const safe_aspect = @max(aspect, 0.25);
    const half_h = PHOTO_FOV_H_DEG * (std.math.pi / 360.0);
    const from_width = std.math.atan(@tan(half_h) / safe_aspect) * (360.0 / std.math.pi);
    return @min(PHOTO_FOV_V_DEG, from_width);
}

const EngineState = struct {
    width: f32 = 1280.0,
    height: f32 = 720.0,
    time: f32 = 0.0,
    tick_count: f32 = 0.0,
    reduced_motion: bool = false,

    // Navigation & continuous journey (0.0 .. 3.0)
    journey_spring: sp.Spring = sp.Spring.init(0.0, 52.0, 14.8),
    active_stop: u32 = 0,
    prev_stop: u32 = 0,
    stop_transition: f32 = 1.0,

    // Camera rig springs
    cam_pos: sp.Spring3 = sp.Spring3.init(SPLAT_POSES[0].pos, 42.0, 13.2),
    cam_target: sp.Spring3 = sp.Spring3.init(SPLAT_POSES[0].target, 48.0, 14.2),
    cam_zoom: sp.Spring = sp.Spring.init(SPLAT_POSES[0].zoom, 46.0, 13.8),

    // Pointer in NDC [-1, 1]
    raw_ptr_x: f32 = 0.0,
    raw_ptr_y: f32 = 0.0,
    ptr_x: sp.Spring = sp.Spring.init(0.0, 75.0, 17.5),
    ptr_y: sp.Spring = sp.Spring.init(0.0, 75.0, 17.5),
    prev_world: m.Vec3 = m.Vec3.init(0, 0, -4),

    // User-addressable spring channels for .rdnk components
    springs: [MAX_SPRINGS]sp.Spring = @splat(sp.Spring.init(0.0, 160.0, 24.0)),

    uniforms: FrameUniforms = std.mem.zeroes(FrameUniforms),
};

var engine: EngineState = .{};

fn samplePose(journey: f32) Pose {
    const clamped = m.clamp(journey, 0.0, 3.0);
    const idx_f = @floor(clamped);
    const idx: usize = @intFromFloat(idx_f);
    const next_idx: usize = @min(idx + 1, 3);
    const local_t = m.dolly(clamped - idx_f);
    const a = SPLAT_POSES[idx];
    const b = SPLAT_POSES[next_idx];
    return .{
        .pos = m.Vec3.lerp(a.pos, b.pos, local_t),
        .target = m.Vec3.lerp(a.target, b.target, local_t),
        .zoom = a.zoom + (b.zoom - a.zoom) * local_t,
    };
}

fn recomputeMatrices(dt: f32) void {
    const aspect = if (engine.height > 1.0) engine.width / engine.height else 1.777;
    const base_pos = engine.cam_pos.value();
    const base_target = engine.cam_target.value();
    const sway_scale: f32 = if (engine.reduced_motion) 0.0 else 1.0;

    // Tactile 3D head-tracking parallax inside the hall (foreground shifts cleanly against the sea)
    const sway_x = engine.ptr_x.value * 0.22 * sway_scale;
    const sway_y = engine.ptr_y.value * 0.12 * sway_scale;
    const eye = m.Vec3.init(base_pos.x + sway_x, base_pos.y + sway_y, base_pos.z);

    const zoom_raw = @max(engine.cam_zoom.value, 1.0);
    const zoom = if (aspect < 1.0) 1.0 + (zoom_raw - 1.0) * 0.45 else zoom_raw;
    const fov_deg = m.clamp(coverFovDeg(aspect) / zoom, 14.0, 50.0);
    const fov_rad = fov_deg * (std.math.pi / 180.0);

    const view = m.lookAt(eye, base_target, m.Vec3.init(0.0, 1.0, 0.0));
    const proj = m.perspectiveWebGPU(fov_rad, aspect, 0.05, 2000.0);
    const vp = m.mul(proj, view);
    const inv_vp = m.invert(vp);

    // Project pointer ray to mid-hall focal depth for 3D particle & neural field interaction
    const near_pt = m.unproject(inv_vp, engine.ptr_x.value, engine.ptr_y.value, 0.0);
    const far_pt = m.unproject(inv_vp, engine.ptr_x.value, engine.ptr_y.value, 1.0);
    const dir = m.Vec3.normalize(m.Vec3.sub(far_pt, near_pt));
    const world_pt = m.Vec3.add(eye, m.Vec3.scale(dir, 4.2));

    const world_delta = m.Vec3.sub(world_pt, engine.prev_world);
    const speed = if (dt > 1e-4) m.clamp(m.Vec3.len(world_delta) / dt, 0.0, 40.0) else 0.0;
    engine.prev_world = world_pt;

    engine.uniforms.view_proj = vp;
    engine.uniforms.inv_view_proj = inv_vp;
    engine.uniforms.camera_pos = .{ eye.x, eye.y, eye.z, fov_rad };
    engine.uniforms.camera_target = .{ base_target.x, base_target.y, base_target.z, aspect };
    engine.uniforms.pointer = .{ engine.raw_ptr_x, engine.raw_ptr_y, engine.ptr_x.value, engine.ptr_y.value };
    engine.uniforms.pointer_world = .{ world_pt.x, world_pt.y, world_pt.z, speed };
    engine.uniforms.time_params = .{ engine.time, dt, engine.journey_spring.value, 0.0 };
    engine.uniforms.scene_params = .{
        @floatFromInt(engine.active_stop),
        @floatFromInt(engine.prev_stop),
        engine.stop_transition,
        if (engine.reduced_motion) 1.0 else 0.0,
    };
    engine.uniforms.dom_sync = .{
        sway_x,
        sway_y,
        engine.cam_pos.energy() + @abs(engine.journey_spring.velocity),
        engine.journey_spring.velocity,
        @floatFromInt(engine.active_stop),
        m.clamp(speed * 0.1, 0.0, 1.0),
        engine.tick_count,
        0.0,
    };
}

pub export fn stratum_init(width: f32, height: f32) void {
    engine = .{};
    engine.width = if (width > 1.0) width else 1280.0;
    engine.height = if (height > 1.0) height else 720.0;
    recomputeMatrices(0.016);
}

pub export fn stratum_resize(width: f32, height: f32) void {
    engine.width = if (width > 1.0) width else 1280.0;
    engine.height = if (height > 1.0) height else 720.0;
    recomputeMatrices(0.0);
}

pub export fn stratum_set_pointer(ndc_x: f32, ndc_y: f32) void {
    engine.raw_ptr_x = m.clamp(ndc_x, -1.0, 1.0);
    engine.raw_ptr_y = m.clamp(ndc_y, -1.0, 1.0);
    engine.ptr_x.target = engine.raw_ptr_x;
    engine.ptr_y.target = engine.raw_ptr_y;
}

pub export fn stratum_set_scroll(progress: f32) void {
    const clamped = m.clamp(progress, 0.0, 3.0);
    engine.journey_spring.target = clamped;
    if (engine.reduced_motion) {
        engine.journey_spring.snap(clamped);
    }
    const nearest: u32 = @intFromFloat(@round(clamped));
    if (nearest != engine.active_stop) {
        engine.prev_stop = engine.active_stop;
        engine.active_stop = nearest;
        engine.stop_transition = 0.0;
    }
}

pub export fn stratum_set_stop(stop_index: u32, immediate: u32) void {
    const safe: u32 = @min(stop_index, 3);
    if (safe != engine.active_stop) {
        engine.prev_stop = engine.active_stop;
        engine.active_stop = safe;
        engine.stop_transition = 0.0;
    }
    const target_f: f32 = @floatFromInt(safe);
    engine.journey_spring.target = target_f;
    if (immediate != 0 or engine.reduced_motion) {
        engine.journey_spring.snap(target_f);
        const pose = SPLAT_POSES[safe];
        engine.cam_pos.snap(pose.pos);
        engine.cam_target.snap(pose.target);
        engine.cam_zoom.snap(pose.zoom);
        engine.stop_transition = 1.0;
    }
}

pub export fn stratum_set_reduced_motion(enabled: u32) void {
    engine.reduced_motion = enabled != 0;
}

pub export fn stratum_step(dt_raw: f32) u32 {
    const dt = m.clamp(dt_raw, 0.0001, 0.05);
    engine.time += dt;
    engine.tick_count += 1.0;

    var dirty: u32 = DIRTY_CAMERA;

    if (engine.journey_spring.step(dt)) {
        dirty |= DIRTY_DOM;
    }
    if (engine.stop_transition < 1.0) {
        engine.stop_transition = @min(1.0, engine.stop_transition + dt * 1.4);
        dirty |= DIRTY_STOP | DIRTY_DOM;
    }

    const desired = samplePose(engine.journey_spring.value);
    engine.cam_pos.setTarget(desired.pos);
    engine.cam_target.setTarget(desired.target);
    engine.cam_zoom.target = desired.zoom;

    if (engine.cam_pos.step(dt)) dirty |= DIRTY_CAMERA;
    if (engine.cam_target.step(dt)) dirty |= DIRTY_CAMERA;
    if (engine.cam_zoom.step(dt)) dirty |= DIRTY_CAMERA;

    const px = engine.ptr_x.step(dt);
    const py = engine.ptr_y.step(dt);
    if (px or py) dirty |= DIRTY_DOM;

    var springs_moved = false;
    for (&engine.springs) |*s| {
        if (s.step(dt)) springs_moved = true;
    }
    if (springs_moved) dirty |= DIRTY_SPRINGS | DIRTY_DOM;

    recomputeMatrices(dt);
    return dirty;
}

pub export fn stratum_frame_ptr() [*]const f32 {
    return @ptrCast(&engine.uniforms);
}

pub export fn stratum_frame_len_bytes() usize {
    return @sizeOf(FrameUniforms);
}

pub export fn stratum_spring_config(id: u32, stiffness: f32, damping: f32) void {
    if (id >= MAX_SPRINGS) return;
    engine.springs[id].stiffness = m.clamp(stiffness, 1.0, 2000.0);
    engine.springs[id].damping = m.clamp(damping, 0.5, 400.0);
}

pub export fn stratum_spring_target(id: u32, target: f32) void {
    if (id >= MAX_SPRINGS) return;
    engine.springs[id].target = target;
    if (engine.reduced_motion) engine.springs[id].snap(target);
}

pub export fn stratum_spring_value(id: u32) f32 {
    if (id >= MAX_SPRINGS) return 0.0;
    return engine.springs[id].value;
}

pub export fn stratum_verify_invariants() u32 {
    if (!m.matIsFinite(engine.uniforms.view_proj)) return 0;
    if (!m.matIsFinite(engine.uniforms.inv_view_proj)) return 0;
    if (engine.active_stop >= 4) return 0;
    if (!engine.cam_pos.value().isFinite()) return 0;
    return 1;
}

test "kernel steps smoothly between hall wings with valid invariants" {
    stratum_init(1440, 900);
    try std.testing.expectEqual(@as(u32, 1), stratum_verify_invariants());
    stratum_set_stop(1, 0);
    var i: usize = 0;
    while (i < 160) : (i += 1) {
        _ = stratum_step(1.0 / 60.0);
    }
    try std.testing.expectEqual(@as(u32, 1), stratum_verify_invariants());
    try std.testing.expectApproxEqAbs(SPLAT_POSES[1].pos.x, engine.cam_pos.value().x, 0.1);
}
