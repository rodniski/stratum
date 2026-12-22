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
    fov_deg: f32,
};

/// Four architectural viewpoints of the RDNSK Stratum world:
/// 0 = Arrival (the luminous source & plinth)
/// 1 = Designs (the structural prism / atelier)
/// 2 = Writing (the colonnade / library monoliths)
/// 3 = Meditations (low horizon over the calm wave basin)
const POSES = [4]Pose{
    .{ .pos = m.Vec3.init(0.0, 2.6, 10.5), .target = m.Vec3.init(0.0, 0.8, 0.0), .fov_deg = 44.0 },
    .{ .pos = m.Vec3.init(6.4, 3.1, 7.6), .target = m.Vec3.init(0.2, 1.0, -0.4), .fov_deg = 40.0 },
    .{ .pos = m.Vec3.init(-6.2, 2.2, 7.8), .target = m.Vec3.init(-0.4, 1.2, -0.8), .fov_deg = 42.0 },
    .{ .pos = m.Vec3.init(0.6, 1.35, 9.2), .target = m.Vec3.init(0.0, 0.25, -2.5), .fov_deg = 48.0 },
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
    time_params: [4]f32, // offset 192 (time, dt, scroll_progress, formation_pos)
    scene_params: [4]f32, // offset 208 (active_stop, prev_stop, transition_t, reduced_motion)
    dom_sync: [8]f32, // offset 224 (parallax_x, parallax_y, energy, scroll_vel, active_stop_f, hover_pulse, tick_count, reserved)
};

comptime {
    if (@sizeOf(FrameUniforms) != 256) {
        @compileError("FrameUniforms must remain exactly 256 bytes for WebGPU alignment");
    }
}

const MAX_SPRINGS = 64;

const EngineState = struct {
    width: f32 = 1280.0,
    height: f32 = 720.0,
    time: f32 = 0.0,
    tick_count: f32 = 0.0,
    reduced_motion: bool = false,

    // Navigation & continuous journey (0.0 .. 3.0)
    journey_spring: sp.Spring = sp.Spring.init(0.0, 58.0, 15.5),
    active_stop: u32 = 0,
    prev_stop: u32 = 0,
    stop_transition: f32 = 1.0,

    // Camera rig springs
    cam_pos: sp.Spring3 = sp.Spring3.init(POSES[0].pos, 46.0, 13.8),
    cam_target: sp.Spring3 = sp.Spring3.init(POSES[0].target, 52.0, 14.8),
    cam_fov: sp.Spring = sp.Spring.init(POSES[0].fov_deg, 50.0, 14.5),

    // Pointer in NDC [-1, 1]
    raw_ptr_x: f32 = 0.0,
    raw_ptr_y: f32 = 0.0,
    ptr_x: sp.Spring = sp.Spring.init(0.0, 85.0, 18.0),
    ptr_y: sp.Spring = sp.Spring.init(0.0, 85.0, 18.0),
    prev_world: m.Vec3 = m.Vec3.init(0, 0, 0),

    // User-addressable spring channels for .rdnk components
    springs: [MAX_SPRINGS]sp.Spring = @splat(sp.Spring.init(0.0, 160.0, 24.0)),

    uniforms: FrameUniforms = std.mem.zeroes(FrameUniforms),
};

var engine: EngineState = .{};

fn samplePose(journey: f32) Pose {
    const clamped = m.clamp(journey, 0.0, @as(f32, POSES.len - 1));
    const idx_f = @floor(clamped);
    const idx: usize = @intFromFloat(idx_f);
    const next_idx: usize = @min(idx + 1, POSES.len - 1);
    const local_t = m.dolly(clamped - idx_f);
    const a = POSES[idx];
    const b = POSES[next_idx];
    return .{
        .pos = m.Vec3.lerp(a.pos, b.pos, local_t),
        .target = m.Vec3.lerp(a.target, b.target, local_t),
        .fov_deg = a.fov_deg + (b.fov_deg - a.fov_deg) * local_t,
    };
}

fn recomputeMatrices(dt: f32) void {
    const aspect = if (engine.height > 1.0) engine.width / engine.height else 1.777;
    const base_pos = engine.cam_pos.value();
    const base_target = engine.cam_target.value();

    const sway_scale: f32 = if (engine.reduced_motion) 0.0 else 1.0;
    const sway_x = engine.ptr_x.value * 0.55 * sway_scale;
    const sway_y = engine.ptr_y.value * 0.30 * sway_scale;

    const eye = m.Vec3.init(base_pos.x + sway_x, base_pos.y + sway_y, base_pos.z);
    // Widen vertical FOV gently on tall/portrait viewports so the full monument stays framed
    const portrait_boost: f32 = if (aspect < 1.0) m.clamp(1.0 / @sqrt(@max(aspect, 0.32)), 1.0, 1.55) else 1.0;
    const fov_rad = m.clamp(engine.cam_fov.value * portrait_boost, 34.0, 72.0) * (std.math.pi / 180.0);

    const view = m.lookAt(eye, base_target, m.Vec3.init(0.0, 1.0, 0.0));
    const proj = m.perspectiveWebGPU(fov_rad, aspect, 0.1, 160.0);
    const vp = m.mul(proj, view);
    const inv_vp = m.invert(vp);

    // Raycast smoothed pointer onto architectural basin plane y = 0.4
    const near_pt = m.unproject(inv_vp, engine.ptr_x.value, engine.ptr_y.value, 0.0);
    const far_pt = m.unproject(inv_vp, engine.ptr_x.value, engine.ptr_y.value, 1.0);
    const dir = m.Vec3.sub(far_pt, near_pt);
    var world_pt = m.Vec3.init(0.0, 0.4, 0.0);
    if (@abs(dir.y) > 1e-4) {
        const t = (0.4 - near_pt.y) / dir.y;
        if (t > 0.0 and t < 80.0) {
            world_pt = m.Vec3.add(near_pt, m.Vec3.scale(dir, t));
            world_pt.x = m.clamp(world_pt.x, -12.0, 12.0);
            world_pt.z = m.clamp(world_pt.z, -12.0, 12.0);
        }
    }
    const world_delta = m.Vec3.sub(world_pt, engine.prev_world);
    const speed = if (dt > 1e-4) m.clamp(m.Vec3.len(world_delta) / dt, 0.0, 40.0) else 0.0;
    engine.prev_world = world_pt;

    engine.uniforms.view_proj = vp;
    engine.uniforms.inv_view_proj = inv_vp;
    engine.uniforms.camera_pos = .{ eye.x, eye.y, eye.z, fov_rad };
    engine.uniforms.camera_target = .{ base_target.x, base_target.y, base_target.z, aspect };
    engine.uniforms.pointer = .{ engine.raw_ptr_x, engine.raw_ptr_y, engine.ptr_x.value, engine.ptr_y.value };
    engine.uniforms.pointer_world = .{ world_pt.x, world_pt.y, world_pt.z, speed };
    engine.uniforms.time_params = .{ engine.time, dt, engine.journey_spring.value, engine.journey_spring.value };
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
    const clamped = m.clamp(progress, 0.0, @as(f32, POSES.len - 1));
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
    const safe: u32 = @min(stop_index, POSES.len - 1);
    if (safe != engine.active_stop) {
        engine.prev_stop = engine.active_stop;
        engine.active_stop = safe;
        engine.stop_transition = 0.0;
    }
    const target_f: f32 = @floatFromInt(safe);
    engine.journey_spring.target = target_f;
    if (immediate != 0 or engine.reduced_motion) {
        engine.journey_spring.snap(target_f);
        const pose = POSES[safe];
        engine.cam_pos.snap(pose.pos);
        engine.cam_target.snap(pose.target);
        engine.cam_fov.snap(pose.fov_deg);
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
    engine.cam_fov.target = desired.fov_deg;

    if (engine.cam_pos.step(dt)) dirty |= DIRTY_CAMERA;
    if (engine.cam_target.step(dt)) dirty |= DIRTY_CAMERA;
    if (engine.cam_fov.step(dt)) dirty |= DIRTY_CAMERA;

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

/// Rattle-inspired runtime invariant verifier: returns 1 iff all mathematical
/// guarantees hold (finite matrices, bounded camera, valid stop index).
pub export fn stratum_verify_invariants() u32 {
    if (!m.matIsFinite(engine.uniforms.view_proj)) return 0;
    if (!m.matIsFinite(engine.uniforms.inv_view_proj)) return 0;
    if (engine.active_stop >= POSES.len) return 0;
    if (!engine.cam_pos.value().isFinite()) return 0;
    return 1;
}

test "kernel step preserves invariants and moves between stops" {
    stratum_init(1440, 900);
    try std.testing.expectEqual(@as(u32, 1), stratum_verify_invariants());
    stratum_set_stop(2, 0);
    var i: usize = 0;
    while (i < 180) : (i += 1) {
        _ = stratum_step(1.0 / 60.0);
    }
    try std.testing.expectEqual(@as(u32, 1), stratum_verify_invariants());
    try std.testing.expectApproxEqAbs(POSES[2].pos.x, engine.cam_pos.value().x, 0.15);
}
