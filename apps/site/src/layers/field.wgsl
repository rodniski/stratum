// Poeira guiada por uma rede neural: cada partícula roda o MLP 8 -> 16 -> 16 -> 4 inteiro, por quadro.
struct Sim { size: vec2f, dt: f32, time: f32, pointer: vec2f, dot: f32, pad: f32 };
struct Grain { pos: vec2f, vel: vec2f };

@group(0) @binding(0) var<uniform> sim: Sim;
@group(0) @binding(1) var<storage, read_write> grains: array<Grain>;
@group(0) @binding(2) var<storage, read> w: array<f32>;

fn silu(x: f32) -> f32 { return x / (1.0 + exp(-clamp(x, -12.0, 12.0))); }
// PCG: hash inteiro, sem as linhas que o truque do seno deixa num campo de pontos.
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let r = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (r >> 22u) ^ r;
}
fn unit(v: u32) -> f32 { return f32(pcg(v)) / 4294967295.0; }

fn think(input: array<f32, 8>) -> vec4f {
  var inp = input;
  var a: array<f32, 16>;
  var b: array<f32, 16>;
  for (var o = 0u; o < 16u; o++) {
    var acc = w[128u + o];
    for (var i = 0u; i < 8u; i++) { acc += w[o * 8u + i] * inp[i]; }
    a[o] = silu(acc);
  }
  for (var o = 0u; o < 16u; o++) {
    var acc = w[400u + o];
    for (var i = 0u; i < 16u; i++) { acc += w[144u + o * 16u + i] * a[i]; }
    b[o] = silu(acc);
  }
  var out = vec4f(0.0);
  for (var o = 0u; o < 4u; o++) {
    var acc = w[480u + o];
    for (var i = 0u; i < 16u; i++) { acc += w[416u + o * 16u + i] * b[i]; }
    out[o] = tanh(acc);
  }
  return out;
}

@compute @workgroup_size(64)
fn step(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&grains)) { return; }
  var g = grains[id.x];
  let p = g.pos;
  let force = think(array<f32, 8>(p.x, p.y, length(p), sin(p.x * 3.0), cos(p.y * 3.0), sim.pointer.x, sim.pointer.y, 1.0));
  g.vel = mix(g.vel, force.xy * 1.4, min(1.0, sim.dt * 4.0));
  g.pos += g.vel * sim.dt;

  // Quem sai, ou de tempos em tempos, renasce em outro ponto: o campo aparece como fluxo, não como um ralo.
  let seed = pcg(id.x ^ pcg(bitcast<u32>(sim.time)));
  if (any(abs(g.pos) > vec2f(1.05)) || unit(seed) < sim.dt * 0.3) {
    g.pos = vec2f(unit(seed + 1u), unit(seed + 2u)) * 2.0 - 1.0;
    g.vel = vec2f(0.0);
  }
  grains[id.x] = g;
}

struct Out { @builtin(position) at: vec4f, @location(0) uv: vec2f, @location(1) speed: f32 };

@group(0) @binding(0) var<uniform> view: Sim;
@group(0) @binding(1) var<storage, read> seen: array<Grain>;

@vertex
fn vert(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
  let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
  let g = seen[i];
  var out: Out;
  // O grão é um traço na direção em que anda, senão o fluxo não aparece num quadro parado.
  let speed = length(g.vel);
  let way = select(vec2f(1.0, 0.0), g.vel / max(speed, 1e-5), speed > 1e-4) * vec2f(1.0, -1.0);
  let reach = view.dot * (1.0 + sqrt(speed) * 9.0);
  let offset = way * corner.x * reach + vec2f(-way.y, way.x) * corner.y * view.dot;
  out.at = vec4f(g.pos * vec2f(1.0, -1.0) + offset / view.size, 0.0, 1.0);
  out.uv = corner;
  out.speed = sqrt(speed); // raiz: o campo lento aparece sem o rápido estourar
  return out;
}

@fragment
fn frag(in: Out) -> @location(0) vec4f {
  let alpha = (1.0 - smoothstep(0.6, 1.0, length(in.uv))) * (0.5 + 0.4 * smoothstep(0.1, 0.8, in.speed));
  let rose = mix(vec3f(0.62, 0.27, 0.36), vec3f(0.95, 0.77, 0.80), smoothstep(0.15, 1.25, in.speed));
  return vec4f(rose * alpha, alpha);
}
