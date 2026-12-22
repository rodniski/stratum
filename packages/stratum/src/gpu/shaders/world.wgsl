// Stratum WebGPU Render Shaders:
//   1) Architectural golden-hour backdrop & reflective travertine water basin
//   2) 65,536 instanced sunlit marble & gold particles with ACES tone mapping

struct FrameUniforms {
  view_proj: mat4x4<f32>,
  inv_view_proj: mat4x4<f32>,
  camera_pos: vec4<f32>,
  camera_target: vec4<f32>,
  pointer: vec4<f32>,
  pointer_world: vec4<f32>,
  time_params: vec4<f32>,
  scene_params: vec4<f32>,
  dom_sync_a: vec4<f32>,
  dom_sync_b: vec4<f32>,
};

struct Particle {
  pos_life: vec4<f32>,
  vel_seed: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: FrameUniforms;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;

// ─────────────────────────────────────────────────────────────────────────────
// PASS A: Fullscreen Architectural Sky & Reflective Stone Water Plane
// ─────────────────────────────────────────────────────────────────────────────

struct BgOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_backdrop(@builtin(vertex_index) vid: u32) -> BgOut {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  var out: BgOut;
  out.clip = vec4<f32>(pos[vid], 0.9999, 1.0);
  out.ndc = pos[vid];
  return out;
}

fn aces_tonemap(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_backdrop(in: BgOut) -> @location(0) vec4<f32> {
  let near_h = u.inv_view_proj * vec4<f32>(in.ndc, 0.0, 1.0);
  let far_h  = u.inv_view_proj * vec4<f32>(in.ndc, 1.0, 1.0);
  let ro = u.camera_pos.xyz;
  let rd = normalize((far_h.xyz / far_h.w) - (near_h.xyz / near_h.w));

  let t = u.time_params.x;
  let sun_dir = normalize(vec3<f32>(-0.62, 0.24, -0.74));

  // Warm umber zenith fading into late-afternoon Mediterranean amber horizon
  let horizon = pow(1.0 - clamp(abs(rd.y), 0.0, 1.0), 4.2);
  let sky_top = vec3<f32>(0.058, 0.047, 0.040);
  let sky_mid = vec3<f32>(0.115, 0.090, 0.072);
  let sky_glow = vec3<f32>(0.42, 0.28, 0.14);
  var col = mix(sky_top, sky_mid, clamp(1.0 - rd.y * 1.4, 0.0, 1.0));
  col += sky_glow * horizon * 0.52;

  // Raking golden sun halo on the left
  let sun_dot = max(dot(rd, sun_dir), 0.0);
  col += vec3<f32>(1.0, 0.78, 0.42) * (pow(sun_dot, 24.0) * 0.42 + pow(sun_dot, 260.0) * 1.4);

  // Reflective travertine water basin at y = -1.75
  if (rd.y < -0.002) {
    let dist = (-1.75 - ro.y) / rd.y;
    if (dist > 0.0 && dist < 90.0) {
      let hit = ro + rd * dist;
      let ripple =
        sin(hit.x * 1.8 + t * 0.9) * 0.015 +
        cos(hit.z * 2.1 - t * 0.75) * 0.015;
      let n = normalize(vec3<f32>(ripple, 1.0, -ripple));
      let refl = reflect(rd, n);
      let fresnel = pow(1.0 - max(dot(-rd, n), 0.0), 4.0);
      let spec = pow(max(dot(refl, sun_dir), 0.0), 64.0);

      // Subtle architectural concentric stone rings etched in the basin
      let radial = length(hit.xz);
      let ring_line = smoothstep(0.06, 0.0, abs(fract(radial * 0.35) - 0.5) - 0.46);
      let stone_fade = exp(-dist * 0.045);

      let water_base = vec3<f32>(0.052, 0.043, 0.036);
      let water_gold = vec3<f32>(0.64, 0.48, 0.24);
      var floor_col = mix(water_base, water_gold * 0.45, fresnel * 0.65);
      floor_col += vec3<f32>(0.95, 0.76, 0.42) * spec * 0.75;
      floor_col += vec3<f32>(0.75, 0.60, 0.36) * ring_line * 0.14 * stone_fade;

      // Soft warm reflection of cursor energy on the water
      let d_ptr = length(hit.xz - u.pointer_world.xz);
      floor_col += vec3<f32>(0.88, 0.68, 0.36) * exp(-d_ptr * 0.55) * 0.18;

      col = mix(col, floor_col, clamp(stone_fade * 1.15, 0.0, 1.0));
    }
  }

  // Subtle architectural vignette & warm grain
  let vig = 1.0 - dot(in.ndc * 0.52, in.ndc * 0.52);
  col *= clamp(vig, 0.45, 1.0);
  col = aces_tonemap(col);
  return vec4<f32>(col, 1.0);
}

// ─────────────────────────────────────────────────────────────────────────────
// PASS B: 65,536 Instanced Sunlit Marble & Gold Particles
// ─────────────────────────────────────────────────────────────────────────────

struct PtOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) local_uv: vec2<f32>,
  @location(1) color: vec3<f32>,
  @location(2) alpha: f32,
};

@vertex
fn vs_particle(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
) -> PtOut {
  var quad = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0,  1.0)
  );

  let p = particles[iid];
  let world_pos = p.pos_life.xyz;
  let energy = p.pos_life.w;
  let seed = p.vel_seed.w;

  let clip_center = u.view_proj * vec4<f32>(world_pos, 1.0);
  let aspect = max(u.camera_target.w, 0.25);

  // Screen-space billboard sizing with perspective depth attenuation
  let base_size = mix(0.011, 0.026, seed * seed) * (0.85 + energy * 0.45);
  let corner = quad[vid];
  let offset = vec2<f32>(corner.x / aspect, corner.y) * base_size * clip_center.w;

  // Castalia palette: warm travertine marble -> sunlit antique gold -> luminous core
  let marble = vec3<f32>(0.91, 0.85, 0.74);
  let gold   = vec3<f32>(0.88, 0.68, 0.34);
  let ember  = vec3<f32>(1.00, 0.86, 0.56);

  var tint = mix(marble, gold, clamp(seed * 0.85 + energy * 0.25, 0.0, 1.0));
  tint = mix(tint, ember, smoothstep(0.85, 1.65, energy));

  // Distance fog fade so depth reads with atmospheric clarity
  let dist = length(world_pos - u.camera_pos.xyz);
  let depth_fade = clamp(1.25 - dist * 0.042, 0.12, 1.0);

  var out: PtOut;
  out.clip = vec4<f32>(clip_center.xy + offset, clip_center.z, clip_center.w);
  out.local_uv = corner;
  out.color = tint * (0.75 + energy * 0.55);
  out.alpha = depth_fade * mix(0.24, 0.78, clamp(energy * 0.65, 0.0, 1.0));
  return out;
}

@fragment
fn fs_particle(in: PtOut) -> @location(0) vec4<f32> {
  let r2 = dot(in.local_uv, in.local_uv);
  if (r2 > 1.0) {
    discard;
  }
  let soft = exp(-r2 * 4.2);
  let core = exp(-r2 * 14.0) * 0.65;
  let intensity = soft + core;
  return vec4<f32>(in.color * intensity, in.alpha * soft);
}
