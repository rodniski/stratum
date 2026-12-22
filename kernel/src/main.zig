const std = @import("std");
const m = @import("math.zig");
const sp = @import("spring.zig");

/// Dirty flags returned by `stratum_step` so JS wakes only affected layers.
pub const DIRTY_CAMERA: u32 = 1 << 0;
pub const DIRTY_DOM: u32 = 1 << 1;
pub const DIRTY_STOP: u32 = 1 << 2;
pub const DIRTY_SPRINGS: u32 = 1 << 3;

/// Scene modes:
/// 0 = Native WebGPU 3D Gaussian Splat Hall (real depth inside SHARP metric space)
/// 1 = 100% Procedural WebGPU Raymarched Hall (full 3D interior travel)
pub const MODE_SPLAT: u32 = 0;
pub const MODE_PROCEDURAL: u32 = 1;

pub const Pose = struct {
    pos: m.Vec3,
    target: m.Vec3,
    /// In splat mode: zoom factor relative to SHARP coverFov (1.0 = full hall).
    /// In procedural mode: vertical FOV in degrees.
    fov_or_zoom: f32,
};

/// Mode 0 (Splat Hall): true 3D physical steps inside the stone hall rather than flat 2D zoom.
/// Keeps translation inside SHARP's clean depth envelope while creating strong foreground/background parallax.
const SPLAT_POSES = [4]Pose{
    // 0 · Arrival: standing at the threshold looking down the stepped water pool to the sea
    .{ .pos = m.Vec3.init(0.0, 0.02, 0.05), .target = m.Vec3.init(0.0, -0.04, -10.0), .fov_or_zoom = 1.04 },
    // 1 · Designs: physically stepping forward-left toward the wooden drafting table & models
    .{ .pos = m.Vec3.init(-0.42, -0.11, -0.58), .target = m.Vec3.init(-2.45, -1.18, -10.0), .fov_or_zoom = 1.48 },
    // 2 · Writing: stepping forward-right & lifting gaze to the double-height library balconies
    .{ .pos = m.Vec3.init(0.38, 0.14, -0.55), .target = m.Vec3.init(2.35, 1.05, -10.0), .fov_or_zoom = 1.50 },
    // 3 · Meditations: stepping toward the leather armchair and open window to the Aegean sea
    .{ .pos = m.Vec3.init(0.46, -0.14, -0.62), .target = m.Vec3.init(2.75, -1.10, -10.0), .fov_or_zoom = 1.62 },
};

/// Mode 1 (Procedural 3D Hall): full interior walkthrough with zero single-view bounds.
const PROCEDURAL_POSES = [4]Pose{
    // 0 · Arrival: centered above the stepped stone water basin looking through the columns to the sea
    .{ .pos = m.Vec3.init(0.0, 2.2, 8.2), .target = m.Vec3.init(0.0, 1.1, -6.0), .fov_or_zoom = 52.0 },
    // 1 · Designs: walking over to the left atelier & drafting table under sunlit skylights
    .{ .pos = m.Vec3.init(-2.1, 1.9, 5.4), .target = m.Vec3.init(-4.8, 0.9, 1.0), .fov_or_zoom = 50.0 },
    // 2 · Writing: crossing to the right library colonnade & mezzanine shelves
    .{ .pos = m.Vec3.init(2.2, 2.5, 4.6), .target = m.Vec3.init(5.4, 2.4, -1.5), .fov_or_zoom = 50.0 },
    // 3 · Meditations: low seat by the sunlit ocean window & waves
    .{ .pos = m.Vec3.init(2.6, 1.65, 2.8), .target = m.Vec3.init(7.5, 0.8, -1.0), .fov_or_zoom = 54.0 },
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
    time_params: [4]f32, // offset 192 (time, dt, scroll_progress, scene_mode)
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
    scene_mode: u32 = MODE_SPLAT,

    // Navigation & continuous journey (0.0 .. 3.0)
    journey_spring: sp.Spring = sp.Spring.init(0.0, 52.0, 14.8),
    active_stop: u32 = 0,
    prev_stop: u32 = 0,
    stop_transition: f32 = 1.0,

    // Camera rig springs
    cam_pos: sp.Spring3 = sp.Spring3.init(SPLAT_POSES[0].pos, 42.0, 13.2),
    cam_target: sp.Spring3 = sp.Spring3.init(SPLAT_POSES[0].target, 48.0, 14.2),
    cam_lens: sp.Spring = sp.Spring.init(SPLAT_POSES[0].fov_or_zoom, 46.0, 13.8),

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

fn activePoses() *const [4]Pose {
    return if (engine.scene_mode == MODE_SPLAT) &SPLAT_POSES else &PROCEDURAL_POSES;
}

fn samplePose(journey: f32) Pose {
    const poses = activePoses();
    const clamped = m.clamp(journey, 0.0, 3.0);
    const idx_f = @floor(clamped);
    const idx: usize = @intFromFloat(idx_f);
    const next_idx: usize = @min(idx + 1, 3);
    const local_t = m.dolly(clamped - idx_f);
    const a = poses[idx];
    const b = poses[next_idx];
    return .{
        .pos = m.Vec3.lerp(a.pos, b.pos, local_t),
        .target = m.Vec3.lerp(a.target, b.target, local_t),
        .fov_or_zoom = a.fov_or_zoom + (b.fov_or_zoom - a.fov_or_zoom) * local_t,
    };
}

fn recomputeMatrices(dt: f32) void {
    const aspect = if (engine.height > 1.0) engine.width / engine.height else 1.777;
    const base_pos = engine.cam_pos.value();
    const base_target = engine.cam_target.value();
    const sway_scale: f32 = if (engine.reduced_motion) 0.0 else 1.0;

    var eye: m.Vec3 = undefined;
    var fov_deg: f32 = undefined;
    var sway_x: f32 = 0.0;
    var sway_y: f32 = 0.0;

    if (engine.scene_mode == MODE_SPLAT) {
        // Tactile 3D head-tracking parallax inside the hall (foreground shifts strongly vs sea)
        sway_x = engine.ptr_x.value * 0.24 * sway_scale;
        sway_y = engine.ptr_y.value * 0.13 * sway_scale;
        // Subtle breathing micro-drift so the hall feels alive even when cursor rests
        const breath_x = @sin(engine.time * 0.35) * 0.03 * sway_scale;
        const breath_y = @cos(engine.time * 0.27) * 0.018 * sway_scale;
        eye = m.Vec3.init(base_pos.x + sway_x + breath_x, base_pos.y + sway_y + breath_y, base_pos.z);

        // Portrait screens keep full coverage without over-zooming
        const zoom_raw = @max(engine.cam_lens.value, 1.0);
        const zoom = if (aspect < 1.0) 1.0 + (zoom_raw - 1.0) * 0.45 else zoom_raw;
        fov_deg = m.clamp(coverFovDeg(aspect) / zoom, 14.0, 50.0);
    } else {
        sway_x = engine.ptr_x.value * 0.45 * sway_scale;
        sway_y = engine.ptr_y.value * 0.24 * sway_scale;
        eye = m.Vec3.init(base_pos.x + sway_x, base_pos.y + sway_y, base_pos.z);
        const portrait_boost: f32 = if (aspect < 1.0) m.clamp(1.0 / @sqrt(@max(aspect, 0.35)), 1.0, 1.42) else 1.0;
        fov_deg = m.clamp(engine.cam_lens.value * portrait_boost, 36.0, 74.0);
    }

    const fov_rad = fov_deg * (std.math.pi / 180.0);
    const view = m.lookAt(eye, base_target, m.Vec3.init(0.0, 1.0, 0.0));
    const proj = m.perspectiveWebGPU(fov_rad, aspect, 0.05, 2000.0);
    const vp = m.mul(proj, view);
    const inv_vp = m.invert(vp);

    // Project pointer ray to mid-hall focal depth for 3D particle & light interaction
    const near_pt = m.unproject(inv_vp, engine.ptr_x.value, engine.ptr_y.value, 0.0);
    const far_pt = m.unproject(inv_vp, engine.ptr_x.value, engine.ptr_y.value, 1.0);
    const dir = m.Vec3.normalize(m.Vec3.sub(far_pt, near_pt));
    const focus_dist: f32 = if (engine.scene_mode == MODE_SPLAT) 4.2 else 6.5;
    const world_pt = m.Vec3.add(eye, m.Vec3.scale(dir, focus_dist));

    const world_delta = m.Vec3.sub(world_pt, engine.prev_world);
    const speed = if (dt > 1e-4) m.clamp(m.Vec3.len(world_delta) / dt, 0.0, 40.0) else 0.0;
    engine.prev_world = world_pt;

    engine.uniforms.view_proj = vp;
    engine.uniforms.inv_view_proj = inv_vp;
    engine.uniforms.camera_pos = .{ eye.x, eye.y, eye.z, fov_rad };
    engine.uniforms.camera_target = .{ base_target.x, base_target.y, base_target.z, aspect };
    engine.uniforms.pointer = .{ engine.raw_ptr_x, engine.raw_ptr_y, engine.ptr_x.value, engine.ptr_y.value };
    engine.uniforms.pointer_world = .{ world_pt.x, world_pt.y, world_pt.z, speed };
    engine.uniforms.time_params = .{ engine.time, dt, engine.journey_spring.value, @floatFromInt(engine.scene_mode) };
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
        @floatFromInt(engine.scene_mode),
    };
}

pub export fn stratum_init(width: f32, height: f32) void {
    engine = .{};
    engine.width = if (width > 1.0) width else 1280.0;
    engine.height = if (height > 1.0) height else 720.0;
    recomputeMatrices(0.016);
}

pub export fn stratum_set_mode(mode: u32) void {
    const safe: u32 = if (mode == MODE_PROCEDURAL) MODE_PROCEDURAL else MODE_SPLAT;
    if (safe == engine.scene_mode) return;
    engine.scene_mode = safe;
    const pose = samplePose(engine.journey_spring.value);
    engine.cam_pos.snap(pose.pos);
    engine.cam_target.snap(pose.target);
    engine.cam_lens.snap(pose.fov_or_zoom);
    recomputeMatrices(0.0);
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
        const pose = activePoses()[safe];
        engine.cam_pos.snap(pose.pos);
        engine.cam_target.snap(pose.target);
        engine.cam_lens.snap(pose.fov_or_zoom);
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
    engine.cam_lens.target = desired.fov_or_zoom;

    if (engine.cam_pos.step(dt)) dirty |= DIRTY_CAMERA;
    if (engine.cam_target.step(dt)) dirty |= DIRTY_CAMERA;
    if (engine.cam_lens.step(dt)) dirty |= DIRTY_CAMERA;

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

test "kernel supports splat and procedural modes with valid invariants" {
    stratum_init(1440, 900);
    try std.testing.expectEqual(@as(u32, 1), stratum_verify_invariants());
    stratum_set_stop(1, 0);
    var i: usize = 0;
    while (i < 160) : (i += 1) {
        _ = stratum_step(1.0 / 60.0);
    }
    try std.testing.expectEqual(@as(u32, 1), stratum_verify_invariants());
    try std.testing.expectApproxEqAbs(SPLAT_POSES[1].pos.x, engine.cam_pos.value().x, 0.1);

    stratum_set_mode(MODE_PROCEDURAL);
    _ = stratum_step(1.0 / 60.0);
    try std.testing.expectEqual(@as(u32, 1), stratum_verify_invariants());
    try std.testing.expectApproxEqAbs(PROCEDURAL_POSES[1].pos.x, engine.cam_pos.value().x, 0.15);
}
