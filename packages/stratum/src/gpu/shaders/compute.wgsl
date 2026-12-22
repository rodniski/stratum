// Stratum WebGPU Compute Shader:
// 65,536 architectural particles driven by:
//   1) Zero-copy 256-byte Zig kernel FrameUniforms
//   2) Real 3-layer Neural Network (MLP 8 -> 16 -> 16 -> 4, SiLU + Tanh)
//      reading live weights from a WebGPU storage buffer (.safetensors / PyTorch / online SGD)
//   3) Smooth 4-stop architectural morphing (Source, Atelier, Archive, Sea)

struct FrameUniforms {
  view_proj: mat4x4<f32>,
  inv_view_proj: mat4x4<f32>,
  camera_pos: vec4<f32>,
  camera_target: vec4<f32>,
  pointer: vec4<f32>,
  pointer_world: vec4<f32>,
  time_params: vec4<f32>,   // time, dt, scroll_progress, formation_pos
  scene_params: vec4<f32>,  // active_stop, prev_stop, transition_t, reduced_motion
  dom_sync_a: vec4<f32>,
  dom_sync_b: vec4<f32>,
};

struct Particle {
  pos_life: vec4<f32>, // xyz = world position, w = energy / glow
  vel_seed: vec4<f32>, // xyz = velocity, w = deterministic seed [0..1]
};

struct SimParams {
  particle_count: u32,
  neural_strength: f32,
  _pad0: f32,
  _pad1: f32,
};

@group(0) @binding(0) var<uniform> u: FrameUniforms;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read> nn_weights: array<f32>;
@group(0) @binding(3) var<uniform> sim: SimParams;

const PI: f32 = 3.14159265359;
const TAU: f32 = 6.28318530718;

const OFF_W1: u32 = 0u;
const OFF_B1: u32 = 128u;
const OFF_W2: u32 = 144u;
const OFF_B2: u32 = 400u;
const OFF_W3: u32 = 416u;
const OFF_B3: u32 = 480u;

fn silu(x: f32) -> f32 {
  return x / (1.0 + exp(-clamp(x, -12.0, 12.0)));
}

fn hash11(p_in: f32) -> f32 {
  var p = fract(p_in * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

fn hash31(seed: f32) -> vec3<f32> {
  return vec3<f32>(
    hash11(seed * 17.13 + 1.0),
    hash11(seed * 31.71 + 2.0),
    hash11(seed * 53.37 + 3.0)
  );
}

// Evaluates the 8 -> 16 -> 16 -> 4 MLP directly on the GPU per particle.
fn mlp_forward(inp: array<f32, 8>) -> vec4<f32> {
  var h1: array<f32, 16>;
  for (var o: u32 = 0u; o < 16u; o = o + 1u) {
    var acc = nn_weights[OFF_B1 + o];
    let row = OFF_W1 + o * 8u;
    for (var i: u32 = 0u; i < 8u; i = i + 1u) {
      acc += nn_weights[row + i] * inp[i];
    }
    h1[o] = silu(acc);
  }

  var h2: array<f32, 16>;
  for (var o: u32 = 0u; o < 16u; o = o + 1u) {
    var acc = nn_weights[OFF_B2 + o];
    let row = OFF_W2 + o * 16u;
    for (var i: u32 = 0u; i < 16u; i = i + 1u) {
      acc += nn_weights[row + i] * h1[i];
    }
    h2[o] = silu(acc);
  }

  var out: vec4<f32> = vec4<f32>(0.0);
  for (var o: u32 = 0u; o < 4u; o = o + 1u) {
    var acc = nn_weights[OFF_B3 + o];
    let row = OFF_W3 + o * 16u;
    for (var i: u32 = 0u; i < 16u; i = i + 1u) {
      acc += nn_weights[row + i] * h2[i];
    }
    out[o] = tanh(acc);
  }
  return out;
}

// Formation 0: "A Nascente" — classical stepped stone basin + luminous fountain arch
fn formation_source(idx: u32, seed: f32, t: f32) -> vec3<f32> {
  let r3 = hash31(seed);
  let band = idx % 10u;

  if (band < 4u) {
    // Rising central spring jet curving gracefully outward into the basin
    let phase = fract(r3.x + t * 0.14);
    let angle = r3.y * TAU + t * 0.12;
    let rad = 0.22 + phase * 3.1;
    let y = -1.1 + sin(phase * PI) * (3.1 + r3.z * 0.8);
    return vec3<f32>(cos(angle) * rad, y, sin(angle) * rad);
  } else if (band < 7u) {
    // Architectural circular colonnade / stone rotunda ribs
    let col_idx = f32(idx % 12u);
    let col_angle = (col_idx / 12.0) * TAU + 0.13;
    let ring_r = 4.6;
    let jitter = (r3.x - 0.5) * 0.22;
    let y = -1.5 + r3.y * 5.2;
    return vec3<f32>(
      cos(col_angle) * ring_r + jitter,
      y,
      sin(col_angle) * ring_r + (r3.z - 0.5) * 0.22
    );
  } else {
    // Sunlit golden dust motes & architrave halo above the rotunda
    let angle = r3.x * TAU + t * 0.04;
    let rad = 3.8 + r3.y * 1.6;
    let y = 3.5 + (r3.z - 0.5) * 0.55;
    return vec3<f32>(cos(angle) * rad, y, sin(angle) * rad);
  }
}

// Formation 1: "I · Designs" — suspended precision geometric astrolabe & drafting plinth
fn formation_atelier(idx: u32, seed: f32, t: f32) -> vec3<f32> {
  let r3 = hash31(seed);
  let band = idx % 8u;

  if (band < 3u) {
    // Concentric tilted golden astrolabe rings
    let ring = f32(idx % 3u);
    let a = r3.x * TAU + t * (0.18 + ring * 0.08);
    let rad = 2.0 + ring * 1.05;
    let tilt = 0.45 + ring * 0.55;
    let x0 = cos(a) * rad;
    let y0 = sin(a) * rad * cos(tilt);
    let z0 = sin(a) * rad * sin(tilt);
    return vec3<f32>(x0, y0 + 1.15, z0);
  } else if (band < 6u) {
    // Precision architectural grid plane (drafting table)
    let gx = floor(r3.x * 24.0) / 24.0 * 8.0 - 4.0;
    let gz = floor(r3.y * 24.0) / 24.0 * 8.0 - 4.0;
    let wave = sin(gx * 0.9 + t * 0.7) * cos(gz * 0.9 - t * 0.5) * 0.35;
    return vec3<f32>(gx, -0.95 + wave, gz);
  } else {
    // Central faceted crystal / Vetro-inspired iris core
    let phi = acos(1.0 - 2.0 * r3.x);
    let theta = TAU * r3.y + t * 0.25;
    let rad = 1.15 + 0.15 * sin(phi * 6.0 + t);
    return vec3<f32>(
      rad * sin(phi) * cos(theta),
      1.15 + rad * cos(phi),
      rad * sin(phi) * sin(theta)
    );
  }
}

// Formation 2: "II · Writing" — tall library monoliths & ink-gold flowing ribbons
fn formation_archive(idx: u32, seed: f32, t: f32) -> vec3<f32> {
  let r3 = hash31(seed);
  let band = idx % 9u;

  if (band < 6u) {
    // Six towering library stone slabs arranged in perspective gallery
    let slab = f32(idx % 6u);
    let side = select(-1.0, 1.0, (idx % 2u) == 0u);
    let depth = -4.2 + floor(slab * 0.5) * 3.1;
    let x = side * (2.6 + r3.x * 1.4);
    let y = -1.4 + r3.y * 5.0;
    let z = depth + (r3.z - 0.5) * 0.35;
    return vec3<f32>(x, y, z);
  } else {
    // Flowing golden calligraphy ribbons winding through the aisle
    let s = (r3.x - 0.5) * 11.0;
    let ribbon = f32(idx % 3u) - 1.0;
    let x = sin(s * 0.55 + t * 0.4 + ribbon * 1.4) * 1.65;
    let y = 0.9 + cos(s * 0.35 - t * 0.35 + ribbon) * 1.1 + (r3.y - 0.5) * 0.18;
    return vec3<f32>(x, y, s);
  }
}

// Formation 3: "III · Meditations" — vast sculptural Aegean sea under sunset light
fn formation_sea(idx: u32, seed: f32, t: f32) -> vec3<f32> {
  let r3 = hash31(seed);
  let band = idx % 10u;

  if (band < 8u) {
    let x = (r3.x - 0.5) * 15.0;
    let z = (r3.y - 0.5) * 14.0 - 2.0;
    let w1 = sin(x * 0.52 + t * 0.75) * 0.45;
    let w2 = cos(z * 0.44 - t * 0.55 + x * 0.18) * 0.38;
    let w3 = sin((x + z) * 0.95 + t * 1.1) * 0.14;
    return vec3<f32>(x, -0.75 + w1 + w2 + w3, z);
  } else {
    // Distant rising sunset mist over the horizon
    let x = (r3.x - 0.5) * 14.0;
    let z = -7.5 - r3.y * 4.0;
    let y = -0.3 + r3.z * 3.6 + sin(t * 0.3 + x) * 0.25;
    return vec3<f32>(x, y, z);
  }
}

fn target_position(idx: u32, seed: f32, t: f32, progress: f32, scene_mode: f32) -> vec3<f32> {
  let r3 = hash31(seed);

  // Mode 0 (Native WebGPU Splat Hall): golden skylight dust motes + rising waterfall mist
  // positioned inside the SHARP metric hall coordinates (z in [-9.0, -1.6])
  if (scene_mode < 0.5) {
    let band = idx % 10u;
    if (band < 4u) {
      // Mist & sunlit droplets rising gently above the stepped central stone waterfall
      let phase = fract(r3.x + t * 0.11);
      let x = (r3.y - 0.5) * 1.9;
      let z = -2.4 - r3.z * 5.2;
      let y = -1.15 + phase * 1.15 + sin(t * 0.8 + x * 2.0) * 0.08;
      return vec3<f32>(x, y, z);
    } else {
      // Sunbeams of warm dust motes drifting diagonally down from the glass skylight
      let x = (r3.x - 0.5) * 6.8;
      let y = -1.1 + r3.y * 3.4 + sin(t * 0.25 + seed * TAU) * 0.18;
      let z = -1.8 - r3.z * 6.8;
      return vec3<f32>(x, y, z);
    }
  }

  // Mode 1 (Procedural 3D Hall): sunlit motes & cascading water mist inside the procedural interior
  let band = idx % 10u;
  if (band < 4u) {
    let phase = fract(r3.x + t * 0.14);
    let x = (r3.y - 0.5) * 2.8;
    let z = -4.5 + r3.z * 10.0;
    let y = 0.05 + phase * 1.65;
    return vec3<f32>(x, y, z);
  } else {
    let x = (r3.x - 0.5) * 10.5;
    let y = 0.4 + r3.y * 5.2 + sin(t * 0.3 + seed * TAU) * 0.25;
    let z = -7.5 + r3.z * 14.5;
    return vec3<f32>(x, y, z);
  }
}

@compute @workgroup_size(128)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= sim.particle_count) {
    return;
  }

  var p = particles[idx];
  let seed = p.vel_seed.w;
  let reduced = u.scene_params.w > 0.5;
  let t = select(u.time_params.x, 0.0, reduced);
  let dt = clamp(u.time_params.y, 0.001, 0.033);
  let progress = u.time_params.z;
  let scene_mode = u.time_params.w;

  var pos = p.pos_life.xyz;
  var vel = p.vel_seed.xyz;

  // 1. Target atmospheric formation spring attraction
  let goal = target_position(idx, seed, t, progress, scene_mode);
  let to_goal = goal - pos;
  var acc = to_goal * 4.8;

  // 2. Real 3-layer Neural Field (MLP) evaluated directly on the GPU!
  let ptr = u.pointer_world.xyz;
  let to_ptr = pos - ptr;
  let dist_ptr = length(to_ptr);

  var nn_in: array<f32, 8>;
  nn_in[0] = clamp(pos.x * 0.22, -2.0, 2.0);
  nn_in[1] = clamp(pos.y * 0.25, -2.0, 2.0);
  nn_in[2] = clamp(pos.z * 0.22, -2.0, 2.0);
  nn_in[3] = sin(t * 0.45 + seed * TAU);
  nn_in[4] = cos(t * 0.35 + pos.y * 0.6);
  nn_in[5] = clamp(to_ptr.x * 0.25, -1.5, 1.5);
  nn_in[6] = clamp(to_ptr.z * 0.25, -1.5, 1.5);
  nn_in[7] = progress / 3.0;

  let nn_out = mlp_forward(nn_in);
  let nn_gain = select(sim.neural_strength, 0.0, reduced);
  acc += nn_out.xyz * (2.6 * nn_gain);

  // 3. Tactile 3D pointer swirl & repulsion
  if (!reduced && dist_ptr < 3.4) {
    let falloff = (1.0 - dist_ptr / 3.4);
    let falloff2 = falloff * falloff;
    let dir = normalize(to_ptr + vec3<f32>(0.001, 0.05, 0.001));
    let swirl = vec3<f32>(-dir.z, 0.35, dir.x);
    let boost = 1.0 + u.pointer_world.w * 0.14;
    acc += (dir * 5.2 + swirl * 4.6) * falloff2 * boost;
  }

  // Semi-implicit Euler integration with smooth viscous drag
  if (reduced) {
    pos = mix(pos, goal, 0.25);
    vel = vec3<f32>(0.0);
  } else {
    vel = (vel + acc * dt) * exp(-3.4 * dt);
    pos += vel * dt;
  }

  let speed = length(vel);
  let energy = clamp(speed * 0.32 + nn_out.w * 0.4 + 0.35, 0.05, 1.8);

  particles[idx].pos_life = vec4<f32>(pos, energy);
  particles[idx].vel_seed = vec4<f32>(vel, seed);
}
