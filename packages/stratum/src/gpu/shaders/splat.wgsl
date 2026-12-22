// Stratum Native WebGPU 3D Gaussian Splatting:
//   "Living Painting -> Photorealism on Approach"
//
// Renders 1.18M 3D Gaussians decoded bit-exactly from PlayCanvas SOG v2,
// repaints living cascading water/leaves/sea via GPU-to-GPU video texture,
// and blends seamlessly between directional impressionist oil brushstrokes
// (at distance / periphery) and razor-sharp photorealism (as you approach
// a wing or rest your cursor over a detail).

struct FrameUniforms {
  view_proj: mat4x4<f32>,
  inv_view_proj: mat4x4<f32>,
  camera_pos: vec4<f32>,    // xyz, fov_rad
  camera_target: vec4<f32>, // xyz, aspect
  pointer: vec4<f32>,       // raw_x, raw_y, smooth_x, smooth_y
  pointer_world: vec4<f32>,
  time_params: vec4<f32>,   // time, dt, scroll_progress, scene_mode
  scene_params: vec4<f32>,  // active_stop, prev_stop, transition_t, reduced_motion
  dom_sync_a: vec4<f32>,
  dom_sync_b: vec4<f32>,
};

struct SplatParams {
  view: mat4x4<f32>,        // 64 bytes: view matrix for EWA Jacobian
  viewport: vec4<f32>,      // width, height, focal_x, focal_y
  video_lens: vec4<f32>,    // lens_x, lens_y, has_video, painterly_amount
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
  @location(2) painterly: f32,
  @location(3) brush_seed: f32,
};

fn hash13(p3: vec3<f32>) -> f32 {
  var p = fract(p3 * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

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

  // View space position (right-handed: camera looks down -Z, visible points have depth > 0)
  let view_pos = sp.view * vec4<f32>(world_pos, 1.0);
  let depth = -view_pos.z;

  if (depth < 0.08) {
    out.clip = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.conic_uv = vec2<f32>(0.0);
    out.color = vec4<f32>(0.0);
    out.painterly = 0.0;
    out.brush_seed = 0.0;
    return out;
  }

  let clip_center = u.view_proj * vec4<f32>(world_pos, 1.0);
  if (clip_center.w <= 0.001) {
    out.clip = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.conic_uv = vec2<f32>(0.0);
    out.color = vec4<f32>(0.0);
    out.painterly = 0.0;
    out.brush_seed = 0.0;
    return out;
  }

  let ndc_center = clip_center.xy / clip_center.w;
  if (abs(ndc_center.x) > 1.35 || abs(ndc_center.y) > 1.35) {
    out.clip = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.conic_uv = vec2<f32>(0.0);
    out.color = vec4<f32>(0.0);
    out.painterly = 0.0;
    out.brush_seed = 0.0;
    return out;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // ART + REALISM CLARITY FIELD:
  //   - Arrival (`0 · Source`, wide view): unmistakable, legible impressionist oil painting
  //     (broad directional brushstrokes aligned to 3D surface orientation + warm pigment glaze)
  //   - Hovering with cursor: a soft gaze-focus reveals crisp photographic detail where you look
  //   - Stepping closer into a wing (`I`, `II`, `III` or scroll): the whole scene smoothly
  //     tightens its brushstrokes and crystallizes into razor-sharp photorealism!
  // ───────────────────────────────────────────────────────────────────────────
  let max_art = clamp(sp.video_lens.w, 0.0, 2.0);
  let aspect = max(u.camera_target.w, 0.35);

  // 1. Approach factor: 0.0 at wide arrival (`scroll_progress == 0`), rises smoothly to 1.0 as you enter any wing
  let journey_approach = smoothstep(0.08, 0.92, u.time_params.z);
  let pos_approach = clamp((-u.camera_pos.z) * 1.8, 0.0, 1.0);
  let proximity_clarity = max(journey_approach, pos_approach);

  // 2. Cursor gaze focus lens: tight, silky spotlight that sharpens detail right where you look
  let ptr_moved = clamp(length(u.pointer.zw) * 6.0 + u.pointer_world.w * 0.4, 0.0, 1.0);
  let ptr_delta = vec2<f32>((ndc_center.x - u.pointer.z) * min(aspect, 1.5), ndc_center.y - u.pointer.w);
  let gaze_dist = length(ptr_delta);
  let gaze_clarity = (1.0 - smoothstep(0.08, 0.44, gaze_dist)) * (0.94 * ptr_moved);

  let clarity = clamp(max(proximity_clarity, gaze_clarity), 0.0, 1.0);
  let painterly = clamp((1.0 - clarity) * max_art, 0.0, 1.8);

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

  let lim_x = 1.3 * (sp.viewport.x * 0.5) / fx;
  let lim_y = 1.3 * (sp.viewport.y * 0.5) / fy;
  let tx = clamp(view_pos.x * inv_z, -lim_x, lim_x) * depth;
  let ty = clamp(view_pos.y * inv_z, -lim_y, lim_y) * depth;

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

  let mid = 0.5 * (a + c);
  let disc = sqrt(max(0.01, (a - c) * (a - c) * 0.25 + b * b));
  let lam1 = max(0.1, mid + disc);
  let lam2 = max(0.1, mid - disc);

  // Directional oil brushstroke shaping:
  // ONLY expands small/medium detail Gaussians so stretched occlusion Gaussians behind
  // the olive tree branches NEVER balloon into muddy smears across the canopy!
  let seed = hash13(world_pos * 13.7);
  let sigma_cutoff = 2.8;
  let base_r1 = sqrt(lam1) * sigma_cutoff;
  let base_r2 = sqrt(lam2) * sigma_cutoff;

  // Guard: already-large background/occlusion splats (> 16px) stay at 1.0x!
  let detail_guard = 1.0 - smoothstep(7.0, 20.0, base_r1);
  let p_eff = painterly * detail_guard;
  let p_curve = p_eff * p_eff * 0.3 + p_eff * 0.7;

  let stroke_major = 1.0 + p_curve * (1.85 + seed * 0.95);
  let stroke_minor = 1.0 + p_curve * (0.65 + seed * 0.35);

  // Subtle minimum dab size ONLY for tiny detail splats, strictly capped at 28px when painterly
  let min_stroke_px = p_curve * mix(3.2, 6.2, seed);
  let r1 = min(max(base_r1 * stroke_major, min_stroke_px * 1.35), max(base_r1, 28.0));
  let r2 = min(max(base_r2 * stroke_minor, min_stroke_px * 0.65), max(base_r2, 18.0));

  let diag_vec = vec2<f32>(b, lam1 - a);
  var axis1 = vec2<f32>(1.0, 0.0);
  if (dot(diag_vec, diag_vec) > 1e-6) {
    axis1 = normalize(diag_vec);
  }
  let axis2 = vec2<f32>(-axis1.y, axis1.x);

  // Tight organic brushstroke offset (strictly scaled by detail_guard so tree edges never tear)
  let jitter_px = (vec2<f32>(seed - 0.5, fract(seed * 17.3) - 0.5)) * (p_curve * 2.2);
  let corner = quad[vid];
  let px_offset = (axis1 * (corner.x * r1) + axis2 * (corner.y * r2)) + jitter_px;
  let ndc_offset = vec2<f32>(
    px_offset.x * (2.0 / sp.viewport.x),
    px_offset.y * (2.0 / sp.viewport.y)
  );

  // Unpack base sRGB color (bit-exact from WebGPU WebP decode)
  let packed = bitcast<u32>(g.cov_b.z);
  var rgb = vec3<f32>(
    f32(packed & 0xffu) / 255.0,
    f32((packed >> 8u) & 0xffu) / 255.0,
    f32((packed >> 16u) & 0xffu) / 255.0
  );

  // Living video repaint (water steps, pool & sea):
  // Uses a noise deadzone to eliminate H.264/JPEG block flicker on olive leaves AND
  // clamps extreme dark/bright occlusion deltas so sky behind swaying branches never glitches!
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
      let raw_delta = now_rgb - first_rgb;
      let mag = length(raw_delta);
      // Deadzone kills compression shimmer in static foliage; weight keeps water/sea crisp and prevents sky halos
      let motion_mask = smoothstep(0.035, 0.11, mag);
      // Protect bright sky/background behind the olive canopy (y > 0.15 in upper tree zone) from dark leaf ghosting
      let water_and_sea = smoothstep(0.45, 0.58, uv.y);
      let leaf_damp = mix(0.28, 1.0, water_and_sea);
      let safe_delta = clamp(raw_delta, vec3<f32>(-0.28), vec3<f32>(0.28)) * motion_mask * leaf_damp;
      rgb = clamp(rgb + safe_delta * (edge.x * edge.y), vec3<f32>(0.0), vec3<f32>(1.0));
    }
  }

  // Painterly pigment harmony (Sorolla/Sargent warm highlights, cohesive oil tones)
  if (p_eff > 0.02) {
    let luma = dot(rgb, vec3<f32>(0.299, 0.587, 0.114));
    let quant = floor(rgb * 16.0 + 0.5) / 16.0;
    let grouped = mix(rgb, quant, min(p_eff * 0.38, 0.48));
    let sat = mix(vec3<f32>(luma), grouped, 1.0 + p_eff * 0.24);
    let glaze = mix(vec3<f32>(0.94, 0.96, 0.99), vec3<f32>(1.06, 1.01, 0.92), smoothstep(0.22, 0.78, luma));
    let dab_tone = 1.0 + (seed - 0.5) * 0.12 * min(p_eff, 1.0);
    rgb = clamp(mix(rgb, sat * glaze * dab_tone, min(p_eff * 0.80, 0.88)), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  out.clip = vec4<f32>(ndc_center + ndc_offset, clip_center.z / clip_center.w, 1.0);
  out.conic_uv = corner * sigma_cutoff;
  out.color = vec4<f32>(rgb, g.pos_alpha.w);
  out.painterly = p_eff;
  out.brush_seed = seed;
  return out;
}

@fragment
fn fs_splat(in: VsOut) -> @location(0) vec4<f32> {
  let d2 = dot(in.conic_uv, in.conic_uv);
  if (d2 > 7.84) {
    discard;
  }

  // Exact smooth Gaussian profile when sharp (`painterly == 0`),
  // transforming into crisp flat-tipped oil brushstrokes with bristle ridges when painterly!
  let gauss = exp(-0.5 * d2);
  let bristle = sin(in.conic_uv.y * 5.2 + in.brush_seed * 6.283) * 0.28;
  let dab = smoothstep(5.8, 2.2, d2 + bristle * 2.5) * (0.82 + 0.18 * cos(in.conic_uv.x * 2.6));
  let shape = mix(gauss, dab, clamp(in.painterly * 0.85, 0.0, 0.90));

  // Subtle linen canvas weave & impasto edge highlight visible only in painterly strokes
  var rgb = in.color.rgb;
  if (in.painterly > 0.06) {
    let weave = (sin(in.clip.x * 1.25) * sin(in.clip.y * 1.25)) * 0.048 * min(in.painterly, 1.2);
    let impasto_rim = smoothstep(2.2, 4.6, d2) * 0.045 * min(in.painterly, 1.0);
    rgb = clamp(rgb + vec3<f32>(weave + impasto_rim), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  let alpha = clamp(in.color.a * shape, 0.0, 1.0);
  if (alpha < 0.008) {
    discard;
  }
  return vec4<f32>(rgb * alpha, alpha);
}
