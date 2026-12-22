const std = @import("std");
const math = std.math;

pub const Vec3 = struct {
    x: f32,
    y: f32,
    z: f32,

    pub fn init(x: f32, y: f32, z: f32) Vec3 {
        return .{ .x = x, .y = y, .z = z };
    }

    pub fn add(a: Vec3, b: Vec3) Vec3 {
        return .{ .x = a.x + b.x, .y = a.y + b.y, .z = a.z + b.z };
    }

    pub fn sub(a: Vec3, b: Vec3) Vec3 {
        return .{ .x = a.x - b.x, .y = a.y - b.y, .z = a.z - b.z };
    }

    pub fn scale(a: Vec3, s: f32) Vec3 {
        return .{ .x = a.x * s, .y = a.y * s, .z = a.z * s };
    }

    pub fn dot(a: Vec3, b: Vec3) f32 {
        return a.x * b.x + a.y * b.y + a.z * b.z;
    }

    pub fn cross(a: Vec3, b: Vec3) Vec3 {
        return .{
            .x = a.y * b.z - a.z * b.y,
            .y = a.z * b.x - a.x * b.z,
            .z = a.x * b.y - a.y * b.x,
        };
    }

    pub fn len(a: Vec3) f32 {
        return @sqrt(dot(a, a));
    }

    pub fn normalize(a: Vec3) Vec3 {
        const l = len(a);
        if (l < 1e-6) return .{ .x = 0, .y = 0, .z = -1 };
        return scale(a, 1.0 / l);
    }

    pub fn lerp(a: Vec3, b: Vec3, t: f32) Vec3 {
        return .{
            .x = a.x + (b.x - a.x) * t,
            .y = a.y + (b.y - a.y) * t,
            .z = a.z + (b.z - a.z) * t,
        };
    }

    pub fn isFinite(a: Vec3) bool {
        return math.isFinite(a.x) and math.isFinite(a.y) and math.isFinite(a.z);
    }
};

/// Column-major 4x4 matrix matching WGSL `mat4x4<f32>` layout.
pub const Mat4 = [16]f32;

pub fn identity() Mat4 {
    return .{
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1,
    };
}

pub fn mul(a: Mat4, b: Mat4) Mat4 {
    var out: Mat4 = undefined;
    inline for (0..4) |col| {
        inline for (0..4) |row| {
            var sum: f32 = 0;
            inline for (0..4) |k| {
                sum += a[k * 4 + row] * b[col * 4 + k];
            }
            out[col * 4 + row] = sum;
        }
    }
    return out;
}

/// Right-handed perspective projection for WebGPU clip space (Z in [0, 1]).
pub fn perspectiveWebGPU(fov_y_rad: f32, aspect: f32, near: f32, far: f32) Mat4 {
    const safe_aspect = if (aspect > 0.01) aspect else 1.0;
    const f = 1.0 / @tan(fov_y_rad * 0.5);
    const nf = 1.0 / (near - far);
    return .{
        f / safe_aspect, 0, 0,                0,
        0,               f, 0,                0,
        0,               0, far * nf,         -1,
        0,               0, near * far * nf,  0,
    };
}

/// Right-handed lookAt view matrix.
pub fn lookAt(eye: Vec3, target: Vec3, up: Vec3) Mat4 {
    const z_axis = Vec3.normalize(Vec3.sub(eye, target));
    const x_axis = Vec3.normalize(Vec3.cross(up, z_axis));
    const y_axis = Vec3.cross(z_axis, x_axis);

    return .{
        x_axis.x,              y_axis.x,              z_axis.x,              0,
        x_axis.y,              y_axis.y,              z_axis.y,              0,
        x_axis.z,              y_axis.z,              z_axis.z,              0,
        -Vec3.dot(x_axis, eye), -Vec3.dot(y_axis, eye), -Vec3.dot(z_axis, eye), 1,
    };
}

/// General 4x4 matrix inverse (used for raycasting pointer NDC -> world space).
pub fn invert(m: Mat4) Mat4 {
    const a00 = m[0];
    const a01 = m[1];
    const a02 = m[2];
    const a03 = m[3];
    const a10 = m[4];
    const a11 = m[5];
    const a12 = m[6];
    const a13 = m[7];
    const a20 = m[8];
    const a21 = m[9];
    const a22 = m[10];
    const a23 = m[11];
    const a30 = m[12];
    const a31 = m[13];
    const a32 = m[14];
    const a33 = m[15];

    const b00 = a00 * a11 - a01 * a10;
    const b01 = a00 * a12 - a02 * a10;
    const b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11;
    const b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30;
    const b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31;
    const b10 = a21 * a33 - a23 * a31;
    const b11 = a22 * a33 - a23 * a32;

    const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (@abs(det) < 1e-8) return identity();
    const inv_det = 1.0 / det;

    return .{
        (a11 * b11 - a12 * b10 + a13 * b09) * inv_det,
        (a02 * b10 - a01 * b11 - a03 * b09) * inv_det,
        (a31 * b05 - a32 * b04 + a33 * b03) * inv_det,
        (a22 * b04 - a21 * b05 - a23 * b03) * inv_det,
        (a12 * b08 - a10 * b11 - a13 * b07) * inv_det,
        (a00 * b11 - a02 * b08 + a03 * b07) * inv_det,
        (a32 * b02 - a30 * b05 - a33 * b01) * inv_det,
        (a20 * b05 - a22 * b02 + a23 * b01) * inv_det,
        (a10 * b10 - a11 * b08 + a13 * b06) * inv_det,
        (a01 * b08 - a00 * b10 - a03 * b06) * inv_det,
        (a30 * b04 - a31 * b02 + a33 * b00) * inv_det,
        (a21 * b02 - a20 * b04 - a23 * b00) * inv_det,
        (a11 * b07 - a10 * b09 - a12 * b06) * inv_det,
        (a00 * b09 - a01 * b07 + a02 * b06) * inv_det,
        (a31 * b01 - a30 * b03 - a32 * b00) * inv_det,
        (a20 * b03 - a21 * b01 + a22 * b00) * inv_det,
    };
}

pub fn unproject(inv_vp: Mat4, ndc_x: f32, ndc_y: f32, ndc_z: f32) Vec3 {
    const x = inv_vp[0] * ndc_x + inv_vp[4] * ndc_y + inv_vp[8] * ndc_z + inv_vp[12];
    const y = inv_vp[1] * ndc_x + inv_vp[5] * ndc_y + inv_vp[9] * ndc_z + inv_vp[13];
    const z = inv_vp[2] * ndc_x + inv_vp[6] * ndc_y + inv_vp[10] * ndc_z + inv_vp[14];
    const w = inv_vp[3] * ndc_x + inv_vp[7] * ndc_y + inv_vp[11] * ndc_z + inv_vp[15];
    if (@abs(w) < 1e-6) return Vec3.init(0, 0, 0);
    return Vec3.init(x / w, y / w, z / w);
}

pub fn clamp(x: f32, lo: f32, hi: f32) f32 {
    return @min(@max(x, lo), hi);
}

/// Smooth dolly curve: zero velocity at endpoints, peak speed at 1/3.
pub fn dolly(p: f32) f32 {
    const x = clamp(p, 0.0, 1.0);
    const inv = 1.0 - x;
    return 1.0 - inv * inv * inv * (1.0 + 3.0 * x);
}

pub fn matIsFinite(m: Mat4) bool {
    for (m) |v| {
        if (!math.isFinite(v)) return false;
    }
    return true;
}

test "perspective + lookAt + invert round-trip" {
    const view = lookAt(Vec3.init(0, 2, 8), Vec3.init(0, 0, 0), Vec3.init(0, 1, 0));
    const proj = perspectiveWebGPU(math.pi / 4.0, 16.0 / 9.0, 0.1, 100.0);
    const vp = mul(proj, view);
    const inv = invert(vp);
    const prod = mul(vp, inv);
    try std.testing.expectApproxEqAbs(@as(f32, 1.0), prod[0], 1e-4);
    try std.testing.expectApproxEqAbs(@as(f32, 1.0), prod[5], 1e-4);
    try std.testing.expectApproxEqAbs(@as(f32, 1.0), prod[10], 1e-4);
    try std.testing.expectApproxEqAbs(@as(f32, 1.0), prod[15], 1e-4);
    try std.testing.expectApproxEqAbs(@as(f32, 0.0), prod[1], 1e-4);
}
