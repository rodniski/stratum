// A trimmed splat.wgsl for a software adapter: the same projection and the same paint, with a fragment shader that has no sin, cos or exp.
// On a CPU rasterizer every pixel of every splat is expensive, and the vertex almost nothing.

struct Params {
  view: mat4x4<f32>,
  view_proj: mat4x4<f32>,
  viewport: vec4<f32>,  // largura, altura, focal, tinta
  tuning: vec4<f32>,    // LOD size gain, video on, lens x, lens y
};

struct GpuSplat {
  pos_alpha: vec4<f32>,
  cov_a: vec4<f32>,
  cov_b: vec4<f32>,
};

@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var<storage, read> splats: array<GpuSplat>;
@group(0) @binding(2) var<storage, read> order: array<u32>;
@group(0) @binding(3) var water_sampler: sampler;
@group(0) @binding(4) var water_now: texture_2d<f32>;
@group(0) @binding(5) var water_first: texture_2d<f32>;

struct Out {
  @builtin(position) clip: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) @interpolate(flat) color: vec4<f32>,
  @location(2) @interpolate(flat) firm: f32,
};

fn hash13(v: vec3<f32>) -> f32 {
  var q = fract(v * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}

@vertex
fn vs(@builtin(vertex_index) corner_id: u32, @builtin(instance_index) id: u32) -> Out {
  var corners = array<vec2<f32>, 4>(vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0));
  var out: Out;
  out.clip = vec4(0.0, 0.0, 2.0, 1.0);
  let g = splats[order[id]];
  let world = g.pos_alpha.xyz;
  let eye = (p.view * vec4(world, 1.0)).xyz;
  let depth = -eye.z;
  let clip = p.view_proj * vec4(world, 1.0);
  if (depth < 0.08 || clip.w <= 0.001) { return out; }
  let ndc = clip.xy / clip.w;
  if (max(abs(ndc.x), abs(ndc.y)) > 1.25) { return out; }

  let c = mat3x3<f32>(
    vec3(g.cov_a.x, g.cov_a.y, g.cov_a.z),
    vec3(g.cov_a.y, g.cov_a.w, g.cov_b.x),
    vec3(g.cov_a.z, g.cov_b.x, g.cov_b.y),
  );
  let f = p.viewport.z / depth;
  let r = transpose(mat3x3<f32>(p.view[0].xyz, p.view[1].xyz, p.view[2].xyz));
  let t0 = f * (r[0] + (eye.x / depth) * r[2]);
  let t1 = f * (r[1] + (eye.y / depth) * r[2]);
  let gain = p.tuning.x;
  let ct0 = c * t0;
  let a = dot(t0, ct0) * gain * gain + 0.3;
  let b = dot(t1, ct0) * gain * gain;
  let d = dot(t1, c * t1) * gain * gain + 0.3;
  let mid = 0.5 * (a + d);
  let disc = sqrt(max(0.01, (a - d) * (a - d) * 0.25 + b * b));
  let l1 = max(0.1, mid + disc);
  let l2 = max(0.1, mid - disc);
  var axis = vec2(b, l1 - a);
  axis = select(vec2(1.0, 0.0), normalize(axis), dot(axis, axis) > 1e-6);

  let seed = hash13(world * 13.7);
  let unit = p.viewport.x / 1440.0;
  let base1 = sqrt(l1) * 2.8;
  let base2 = sqrt(l2) * 2.8;
  let art = p.viewport.w * (1.0 - smoothstep(7.0 * unit, 26.0 * unit, base1));
  let curve = art * art * 0.3 + art * 0.7;
  let r1 = base1 * (1.0 + curve * (0.75 + seed * 0.6));
  let r2 = base2 * (1.0 + curve * (0.2 + seed * 0.2));
  let firm = min(p.viewport.w, 1.0) * (1.0 - smoothstep(60.0 * unit, 190.0 * unit, base1));

  let packed = bitcast<u32>(g.cov_b.z);
  var rgb = vec3(f32(packed & 255u), f32((packed >> 8u) & 255u), f32((packed >> 16u) & 255u)) / 255.0;
  if (p.tuning.y > 0.5 && g.cov_b.w > 0.05) {
    let at = vec2(world.x, -world.y) / (g.cov_b.w * p.tuning.zw) + 0.5;
    if (all(at > vec2(0.0)) && all(at < vec2(1.0))) {
      let delta = textureSampleLevel(water_now, water_sampler, at, 0.0).rgb - textureSampleLevel(water_first, water_sampler, at, 0.0).rgb;
      let wet = mix(0.28, 1.0, smoothstep(0.45, 0.58, at.y)) * smoothstep(0.035, 0.11, length(delta));
      rgb = clamp(rgb + clamp(delta, vec3(-0.28), vec3(0.28)) * wet, vec3(0.0), vec3(1.0));
    }
  }
  let luma = dot(rgb, vec3(0.299, 0.587, 0.114));
  let grouped = mix(rgb, floor(rgb * 16.0 + 0.5) / 16.0, min(firm * 0.38, 0.48));
  let glaze = mix(vec3(0.94, 0.96, 0.99), vec3(1.06, 1.01, 0.92), smoothstep(0.22, 0.78, luma));
  let sat = mix(vec3(luma), grouped, 1.0 + firm * 0.24) * glaze * (1.0 + (seed - 0.5) * 0.12 * firm);
  rgb = clamp(mix(rgb, sat, min(firm * 0.8, 0.88)), vec3(0.0), vec3(1.0));

  let corner = corners[corner_id];
  let px = axis * corner.x * r1 + vec2(-axis.y, axis.x) * corner.y * r2;
  out.clip = vec4(ndc + px * 2.0 / p.viewport.xy, 0.5, 1.0);
  out.uv = corner;
  out.color = vec4(rgb, g.pos_alpha.w);
  out.firm = firm * 0.9;
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4<f32> {
  let q = dot(in.uv, in.uv);
  let soft = max(1.0 - q, 0.0);
  let gauss = soft * soft * soft * soft;
  let t = clamp((0.92 - q) * 1.9, 0.0, 1.0);
  let alpha = in.color.a * mix(gauss, t * t * (3.0 - 2.0 * t), in.firm);
  return vec4(in.color.rgb * alpha, alpha);
}
