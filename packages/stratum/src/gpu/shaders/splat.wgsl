// Stratum Native WebGPU 3D Gaussian Splatting + Zero-Copy Living Video Shader
//
// Projects 1.18M 3D Gaussians (decoded directly from PlayCanvas SOG v2) using
// EWA splatting Jacobian projection in WGSL, and repaints moving water/leaves/sea
// straight from an HTMLVideoElement via WebGPU's zero-copy `texture_external`.

struct FrameUniforms {
  view_proj: mat4x4<f32>,
  inv_view_proj: mat4x4<f32>,
  camera_pos: vec4<f32>,    // xyz, fov_rad
  camera_target: vec4<f32>, // xyz, aspect
  pointer: vec4<f32>,
  pointer_world: vec4<f32>,
  time_params: vec4<f32>,
  scene_params: vec4<f32>,  // active_stop, prev_stop, transition_t, reduced_motion
  dom_sync_a: vec4<f32>,
  dom_sync_b: vec4<f32>,
};

struct SplatParams {
  view: mat4x4<f32>,        // 64 bytes: view matrix for EWA Jacobian
  viewport: vec4<f32>,      // width, height, focal_x, focal_y
  video_lens: vec4<f32>,    // lens_x, lens_y, has_video, splat_scale
};

struct GpuSplat {
  pos_alpha: vec4<f32>,     // xyz (world), w = opacity
  cov_a: vec4<f32>,         // c00, c01, c02, c11
  cov_b: vec4<f32>,         // c12, c22, packed_rgba_u32_bits, orig_cv_z
};

@group(0) @binding(0) var<uniform> u: FrameUniforms;
@group(0) @binding(1) var<uniform> sp: SplatParams;
@group(0) @binding(2) var<storage, read> splats: array<GpuSplat>;
@group(0) @binding(3) var<storage, read> sorted_indices: array<u32>;

// Group 1: living video texture pair (updated GPU-to-GPU via copyExternalImageToTexture)
@group(1) @binding(0) var vid_sampler: sampler;
@group(1) @binding(1) var vid_now: texture_2d<f32>;
@group(1) @binding(2) var vid_first: texture_2d<f32>;

struct VsOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) conic_uv: vec2<f32>,
  @location(1) color: vec4<f32>,
};

@vertex
fn vs_splat(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
) -> VsOut {
  var quad = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0,  1.0)
  );

  var out: VsOut;
  let splat_idx = sorted_indices[iid];
  let g = splats[splat_idx];
  let world_pos = g.pos_alpha.xyz;

  // View space position (right-handed: camera looks down -Z, so visible points have view_pos.z < 0)
  let view_pos = sp.view * vec4<f32>(world_pos, 1.0);
  let depth = -view_pos.z;

  // Cull behind camera or too close
  if (depth < 0.08) {
    out.clip = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.conic_uv = vec2<f32>(0.0);
    out.color = vec4<f32>(0.0);
    return out;
  }

  let clip_center = u.view_proj * vec4<f32>(world_pos, 1.0);
  if (clip_center.w <= 0.001) {
    out.clip = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.conic_uv = vec2<f32>(0.0);
    out.color = vec4<f32>(0.0);
    return out;
  }

  let ndc_center = clip_center.xy / clip_center.w;
  if (abs(ndc_center.x) > 1.35 || abs(ndc_center.y) > 1.35) {
    out.clip = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.conic_uv = vec2<f32>(0.0);
    out.color = vec4<f32>(0.0);
    return out;
  }

  // Reconstruct symmetric 3D world covariance matrix
  let cov3d = mat3x3<f32>(
    vec3<f32>(g.cov_a.x, g.cov_a.y, g.cov_a.z),
    vec3<f32>(g.cov_a.y, g.cov_a.w, g.cov_b.x),
    vec3<f32>(g.cov_a.z, g.cov_b.x, g.cov_b.y)
  );

  // Perspective Jacobian J mapping view space -> screen pixels
  let fx = sp.viewport.z;
  let fy = sp.viewport.w;
  let inv_z = 1.0 / depth;
  let inv_z2 = inv_z * inv_z;

  // Clamp view xy ratio to prevent extreme covariance stretching at frustum edges
  let lim_x = 1.3 * (sp.viewport.x * 0.5) / fx;
  let lim_y = 1.3 * (sp.viewport.y * 0.5) / fy;
  let tx = clamp(view_pos.x * inv_z, -lim_x, lim_x) * depth;
  let ty = clamp(view_pos.y * inv_z, -lim_y, lim_y) * depth;

  // Column-major 3x3 Jacobian (note: view space looks down -Z, so z = -depth)
  let J = mat3x3<f32>(
    vec3<f32>(fx * inv_z, 0.0, 0.0),
    vec3<f32>(0.0, fy * inv_z, 0.0),
    vec3<f32>(fx * tx * inv_z2, fy * ty * inv_z2, 0.0)
  );

  let W = mat3x3<f32>(sp.view[0].xyz, sp.view[1].xyz, sp.view[2].xyz);
  let T = J * W;
  let cov2d_full = T * cov3d * transpose(T);

  // Low-pass filter (0.3 px^2) prevents aliasing on sub-pixel Gaussians
  let a = cov2d_full[0][0] + 0.3;
  let b = cov2d_full[0][1];
  let c = cov2d_full[1][1] + 0.3;

  // Compute eigenvalues & eigenvectors of 2D screen-space covariance ellipse
  // `sp.video_lens.w` controls Gaussian scale: 1.0 = sharp photoreal, 1.55 = painterly oil-brushstroke look!
  let brush_scale = max(sp.video_lens.w, 0.5);
  let mid = 0.5 * (a + c);
  let disc = sqrt(max(0.01, (a - c) * (a - c) * 0.25 + b * b));
  let lam1 = max(0.1, mid + disc);
  let lam2 = max(0.1, mid - disc);

  let sigma_cutoff = 2.8;
  let r1 = min(sqrt(lam1) * sigma_cutoff * brush_scale, 240.0);
  let r2 = min(sqrt(lam2) * sigma_cutoff * brush_scale, 240.0);

  let diag_vec = vec2<f32>(b, lam1 - a);
  var axis1 = vec2<f32>(1.0, 0.0);
  if (dot(diag_vec, diag_vec) > 1e-6) {
    axis1 = normalize(diag_vec);
  }
  let axis2 = vec2<f32>(-axis1.y, axis1.x);

  let corner = quad[vid];
  let px_offset = (axis1 * (corner.x * r1) + axis2 * (corner.y * r2));
  let ndc_offset = vec2<f32>(
    px_offset.x * (2.0 / sp.viewport.x),
    px_offset.y * (2.0 / sp.viewport.y)
  );

  // Unpack base sRGB color
  let packed = bitcast<u32>(g.cov_b.z);
  var rgb = vec3<f32>(
    f32(packed & 0xffu) / 255.0,
    f32((packed >> 8u) & 0xffu) / 255.0,
    f32((packed >> 16u) & 0xffu) / 255.0
  );

  // Living video repaint: project SHARP OpenCV center (x, -y, -z) into video UV & apply frame delta!
  let cv_z = g.cov_b.w;
  let reduced = u.scene_params.w > 0.5;
  if (!reduced && sp.video_lens.z > 0.5 && cv_z > 0.05) {
    let cv_x = world_pos.x;
    let cv_y = -world_pos.y;
    let uv = vec2<f32>(
      cv_x / (cv_z * sp.video_lens.x) + 0.5,
      cv_y / (cv_z * sp.video_lens.y) + 0.5
    );
    if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
      let edge = smoothstep(vec2<f32>(0.0), vec2<f32>(0.05, 0.02), min(uv, 1.0 - uv));
      let now_rgb = textureSampleLevel(vid_now, vid_sampler, uv, 0.0).rgb;
      let first_rgb = textureSampleLevel(vid_first, vid_sampler, uv, 0.0).rgb;
      let delta = now_rgb - first_rgb;
      rgb = clamp(rgb + delta * (edge.x * edge.y), vec3<f32>(0.0), vec3<f32>(1.0));
    }
  }

  out.clip = vec4<f32>(ndc_center + ndc_offset, clip_center.z / clip_center.w, 1.0);
  out.conic_uv = corner * sigma_cutoff;
  out.color = vec4<f32>(rgb, g.pos_alpha.w);
  return out;
}

@fragment
fn fs_splat(in: VsOut) -> @location(0) vec4<f32> {
  let d2 = dot(in.conic_uv, in.conic_uv);
  if (d2 > 7.84) {
    discard;
  }
  let alpha = in.color.a * exp(-0.5 * d2);
  if (alpha < 0.008) {
    discard;
  }
  // Premultiplied alpha output for crisp back-to-front Gaussian blending
  return vec4<f32>(in.color.rgb * alpha, alpha);
}
