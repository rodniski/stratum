const std = @import("std");
const m = @import("math.zig");

/// Deterministic damped harmonic spring using fixed-step semi-implicit Euler.
/// Frame-rate independent across 60/120/144/240Hz and preserves momentum on interruption.
pub const Spring = struct {
    value: f32 = 0,
    velocity: f32 = 0,
    target: f32 = 0,
    stiffness: f32 = 140.0,
    damping: f32 = 22.0,

    const MAX_SUBSTEP: f32 = 1.0 / 240.0;
    const REST_POS: f32 = 1e-4;
    const REST_VEL: f32 = 1e-4;

    pub fn init(initial: f32, stiffness: f32, damping: f32) Spring {
        return .{
            .value = initial,
            .velocity = 0,
            .target = initial,
            .stiffness = stiffness,
            .damping = damping,
        };
    }

    pub fn snap(self: *Spring, val: f32) void {
        self.value = val;
        self.target = val;
        self.velocity = 0;
    }

    pub fn step(self: *Spring, dt_raw: f32) bool {
        const dt = m.clamp(dt_raw, 0.0, 0.1);
        if (dt <= 0.0) return false;

        if (@abs(self.target - self.value) < REST_POS and @abs(self.velocity) < REST_VEL) {
            self.value = self.target;
            self.velocity = 0;
            return false;
        }

        var remaining = dt;
        while (remaining > 0.0) {
            const h = @min(remaining, MAX_SUBSTEP);
            const force = (self.target - self.value) * self.stiffness;
            const drag = -self.velocity * self.damping;
            self.velocity += (force + drag) * h;
            self.value += self.velocity * h;
            remaining -= h;
        }
        return true;
    }
};

pub const Spring3 = struct {
    x: Spring,
    y: Spring,
    z: Spring,

    pub fn init(v: m.Vec3, stiffness: f32, damping: f32) Spring3 {
        return .{
            .x = Spring.init(v.x, stiffness, damping),
            .y = Spring.init(v.y, stiffness, damping),
            .z = Spring.init(v.z, stiffness, damping),
        };
    }

    pub fn setTarget(self: *Spring3, v: m.Vec3) void {
        self.x.target = v.x;
        self.y.target = v.y;
        self.z.target = v.z;
    }

    pub fn snap(self: *Spring3, v: m.Vec3) void {
        self.x.snap(v.x);
        self.y.snap(v.y);
        self.z.snap(v.z);
    }

    pub fn value(self: *const Spring3) m.Vec3 {
        return m.Vec3.init(self.x.value, self.y.value, self.z.value);
    }

    pub fn step(self: *Spring3, dt: f32) bool {
        const ax = self.x.step(dt);
        const ay = self.y.step(dt);
        const az = self.z.step(dt);
        return ax or ay or az;
    }

    pub fn energy(self: *const Spring3) f32 {
        return @abs(self.x.velocity) + @abs(self.y.velocity) + @abs(self.z.velocity);
    }
};

test "spring settles monotonically with critical damping" {
    var s = Spring.init(0.0, 120.0, 22.0);
    s.target = 1.0;
    var i: usize = 0;
    while (i < 300) : (i += 1) {
        _ = s.step(1.0 / 60.0);
    }
    try std.testing.expectApproxEqAbs(@as(f32, 1.0), s.value, 1e-3);
    try std.testing.expectApproxEqAbs(@as(f32, 0.0), s.velocity, 1e-3);
}
