// Stratum WebGPU Render Shaders:
//   1) Raymarched sunlit travertine architecture & reflective water basin (golden hour)
//   2) 65,536 razor-sharp perspective-scaled sunlit marble & gold particles (MLP Compute driven)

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
// PASS A: Raymarched Classical Stone Sanctuary + Reflective Water Basin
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

fn sd_cylinder(p: vec3<f32>, r: f32, h: f32) -> f32 {
  let d = vec2<f32>(length(p.xz) - r, abs(p.y) - h);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2<f32>(0.0)));
}

fn sd_torus(p: vec3<f32>, t: vec2<f32>) -> f32 {
  let q = vec2<f32>(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

// Architectural SDF: stepped circular travertine basin + central spring plinth + colonnade architrave
fn map_stone(p: vec3<f32>) -> f32 {
  // Lower stepped stone basin ring
  let outer_step = sd_cylinder(p - vec3<f32>(0.0, -1.52, 0.0), 5.2, 0.22);
  let inner_cut  = sd_cylinder(p - vec3<f32>(0.0, -1.25, 0.0), 3.65, 0.35);
  let basin = max(outer_step, -inner_cut);

  // Central spring altar plinth
  let plinth = sd_cylinder(p - vec3<f32>(0.0, -1.32, 0.0), 1.05, 0.38);
  let lip = sd_torus(p - vec3<f32>(0.0, -0.94, 0.0), vec2<f32>(0.98, 0.08));

  // Upper floating architrave ring of the rotunda
  let architrave = sd_torus(p - vec3<f32>(0.0, 3.65, 0.0), vec2<f32>(4.6, 0.16));

  // 8 polar-repeated slender stone columns offset by half-sector so front portal stays open
  let sector = 6.2831853 / 8.0;
  let angle = atan2(p.z, p.x) - sector * 0.5;
  let snapped = round(angle / sector) * sector + sector * 0.5;
  let c = cos(-snapped);
  let s = sin(-snapped);
  let q = vec3<f32>(c * p.x - s * p.z - 4.6, p.y - 1.15, s * p.x + c * p.z);
  // Subtle classical fluting on column radius
  let fluting = sin(atan2(q.z, q.x) * 12.0) * 0.014;
  let col = sd_cylinder(q, 0.22 + fluting, 2.52);

  var d = min(basin, min(plinth, lip));
  d = min(d, min(col, architrave));
  return d;
}

fn calc_normal(p: vec3<f32>) -> vec3<f32> {
  let e = vec2<f32>(0.004, -0.004);
  return normalize(
    e.xyy * map_stone(p + e.xyy) +
    e.yyx * map_stone(p + e.yyx) +
    e.yxy * map_stone(p + e.yxy) +
    e.xxx * map_stone(p + e.xxx)
  );
}

fn soft_shadow(ro: vec3<f32>, rd: vec3<f32>) -> f32 {
  var res = 1.0;
  var t = 0.08;
  for (var i: i32 = 0; i < 18; i = i + 1) {
    let h = map_stone(ro + rd * t);
    res = min(res, 6.0 * h / t);
    t += clamp(h, 0.06, 0.5);
    if (res < 0.02 || t > 14.0) {
      break;
    }
  }
  return clamp(res, 0.12, 1.0);
}

fn sample_sky(rd: vec3<f32>, sun_dir: vec3<f32>) -> vec3<f32> {
  let horizon = pow(1.0 - clamp(abs(rd.y), 0.0, 1.0), 3.8);
  let sky_top = vec3<f32>(0.055, 0.052, 0.062);
  let sky_mid = vec3<f32>(0.125, 0.098, 0.078);
  let sky_glow = vec3<f32>(0.55, 0.35, 0.16);
  var col = mix(sky_top, sky_mid, clamp(1.0 - rd.y * 1.45, 0.0, 1.0));
  col += sky_glow * horizon * 0.56;

  let sun_dot = max(dot(rd, sun_dir), 0.0);
  col += vec3<f32>(1.0, 0.78, 0.42) * (pow(sun_dot, 20.0) * 0.45 + pow(sun_dot, 220.0) * 1.6);
  return col;
}

@fragment
fn fs_backdrop(in: BgOut) -> @location(0) vec4<f32> {
  let near_h = u.inv_view_proj * vec4<f32>(in.ndc, 0.0, 1.0);
  let far_h  = u.inv_view_proj * vec4<f32>(in.ndc, 1.0, 1.0);
  let ro = u.camera_pos.xyz;
  let rd = normalize((far_h.xyz / far_h.w) - (near_h.xyz / near_h.w));

  let t = u.time_params.x;
  let sun_dir = normalize(vec3<f32>(-0.68, 0.28, -0.68));
  var col = sample_sky(rd, sun_dir);

  // 1. Raymarch stone architecture (52 steps)
  var hit_t = 999.0;
  var march_t = 0.2;
  for (var i: i32 = 0; i < 52; i = i + 1) {
    let p = ro + rd * march_t;
    let d = map_stone(p);
    if (d < 0.004) {
      hit_t = march_t;
      break;
    }
    march_t += d * 0.92;
    if (march_t > 38.0) {
      break;
    }
  }

  // 2. Water plane intersection at y = -1.45
  var water_t = 999.0;
  if (rd.y < -0.002) {
    let wt = (-1.45 - ro.y) / rd.y;
    if (wt > 0.0 && wt < 90.0) {
      water_t = wt;
    }
  }

  if (hit_t < water_t && hit_t < 90.0) {
    let p = ro + rd * hit_t;
    let n = calc_normal(p);
    let sh = soft_shadow(p + n * 0.02, sun_dir);
    let diff = max(dot(n, sun_dir), 0.0) * sh;
    let rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);

    // Subtle travertine veining with warm late-afternoon marble luminance
    let vein = sin(p.y * 6.0 + sin(p.x * 2.3 + p.z * 1.9) * 1.6) * 0.5 + 0.5;
    let stone_albedo = mix(vec3<f32>(0.34, 0.27, 0.21), vec3<f32>(0.58, 0.49, 0.39), vein * 0.55);
    let sun_light = vec3<f32>(1.45, 1.05, 0.58) * diff;
    let sky_fill = vec3<f32>(0.18, 0.15, 0.13) * (0.5 + 0.5 * n.y);
    let warm_bounce = vec3<f32>(0.28, 0.19, 0.09) * max(-n.y, 0.0);
    let ptr_glow = vec3<f32>(0.98, 0.76, 0.38) * exp(-length(p - u.pointer_world.xyz) * 0.42) * 0.28;

    var stone_col = stone_albedo * (sun_light + sky_fill + warm_bounce) + vec3<f32>(0.55, 0.42, 0.22) * rim * 0.14 + ptr_glow;
    let fog = exp(-hit_t * 0.032);
    col = mix(col, stone_col, fog);
  } else if (water_t < 90.0) {
    let hit = ro + rd * water_t;
    let ripple =
      sin(hit.x * 2.2 + t * 0.95) * 0.018 +
      cos(hit.z * 2.5 - t * 0.82) * 0.018 +
      sin(length(hit.xz) * 3.8 - t * 1.4) * 0.012;
    let n = normalize(vec3<f32>(ripple, 1.0, -ripple));
    let refl_dir = reflect(rd, n);
    let fresnel = pow(1.0 - max(dot(-rd, n), 0.0), 3.6);
    let spec = pow(max(dot(refl_dir, sun_dir), 0.0), 80.0);

    let refl_sky = sample_sky(refl_dir, sun_dir);
    let deep_water = vec3<f32>(0.048, 0.046, 0.044);
    var water_col = mix(deep_water, refl_sky * 0.65, clamp(fresnel * 0.85 + 0.12, 0.0, 1.0));
    water_col += vec3<f32>(1.0, 0.80, 0.44) * spec * 0.95;

    // Subtle concentric basin rings and cursor shimmer on water
    let radial = length(hit.xz);
    let ring = smoothstep(0.05, 0.0, abs(fract(radial * 0.35) - 0.5) - 0.47);
    water_col += vec3<f32>(0.76, 0.58, 0.32) * ring * 0.10 * exp(-water_t * 0.05);
    let d_ptr = length(hit.xz - u.pointer_world.xz);
    water_col += vec3<f32>(0.92, 0.70, 0.34) * exp(-d_ptr * 0.65) * 0.22;

    let fog = exp(-water_t * 0.032);
    col = mix(col, water_col, fog);
  }

  // Subtle architectural vignette + ACES filmic tone map
  let vig = 1.0 - dot(in.ndc * 0.48, in.ndc * 0.48);
  col *= clamp(vig, 0.48, 1.0);
  col = aces_tonemap(col);
  return vec4<f32>(col, 1.0);
}

// ─────────────────────────────────────────────────────────────────────────────
// PASS B: 65,536 Razor-Sharp Sunlit Marble & Antique Gold Motes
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

  // True perspective world-space sizing (delicate 2px..6px sunlit motes)
  let world_radius = mix(0.018, 0.048, seed * seed) * (0.85 + min(energy, 1.2) * 0.38);
  let max_ndc = 0.0095 * max(clip_center.w, 0.1);
  let radius = min(world_radius, max_ndc);
  let corner = quad[vid];
  let offset = vec2<f32>(corner.x / aspect, corner.y) * radius;

  // Restrained Castalia palette: warm travertine, antique gold, soft sunlit glint
  let bronze = vec3<f32>(0.68, 0.48, 0.22);
  let marble = vec3<f32>(0.93, 0.85, 0.72);
  let gold   = vec3<f32>(1.00, 0.78, 0.38);

  var tint = mix(bronze, marble, seed);
  tint = mix(tint, gold, clamp(energy * 0.5, 0.0, 0.9));

  let dist = length(world_pos - u.camera_pos.xyz);
  let depth_fade = clamp(1.18 - dist * 0.042, 0.10, 1.0);

  var out: PtOut;
  out.clip = vec4<f32>(clip_center.xy + offset, clip_center.z, clip_center.w);
  out.local_uv = corner;
  // Balanced radiance: luminous golden streams without clipping solid white
  out.color = tint * (0.52 + min(energy, 1.4) * 0.38);
  out.alpha = depth_fade * mix(0.09, 0.24, clamp(energy * 0.55, 0.0, 1.0));
  return out;
}

@fragment
fn fs_particle(in: PtOut) -> @location(0) vec4<f32> {
  let r2 = dot(in.local_uv, in.local_uv);
  if (r2 > 1.0) {
    discard;
  }
  let soft = exp(-r2 * 5.2);
  let core = exp(-r2 * 18.0) * 0.5;
  return vec4<f32>(in.color * (soft + core), in.alpha * soft);
}
