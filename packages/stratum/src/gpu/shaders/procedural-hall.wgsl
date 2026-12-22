// Stratum WebGPU Path 2 ("Caminho 2") — Procedural 3D Architectural Hall
// 100% zero-asset analytical + SDF raymarched sunlit Mediterranean stone hall
// inspired by Castalia: stepped reflecting pool with cascading water sheets,
// double-height travertine colonnades, overhead angled glass skylight casting
// golden sun stripes, left atelier drafting table, right recessed library &
// ocean-view opening onto rolling Aegean waves, sculptural olive trees, and
// volumetric golden-hour god-rays.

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

@group(0) @binding(0) var<uniform> u: FrameUniforms;

struct HallOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_hall(@builtin(vertex_index) vid: u32) -> HallOut {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  var out: HallOut;
  out.clip = vec4<f32>(pos[vid], 0.9999, 1.0);
  out.ndc = pos[vid];
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Constants & Material IDs
// ─────────────────────────────────────────────────────────────────────────────

const MAT_STONE: f32      = 1.0;
const MAT_WATERFALL: f32  = 3.0;
const MAT_IRON: f32       = 4.0;
const MAT_WOOD: f32       = 5.0;
const MAT_BOOKS: f32      = 6.0;
const MAT_BARK: f32       = 7.0;
const MAT_FOLIAGE: f32    = 8.0;
const MAT_ALABASTER: f32  = 9.0;

// Golden-hour sun streaming from the upper-left & slightly toward the sea (-Z)
fn get_sun_dir() -> vec3<f32> {
  return normalize(vec3<f32>(-0.62, 0.56, -0.46));
}

// ─────────────────────────────────────────────────────────────────────────────
// Math & SDF Primitives
// ─────────────────────────────────────────────────────────────────────────────

fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn value_noise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u2 = f * f * (3.0 - 2.0 * f);
  let a = hash12(i);
  let b = hash12(i + vec2<f32>(1.0, 0.0));
  let c = hash12(i + vec2<f32>(0.0, 1.0));
  let d = hash12(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u2.x), mix(c, d, u2.x), u2.y);
}

fn fbm2(p: vec2<f32>) -> f32 {
  var val = 0.0;
  var amp = 0.5;
  var q = p;
  for (var i: i32 = 0; i < 3; i += 1) {
    val += amp * value_noise2(q);
    q = q * 2.03 + vec2<f32>(17.3, 9.7);
    amp *= 0.5;
  }
  return val;
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

fn op_u(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return select(b, a, a.x < b.x);
}

fn sd_box(p: vec3<f32>, b: vec3<f32>) -> f32 {
  let q = abs(p) - b;
  return length(max(q, vec3<f32>(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

fn sd_box_r(p: vec3<f32>, b: vec3<f32>, r: f32) -> f32 {
  let q = abs(p) - b + vec3<f32>(r);
  return length(max(q, vec3<f32>(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

fn sd_cylinder(p: vec3<f32>, r: f32, h: f32) -> f32 {
  let d = vec2<f32>(length(p.xz) - r, abs(p.y) - h);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2<f32>(0.0)));
}

fn sd_capsule(p: vec3<f32>, a: vec3<f32>, b: vec3<f32>, r1: f32, r2: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
  return length(pa - ba * h) - mix(r1, r2, h);
}

fn aces_tonemap(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

// Skylight pitched plane height across hall width
fn skylight_y(x: f32) -> f32 {
  return 7.36 - abs(x) * 0.165;
}

// ─────────────────────────────────────────────────────────────────────────────
// Architectural & Sculptural SDF Sub-Assemblies
// ─────────────────────────────────────────────────────────────────────────────

// Sculptural olive tree (gnarled trunk + boughs + soft sunlit foliage puffs)
fn map_olive_tree(p: vec3<f32>, base: vec3<f32>, mirror_x: f32, t: f32) -> vec2<f32> {
  var q = p - base;
  q.x *= mirror_x;

  // Low travertine square planter box
  let planter = sd_box_r(q - vec3<f32>(0.0, 0.20, 0.0), vec3<f32>(0.42, 0.20, 0.42), 0.03);
  var res = vec2<f32>(planter, MAT_STONE);

  // Gnarled curving trunk and 3 main boughs
  let sway = sin(t * 0.8 + base.z) * 0.015 * clamp(q.y * 0.3, 0.0, 1.0);
  let qt = q + vec3<f32>(sway, 0.0, 0.0);

  let tr1 = sd_capsule(qt, vec3<f32>(0.0, 0.32, 0.0), vec3<f32>(0.10, 1.35, -0.05), 0.15, 0.105);
  let tr2 = sd_capsule(qt, vec3<f32>(0.10, 1.35, -0.05), vec3<f32>(-0.08, 2.28, 0.06), 0.105, 0.072);
  let br1 = sd_capsule(qt, vec3<f32>(0.04, 1.85, 0.01), vec3<f32>(0.52, 2.62, -0.22), 0.072, 0.036);
  let br2 = sd_capsule(qt, vec3<f32>(-0.04, 2.02, 0.04), vec3<f32>(-0.46, 2.75, 0.26), 0.068, 0.034);
  let br3 = sd_capsule(qt, vec3<f32>(-0.08, 2.24, 0.06), vec3<f32>(0.08, 2.95, 0.24), 0.062, 0.032);

  var bark = smin(tr1, tr2, 0.12);
  bark = smin(bark, br1, 0.09);
  bark = smin(bark, br2, 0.09);
  bark = smin(bark, br3, 0.09);
  // Subtle olive-bark flute twist
  bark += sin(qt.y * 9.0 + atan2(qt.z, qt.x) * 3.0) * 0.008;
  res = op_u(res, vec2<f32>(bark, MAT_BARK));

  // Soft sunlit olive canopy clusters (organic billowy cloud puffs)
  let qc = qt + vec3<f32>(sway * 1.6, 0.0, -sway);
  let c1 = length((qc - vec3<f32>(0.02, 3.22, 0.04)) * vec3<f32>(0.85, 1.18, 0.88)) - 0.72;
  let c2 = length((qc - vec3<f32>(0.58, 2.86, -0.26)) * vec3<f32>(0.92, 1.25, 0.92)) - 0.56;
  let c3 = length((qc - vec3<f32>(-0.52, 2.94, 0.28)) * vec3<f32>(0.90, 1.22, 0.92)) - 0.54;
  let c4 = length((qc - vec3<f32>(-0.22, 3.38, -0.35)) * vec3<f32>(0.95, 1.20, 0.95)) - 0.48;
  let c5 = length((qc - vec3<f32>(0.24, 2.74, 0.42)) * vec3<f32>(0.96, 1.28, 0.95)) - 0.44;

  var canopy = smin(c1, c2, 0.28);
  canopy = smin(canopy, c3, 0.28);
  canopy = smin(canopy, c4, 0.24);
  canopy = smin(canopy, c5, 0.24);
  // Crisp leaf-cluster texture perturbation
  let leaf_disp =
    sin(qc.x * 6.5 + qc.y * 5.2) * cos(qc.z * 6.2 - qc.y * 4.4) * 0.055 +
    sin(qc.x * 13.0 - qc.z * 11.5) * 0.022;
  canopy += leaf_disp;

  res = op_u(res, vec2<f32>(canopy, MAT_FOLIAGE));
  return res;
}

// Left foreground wooden drafting table & studio stool (Stop 1 hero piece)
fn map_atelier_table(p: vec3<f32>) -> vec2<f32> {
  // Centered at (-4.82, 0.0, 0.85), angled very slightly toward the room
  let q = p - vec3<f32>(-4.82, 0.0, 0.85);

  // Tilted walnut drafting board (~10 deg pitch facing +X)
  let top_p = q - vec3<f32>(0.0, 0.90, 0.0);
  let ca = 0.9848; // cos(10 deg)
  let sa = 0.1736; // sin(10 deg)
  let tp = vec3<f32>(top_p.x * ca - top_p.y * sa, top_p.x * sa + top_p.y * ca, top_p.z);
  let board = sd_box_r(tp, vec3<f32>(0.54, 0.032, 0.94), 0.012);

  // Sculpted A-frame architectural trestle legs (mirrored in Z)
  let lz = abs(q.z) - 0.68;
  let leg_l = sd_capsule(vec3<f32>(q.x, q.y, lz), vec3<f32>(-0.40, 0.02, 0.0), vec3<f32>(-0.24, 0.88, 0.0), 0.036, 0.032);
  let leg_r = sd_capsule(vec3<f32>(q.x, q.y, lz), vec3<f32>( 0.40, 0.02, 0.0), vec3<f32>( 0.24, 0.82, 0.0), 0.036, 0.032);
  let brace = sd_box_r(vec3<f32>(q.x, q.y - 0.34, lz), vec3<f32>(0.32, 0.028, 0.028), 0.008);
  let stretcher = sd_box_r(q - vec3<f32>(0.0, 0.34, 0.0), vec3<f32>(0.032, 0.032, 0.68), 0.008);

  // Studio drafting stool in front of the table
  let qs = p - vec3<f32>(-3.88, 0.0, 1.28);
  let seat = sd_cylinder(qs - vec3<f32>(0.0, 0.56, 0.0), 0.20, 0.026);
  let sp = vec3<f32>(abs(qs.x), qs.y, abs(qs.z));
  let sleg = sd_capsule(sp, vec3<f32>(0.16, 0.01, 0.16), vec3<f32>(0.10, 0.55, 0.10), 0.022, 0.018);

  var wood_d = min(board, min(leg_l, leg_r));
  wood_d = min(wood_d, min(brace, stretcher));
  wood_d = min(wood_d, min(seat, sleg));
  var res = vec2<f32>(wood_d, MAT_WOOD);

  // Architectural drafting sheet & miniature travertine scale model on the board
  let sheet = sd_box(tp - vec3<f32>(0.02, 0.038, 0.05), vec3<f32>(0.36, 0.006, 0.58));
  let maquette_base = sd_box_r(tp - vec3<f32>(-0.10, 0.095, -0.42), vec3<f32>(0.16, 0.055, 0.16), 0.008);
  let maquette_top = sd_cylinder(tp - vec3<f32>(-0.10, 0.185, -0.42), 0.075, 0.065);
  let alabaster_d = min(sheet, min(maquette_base, maquette_top));
  res = op_u(res, vec2<f32>(alabaster_d, MAT_ALABASTER));

  // Slender bronze desk lamp arm at far corner of table
  let lamp_base = sd_cylinder(tp - vec3<f32>(-0.34, 0.055, 0.66), 0.075, 0.02);
  let lamp_stem = sd_capsule(tp, vec3<f32>(-0.34, 0.06, 0.66), vec3<f32>(-0.22, 0.44, 0.56), 0.014, 0.012);
  let lamp_head = sd_cylinder(tp - vec3<f32>(-0.18, 0.44, 0.54), 0.085, 0.032);
  let lamp_d = min(lamp_base, min(lamp_stem, lamp_head));
  res = op_u(res, vec2<f32>(lamp_d, MAT_IRON));

  return res;
}

// Recessed right-wall library bookshelves (mezzanine + ground-floor flanking alcoves)
fn map_library_shelves(p: vec3<f32>) -> vec2<f32> {
  // Exact Lipschitz bounding clip for mezzanine bay + flanking ground-floor bays
  let clip_mezz = sd_box(p - vec3<f32>(6.02, 4.73, 0.0), vec3<f32>(0.34, 1.30, 8.45));
  let clip_gnd_outer = sd_box(p - vec3<f32>(6.02, 1.58, 0.0), vec3<f32>(0.34, 1.40, 8.45));
  let clip_gnd = max(clip_gnd_outer, 2.32 - abs(p.z));
  let clip_all = min(clip_mezz, clip_gnd);

  let in_mezz = p.y > 3.25;

  // Horizontal shelves repeating every 0.42m in Y
  let y_local = p.y - select(0.18, 3.44, in_mezz);
  let y_cell = y_local - 0.42 * floor(y_local / 0.42);
  let shelf_y = abs(y_cell - 0.02) - 0.020;
  let shelf_x = abs(p.x - 5.98) - 0.28;
  let shelf_d = max(shelf_x, shelf_y);

  // Vertical wooden bookcase dividers every 1.15m in Z
  let z_cell = p.z - 1.15 * floor(p.z / 1.15);
  let div_z = abs(z_cell - 0.025) - 0.024;
  let div_d = max(abs(p.x - 6.00) - 0.26, div_z);

  let wood_d = max(min(shelf_d, div_d), clip_all);

  // Recessed books sitting cleanly on each shelf with varied tops
  let book_id = floor(p.z * 9.0) + floor(p.y * 2.4) * 37.0;
  let book_h = 0.24 + hash12(vec2<f32>(book_id, 3.17)) * 0.11;
  let book_depth = 0.15 + hash12(vec2<f32>(book_id, 7.91)) * 0.05;
  let bx = abs(p.x - (6.22 - book_depth * 0.5)) - book_depth * 0.5;
  let by = max(0.04 - y_cell, y_cell - (0.04 + book_h));
  let books_d = max(max(bx, by), clip_all);

  return op_u(vec2<f32>(wood_d, MAT_WOOD), vec2<f32>(books_d, MAT_BOOKS));
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Architectural Scene SDF
// ─────────────────────────────────────────────────────────────────────────────

fn map_scene(p: vec3<f32>, t: f32) -> vec2<f32> {
  var res = vec2<f32>(100.0, MAT_STONE);
  let ax = abs(p.x);
  let az = abs(p.z);

  // ── 1. Floor, Walkways, & Stepped Central Basin ────────────────────────────
  var d_stone = 100.0;

  // Left & right travertine walkways (x in [1.74, 6.65], y <= 0.0)
  let walk_lr = sd_box(vec3<f32>(ax - 4.20, p.y + 0.60, p.z - 0.80), vec3<f32>(2.46, 0.60, 10.60));
  // Rear floor behind lower pool (z >= 7.62)
  let walk_back = sd_box(p - vec3<f32>(0.0, -0.60, 9.52), vec3<f32>(1.90, 0.60, 1.90));
  // Far sea-terrace threshold beyond upper pool (z in [-10.0, -8.82])
  let walk_far = sd_box(p - vec3<f32>(0.0, -0.54, -9.42), vec3<f32>(6.65, 0.66, 0.60));
  d_stone = min(walk_lr, min(walk_back, walk_far));

  // Stepped basin curbs flanking the central water channel (x = +-1.83)
  let curb_upper = sd_box_r(vec3<f32>(ax - 1.84, p.y - 0.14, p.z + 5.70), vec3<f32>(0.14, 0.17, 3.16), 0.02);
  let curb_mid   = sd_box_r(vec3<f32>(ax - 1.84, p.y - 0.04, p.z + 0.25), vec3<f32>(0.14, 0.10, 2.34), 0.02);
  let curb_low   = sd_box_r(vec3<f32>(ax - 1.84, p.y - 0.02, p.z - 4.86), vec3<f32>(0.14, 0.09, 2.82), 0.02);
  let curb_end   = sd_box_r(p - vec3<f32>(0.0, -0.02, 7.68), vec3<f32>(1.96, 0.09, 0.14), 0.02);
  d_stone = min(d_stone, min(min(curb_upper, curb_mid), min(curb_low, curb_end)));

  // Submerged stone basin beds & 2 stepped weir walls (evaluated near center channel)
  if (ax < 2.25 && p.y < 0.75) {
    let bed_upper = sd_box(p - vec3<f32>(0.0, -0.35, -5.70), vec3<f32>(1.78, 0.30, 3.18));
    let bed_mid   = sd_box(p - vec3<f32>(0.0, -0.56, -0.25), vec3<f32>(1.78, 0.30, 2.32));
    let bed_low   = sd_box(p - vec3<f32>(0.0, -0.78,  4.84), vec3<f32>(1.78, 0.30, 2.84));
    // Step 1 weir wall (z = -2.58, top at y = 0.21) & Step 2 weir wall (z = 2.02, top at y = -0.01)
    let weir_1 = sd_box_r(p - vec3<f32>(0.0, -0.10, -2.62), vec3<f32>(1.78, 0.31, 0.11), 0.025);
    let weir_2 = sd_box_r(p - vec3<f32>(0.0, -0.32,  1.98), vec3<f32>(1.78, 0.31, 0.11), 0.025);
    d_stone = min(d_stone, min(min(bed_upper, min(bed_mid, bed_low)), min(weir_1, weir_2)));
  }

  // ── 2. Outer Perimeter Walls (with Right-Side Ocean-View Opening) ──────────
  // Left continuous wall (x = -6.45)
  let wall_left = sd_box(p - vec3<f32>(-6.50, 3.30, 0.90), vec3<f32>(0.24, 3.55, 10.60));
  // Back wall behind Stop 0 (z = +11.35)
  let wall_back = sd_box(p - vec3<f32>(0.0, 3.60, 11.40), vec3<f32>(6.80, 3.90, 0.26));

  // Right wall split cleanly around the wide ocean-view opening (z in [-2.05, 2.05], y in [0.20, 2.98])
  let wall_r_south = sd_box(p - vec3<f32>(6.50, 3.30,  6.72), vec3<f32>(0.24, 3.55, 4.68));
  let wall_r_north = sd_box(p - vec3<f32>(6.50, 3.30, -5.78), vec3<f32>(0.24, 3.55, 3.74));
  let wall_r_upper = sd_box(p - vec3<f32>(6.50, 4.92,  0.00), vec3<f32>(0.24, 1.92, 2.18));
  // Sunlit stone sill & beveled jambs framing the ocean window
  let win_sill = sd_box_r(p - vec3<f32>(6.28, 0.08, 0.0), vec3<f32>(0.42, 0.14, 2.18), 0.025);
  let win_jamb = sd_box_r(vec3<f32>(p.x - 6.26, p.y - 1.60, abs(p.z) - 2.10), vec3<f32>(0.34, 1.48, 0.14), 0.02);

  d_stone = min(d_stone, min(wall_left, wall_back));
  d_stone = min(d_stone, min(min(wall_r_south, wall_r_north), wall_r_upper));
  d_stone = min(d_stone, min(win_sill, win_jamb));

  // Recessed wall pilasters along outer walls (aligned with colonnade bays)
  let z_bay = min(abs(az - 2.2), min(abs(az - 5.6), abs(az - 9.0)));
  let pilaster = sd_box(vec3<f32>(ax - 6.18, p.y - 3.25, z_bay), vec3<f32>(0.22, 3.28, 0.24));
  d_stone = min(d_stone, pilaster);

  // ── 3. Double-Height Colonnade & Mezzanine Balcony Slabs ───────────────────
  // Mezzanine deck slabs on left & right (y in [3.10, 3.38])
  let mezz_slab = sd_box_r(vec3<f32>(ax - 5.48, p.y - 3.24, p.z - 0.60), vec3<f32>(0.96, 0.15, 10.10), 0.025);
  // Upper longitudinal cornice beam above mezzanine colonnade (seals cleanly to sloped eave)
  let upper_beam = sd_box_r(vec3<f32>(ax - 4.74, p.y - 6.32, p.z - 0.60), vec3<f32>(0.28, 0.28, 10.20), 0.025);

  // Colonnade piers at x = +-4.75, z = +-2.2, +-5.6, +-9.0
  let qp_pier = vec3<f32>(ax - 4.75, p.y, z_bay);
  let pier_low = sd_box_r(qp_pier - vec3<f32>(0.0, 1.56, 0.0), vec3<f32>(0.22, 1.56, 0.22), 0.028);
  let pier_cap = sd_box_r(qp_pier - vec3<f32>(0.0, 3.00, 0.0), vec3<f32>(0.28, 0.09, 0.28), 0.02);
  let pier_base = sd_box_r(qp_pier - vec3<f32>(0.0, 0.12, 0.0), vec3<f32>(0.28, 0.12, 0.28), 0.02);
  let pier_up = sd_box_r(qp_pier - vec3<f32>(0.0, 4.74, 0.0), vec3<f32>(0.17, 1.38, 0.17), 0.022);
  let pier_up_cap = sd_box_r(qp_pier - vec3<f32>(0.0, 6.04, 0.0), vec3<f32>(0.23, 0.08, 0.23), 0.018);

  var d_piers = min(min(pier_low, min(pier_cap, pier_base)), min(pier_up, pier_up_cap));
  // Clip pier repetition cleanly inside hall length
  d_piers = max(d_piers, az - 9.45);
  d_stone = min(d_stone, min(min(mezz_slab, upper_beam), d_piers));

  // ── 4. Far End Peristyle Fluted Columns (z = -9.2) Opening to the Sea ──────
  // 4 tall fluted columns at x = +-1.95 and x = +-3.65, supporting far lintel
  let far_lintel = sd_box_r(p - vec3<f32>(0.0, 6.20, -9.20), vec3<f32>(6.55, 0.30, 0.36), 0.03);
  d_stone = min(d_stone, far_lintel);

  let d_far_box = sd_box(p - vec3<f32>(0.0, 3.10, -9.20), vec3<f32>(4.25, 3.25, 0.65));
  if (d_far_box < d_stone) {
    let x_col = min(abs(ax - 1.95), abs(ax - 3.65));
    let qc = vec3<f32>(x_col, p.y - 3.00, p.z + 9.20);
    let ang = atan2(qc.z, max(qc.x, 0.0001));
    let fluting = cos(ang * 14.0) * 0.014;
    let shaft = sd_cylinder(qc, 0.29 + fluting, 2.86);
    let col_plinth = sd_box_r(vec3<f32>(x_col, p.y - 0.14, p.z + 9.20), vec3<f32>(0.37, 0.14, 0.37), 0.02);
    let col_cap = sd_box_r(vec3<f32>(x_col, p.y - 5.84, p.z + 9.20), vec3<f32>(0.38, 0.10, 0.38), 0.02);
    d_stone = min(d_stone, min(shaft, min(col_plinth, col_cap)));
  }

  // ── 5. Overhead Angled Skylight Roof Coffered Side Eaves ───────────────────
  let roof_y = skylight_y(p.x);
  // Solid travertine side ceiling eaves (|x| >= 3.72) following the pitched roof
  let eave_slab = max((abs(p.y - (roof_y + 0.14)) - 0.18) * 0.986, 3.72 - ax);
  let eave_clipped = max(eave_slab, max(ax - 6.85, max(-9.55 - p.z, p.z - 11.40)));
  // Skylight frame border beams along x = +-3.72
  let sky_curb = sd_box_r(vec3<f32>(ax - 3.72, p.y - (skylight_y(3.72) + 0.04), p.z - 0.80), vec3<f32>(0.18, 0.22, 10.30), 0.02);
  d_stone = min(d_stone, min(eave_clipped, sky_curb));

  res = vec2<f32>(d_stone, MAT_STONE);

  // ── 6. Skylight Transverse Mullions & Ridge Beams (cast sun stripes!) ──────
  if (p.y > 5.8 && ax < 4.1 && p.z > -9.4 && p.z < 11.2) {
    let sky_dy = p.y - roof_y;
    // Transverse mullions spaced every 1.75m along Z
    let z_mull = (p.z + 0.875) - 1.75 * floor((p.z + 0.875) / 1.75) - 0.875;
    let mull_trans = max(abs(sky_dy) - 0.12, abs(z_mull) - 0.065);
    // Longitudinal ridge beam (x = 0) & two intermediate purlins (|x| = 1.85)
    let x_purl = min(ax, abs(ax - 1.85));
    let mull_long = max(abs(sky_dy - 0.02) - 0.09, x_purl - 0.055);
    var d_mull = min(mull_trans, mull_long);
    d_mull = max(d_mull, max(ax - 3.76, max(-9.15 - p.z, p.z - 11.0)));
    res = op_u(res, vec2<f32>(d_mull, MAT_IRON));
  }

  // ── 7. Mezzanine Wrought-Iron Balcony Railings ─────────────────────────────
  let d_rail_box = sd_box(vec3<f32>(ax - 4.66, p.y - 3.82, p.z - 0.40), vec3<f32>(0.22, 0.52, 9.60));
  if (d_rail_box < res.x) {
    let rx = abs(ax - 4.66);
    let top_rail = max(rx - 0.028, abs(p.y - 4.24) - 0.026);
    let mid_rail = max(rx - 0.018, abs(p.y - 4.06) - 0.014);
    let bot_rail = max(rx - 0.022, abs(p.y - 3.46) - 0.018);
    // Fine repeating vertical iron balusters every 0.24m
    let z_bal = (p.z + 0.12) - 0.24 * floor((p.z + 0.12) / 0.24) - 0.12;
    let baluster = max(length(vec2<f32>(rx, z_bal)) - 0.013, abs(p.y - 3.85) - 0.39);
    var d_rail = min(min(top_rail, mid_rail), min(bot_rail, baluster));
    d_rail = max(d_rail, abs(p.z - 0.20) - 9.05);
    res = op_u(res, vec2<f32>(d_rail, MAT_IRON));
  }

  // ── 8. Animated Cascading Water Sheets on the 2 Basin Steps ────────────────
  if (ax < 2.25 && p.y < 0.85 && p.y > -0.65) {
    // Waterfall 1: cascading from upper pool (y=0.24, z=-2.55) to middle pool (y=0.02, z=-2.36)
    let h1 = clamp((0.24 - p.y) / 0.22, 0.0, 1.0);
    let z_curve1 = -2.55 + sqrt(h1 + 0.01) * 0.19;
    let ripple1 = sin(p.x * 11.0 + t * 5.2) * 0.012 + cos(p.y * 18.0 + t * 8.5) * 0.008;
    let wf1 = max(
      max(ax - 1.66, abs(p.z - z_curve1 - ripple1) - 0.028),
      abs(p.y - 0.13) - 0.12
    );

    // Waterfall 2: cascading from middle pool (y=0.02, z=2.05) to lower pool (y=-0.20, z=2.24)
    let h2 = clamp((0.02 - p.y) / 0.22, 0.0, 1.0);
    let z_curve2 = 2.05 + sqrt(h2 + 0.01) * 0.19;
    let ripple2 = sin(p.x * 12.0 - t * 4.8 + 1.7) * 0.012 + cos(p.y * 19.0 + t * 8.0) * 0.008;
    let wf2 = max(
      max(ax - 1.66, abs(p.z - z_curve2 - ripple2) - 0.028),
      abs(p.y + 0.09) - 0.12
    );
    res = op_u(res, vec2<f32>(min(wf1, wf2), MAT_WATERFALL));
  }

  // ── 9. Left Atelier Drafting Table & Stool (Stop 1) ────────────────────────
  let d_table_box = sd_box(p - vec3<f32>(-4.55, 0.72, 0.95), vec3<f32>(1.15, 0.95, 1.25));
  if (d_table_box < res.x) {
    res = op_u(res, map_atelier_table(p));
  }

  // ── 10. Right Recessed Library Bookshelves (Stop 2) ────────────────────────
  let d_lib_box = sd_box(p - vec3<f32>(6.02, 3.12, 0.0), vec3<f32>(0.42, 3.10, 8.65));
  if (d_lib_box < res.x) {
    res = op_u(res, map_library_shelves(p));
  }

  // ── 11. Low Wooden Meditation Bench Near Ocean Window (Stop 3 accent) ──────
  let d_bench_box = sd_box(p - vec3<f32>(5.28, 0.28, -1.62), vec3<f32>(0.46, 0.34, 0.62));
  if (d_bench_box < res.x) {
    let qb = p - vec3<f32>(5.28, 0.0, -1.62);
    let btop = sd_box_r(qb - vec3<f32>(0.0, 0.42, 0.0), vec3<f32>(0.28, 0.038, 0.48), 0.015);
    let bleg = sd_box_r(vec3<f32>(qb.x, qb.y - 0.20, abs(qb.z) - 0.36), vec3<f32>(0.24, 0.20, 0.036), 0.01);
    res = op_u(res, vec2<f32>(min(btop, bleg), MAT_WOOD));
  }

  // ── 12. Two Sculptural Olive Trees Flanking the Stepped Basin ──────────────
  let d_tree_l = sd_box(p - vec3<f32>(-2.78, 2.05, -3.25), vec3<f32>(1.45, 2.25, 1.35));
  if (d_tree_l < res.x) {
    res = op_u(res, map_olive_tree(p, vec3<f32>(-2.78, 0.0, -3.25), 1.0, t));
  }
  let d_tree_r = sd_box(p - vec3<f32>(2.78, 2.05, -4.35), vec3<f32>(1.45, 2.25, 1.35));
  if (d_tree_r < res.x) {
    res = op_u(res, map_olive_tree(p, vec3<f32>(2.78, 0.0, -4.35), -1.0, t));
  }

  return res;
}

fn calc_normal(p: vec3<f32>, t: f32) -> vec3<f32> {
  let e = vec2<f32>(0.0035, -0.0035);
  return normalize(
    e.xyy * map_scene(p + e.xyy, t).x +
    e.yyx * map_scene(p + e.yyx, t).x +
    e.yxy * map_scene(p + e.yxy, t).x +
    e.xxx * map_scene(p + e.xxx, t).x
  );
}

// Fast soft shadows (casts crisp skylight stripes, colonnade & olive tree shadows)
fn calc_soft_shadow(ro: vec3<f32>, rd: vec3<f32>, t: f32) -> f32 {
  var res = 1.0;
  var dist = 0.07;
  for (var i: i32 = 0; i < 18; i += 1) {
    let p = ro + rd * dist;
    // Left the hall envelope upward or outward -> unoccluded sky!
    if (p.y > 7.75 || p.z < -9.85 || p.x > 6.95) {
      break;
    }
    let h = map_scene(p, t).x;
    res = min(res, 7.5 * h / dist);
    dist += clamp(h, 0.045, 0.55);
    if (res < 0.03 || dist > 16.5) {
      break;
    }
  }
  return clamp(res, 0.06, 1.0);
}

// Fast 4-tap SDF Ambient Occlusion
fn calc_ao(p: vec3<f32>, n: vec3<f32>, t: f32) -> f32 {
  var occ = 0.0;
  var sca = 1.0;
  for (var i: i32 = 1; i <= 4; i += 1) {
    let h = 0.06 + 0.16 * f32(i);
    let d = map_scene(p + n * h, t).x;
    occ += (h - d) * sca;
    sca *= 0.62;
  }
  return clamp(1.0 - 1.35 * occ, 0.18, 1.0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Exterior Golden-Hour Sky, Coastal Cliffs, & Rolling Aegean Sea
// ─────────────────────────────────────────────────────────────────────────────

fn sample_sky(rd: vec3<f32>, sun_dir: vec3<f32>) -> vec3<f32> {
  let y = clamp(rd.y, 0.0, 1.0);
  // True Mediterranean late-afternoon blue sky warming to golden amber at horizon
  let zenith = vec3<f32>(0.13, 0.30, 0.58);
  let mid_sky = vec3<f32>(0.38, 0.56, 0.76);
  let horizon_gold = vec3<f32>(1.15, 0.78, 0.44);

  var col = mix(mid_sky, zenith, pow(y, 0.55));
  let h_band = pow(1.0 - y, 4.2);
  col = mix(col, horizon_gold, h_band * 0.82);

  // Warm sun glow & crisp solar disk
  let sdot = max(dot(rd, sun_dir), 0.0);
  col += vec3<f32>(1.25, 0.85, 0.42) * pow(sdot, 7.0) * 0.42;
  col += vec3<f32>(2.20, 1.65, 0.92) * pow(sdot, 96.0) * 0.95;

  // Soft golden-hour cirrus wisps high in the sky
  if (rd.y > 0.04) {
    let cloud_uv = rd.xz / (rd.y + 0.18) * 0.85;
    let c = fbm2(cloud_uv + vec2<f32>(1.4, -0.8));
    let wisp = smoothstep(0.46, 0.80, c) * smoothstep(0.04, 0.28, rd.y);
    let cloud_col = mix(vec3<f32>(0.96, 0.80, 0.62), vec3<f32>(1.35, 1.05, 0.68), pow(sdot, 2.5));
    col = mix(col, cloud_col, wisp * 0.36);
  }
  return col;
}

fn sample_exterior(ro: vec3<f32>, rd: vec3<f32>, sun_dir: vec3<f32>, t: f32) -> vec3<f32> {
  var col = sample_sky(rd, sun_dir);

  // Sunlit distant Mediterranean limestone coastal cliffs rising on the far left & right horizon
  // (keeps central sea vista open while framing the bay organically)
  let az_ang = atan2(rd.x, -rd.z);
  let hl1 = (az_ang + 0.46) * 2.6;
  let hl2 = (az_ang + 0.82) * 3.1;
  let hr1 = (az_ang - 0.68) * 3.4;
  let hr2 = (az_ang - 1.52) * 2.2;
  let left_headland = exp(-(hl1 * hl1)) * 0.135 + exp(-(hl2 * hl2)) * 0.165;
  let right_island  = exp(-(hr1 * hr1)) * 0.095 + exp(-(hr2 * hr2)) * 0.075;
  let cliff_ridge = (left_headland + right_island) *
                    (0.78 + 0.22 * sin(az_ang * 19.0) * cos(az_ang * 7.0));
  let horizon_y = -0.025;

  if (rd.y > horizon_y && rd.y < horizon_y + cliff_ridge) {
    let h_frac = clamp((rd.y - horizon_y) / max(cliff_ridge, 0.001), 0.0, 1.0);
    let strata = sin(h_frac * 22.0 + sin(az_ang * 24.0) * 1.4) * 0.5 + 0.5;
    // Warm sunlit golden limestone faces with cool blue-violet aerial haze
    let cliff_lit = mix(vec3<f32>(0.42, 0.34, 0.28), vec3<f32>(0.88, 0.68, 0.44), strata * 0.65 + h_frac * 0.35);
    let haze_col = mix(vec3<f32>(0.76, 0.64, 0.52), vec3<f32>(0.52, 0.62, 0.74), 0.35);
    let cliff_col = mix(cliff_lit, haze_col, 0.46 - h_frac * 0.18);
    let edge_aa = 1.0 - smoothstep(horizon_y + cliff_ridge - 0.004, horizon_y + cliff_ridge, rd.y);
    col = mix(col, cliff_col, edge_aa);
  }

  // Rolling sunlit Aegean sea plane at y = -1.75
  if (rd.y < -0.004) {
    let sea_t = (-1.75 - ro.y) / rd.y;
    if (sea_t > 0.0 && sea_t < 420.0) {
      let sp = ro + rd * sea_t;
      // Multi-directional rolling Mediterranean swells
      let w1 = sin(sp.x * 0.42 + sp.z * 0.26 + t * 1.05);
      let w2 = cos(sp.x * 0.78 - sp.z * 0.64 - t * 1.35);
      let w3 = sin((sp.x * 1.65 + sp.z * 1.42) + t * 1.85) * 0.45;
      let w4 = cos((sp.x * 3.10 - sp.z * 2.40) - t * 2.15) * 0.22;
      let dist_atten = exp(-sea_t * 0.0075);
      let nx = (w1 * 0.048 + w3 * 0.036 + w4 * 0.022) * dist_atten;
      let nz = (w2 * 0.052 - w3 * 0.032 + w4 * 0.020) * dist_atten;
      let sea_n = normalize(vec3<f32>(nx, 1.0, nz));

      let refl_rd = reflect(rd, sea_n);
      let refl_sky = sample_sky(vec3<f32>(refl_rd.x, max(refl_rd.y, 0.02), refl_rd.z), sun_dir);
      let fresnel = 0.05 + 0.95 * pow(clamp(1.0 - max(dot(-rd, sea_n), 0.0), 0.0, 1.0), 4.2);

      // Rich Aegean teal-sapphire deep water with sunlit scatter near crests
      let deep_sea = vec3<f32>(0.025, 0.135, 0.235);
      let crest_scatter = vec3<f32>(0.06, 0.29, 0.34) * clamp(w1 * 0.5 + 0.5, 0.0, 1.0);
      var sea_col = mix(deep_sea + crest_scatter * 0.42, refl_sky * 0.92, clamp(fresnel, 0.0, 1.0));

      // Sparkling golden sun shimmer across rolling wave crests
      let spec_glint = pow(max(dot(refl_rd, sun_dir), 0.0), 96.0);
      let spec_broad = pow(max(dot(refl_rd, sun_dir), 0.0), 16.0);
      sea_col += vec3<f32>(1.45, 1.05, 0.54) * (spec_glint * 1.65 + spec_broad * 0.24);

      // Soft sunlit foam streaks on swell crests
      let foam = smoothstep(0.68, 0.95, (w1 * 0.5 + w2 * 0.5) * 0.5 + 0.5) * dist_atten * 0.18;
      sea_col = mix(sea_col, vec3<f32>(0.96, 0.90, 0.80), foam);

      // Horizon atmospheric merge
      let sea_fog = 1.0 - exp(-sea_t * 0.0068);
      col = mix(sea_col, sample_sky(vec3<f32>(rd.x, 0.01, rd.z), sun_dir), clamp(sea_fog, 0.0, 1.0));
    }
  }

  return col;
}

// ─────────────────────────────────────────────────────────────────────────────
// Analytical Stepped Pool Water Intersection & Shading
// ─────────────────────────────────────────────────────────────────────────────

struct WaterHit {
  t: f32,
  level: i32,
};

fn intersect_pool_water(ro: vec3<f32>, rd: vec3<f32>) -> WaterHit {
  var hit: WaterHit;
  hit.t = 999.0;
  hit.level = -1;
  if (abs(rd.y) < 0.0005) {
    return hit;
  }

  // Level 0: Upper basin (y = 0.24, z in [-8.85, -2.55])
  let t0 = (0.24 - ro.y) / rd.y;
  if (t0 > 0.05 && t0 < hit.t) {
    let p0 = ro + rd * t0;
    if (abs(p0.x) < 1.72 && p0.z > -8.85 && p0.z < -2.55) {
      hit.t = t0;
      hit.level = 0;
    }
  }

  // Level 1: Middle basin (y = 0.02, z in [-2.55, 2.05])
  let t1 = (0.02 - ro.y) / rd.y;
  if (t1 > 0.05 && t1 < hit.t) {
    let p1 = ro + rd * t1;
    if (abs(p1.x) < 1.72 && p1.z >= -2.55 && p1.z < 2.05) {
      hit.t = t1;
      hit.level = 1;
    }
  }

  // Level 2: Lower foreground basin (y = -0.20, z in [2.05, 7.62])
  let t2 = (-0.20 - ro.y) / rd.y;
  if (t2 > 0.05 && t2 < hit.t) {
    let p2 = ro + rd * t2;
    if (abs(p2.x) < 1.72 && p2.z >= 2.05 && p2.z < 7.62) {
      hit.t = t2;
      hit.level = 2;
    }
  }

  return hit;
}

// Fast reflection color for the hall reflecting pool (skylight stripes + warm colonnade + sky)
fn sample_hall_reflection(ro: vec3<f32>, rd: vec3<f32>, sun_dir: vec3<f32>, t: f32) -> vec3<f32> {
  // Trace a lightweight 18-step reflection ray to capture skylight mullions, columns & olive canopies
  var march = 0.14;
  var hit_mat = -1.0;
  var hit_p = ro;
  for (var i: i32 = 0; i < 18; i += 1) {
    let p = ro + rd * march;
    if (p.y > 7.6 || p.z < -9.8 || abs(p.x) > 6.8) {
      break;
    }
    let h = map_scene(p, t);
    if (h.x < 0.025) {
      hit_mat = h.y;
      hit_p = p;
      break;
    }
    march += max(h.x * 1.05, 0.06);
    if (march > 18.0) {
      break;
    }
  }

  if (hit_mat < 0.0) {
    return sample_exterior(ro, rd, sun_dir, t);
  }
  if (hit_mat == MAT_IRON) {
    return vec3<f32>(0.09, 0.075, 0.065);
  }
  if (hit_mat == MAT_FOLIAGE) {
    return vec3<f32>(0.24, 0.28, 0.14);
  }
  // Warm bounced sunlit travertine reflection
  let lit_side = clamp((hit_p.x + 3.0) * 0.14, 0.15, 1.0);
  return mix(vec3<f32>(0.24, 0.19, 0.14), vec3<f32>(0.82, 0.64, 0.40), lit_side);
}

// ─────────────────────────────────────────────────────────────────────────────
// Solid Material Shading (Travertine, Wood, Books, Iron, Olive Trees, Cascades)
// ─────────────────────────────────────────────────────────────────────────────

fn shade_solid(
  p: vec3<f32>,
  n: vec3<f32>,
  rd: vec3<f32>,
  mat: f32,
  sun_dir: vec3<f32>,
  t: f32,
) -> vec3<f32> {
  let sh = calc_soft_shadow(p + n * 0.025, sun_dir, t);
  let ao = calc_ao(p, n, t);
  let ndl = max(dot(n, sun_dir), 0.0);
  let view_dir = -rd;
  let half_v = normalize(sun_dir + view_dir);
  let ndh = max(dot(n, half_v), 0.0);
  let fresnel = pow(clamp(1.0 - max(dot(n, view_dir), 0.0), 0.0, 1.0), 3.4);

  var albedo = vec3<f32>(0.68, 0.59, 0.47);
  var rough = 0.65;
  var emissive = vec3<f32>(0.0);
  var spec_tint = vec3<f32>(1.0, 0.86, 0.64);
  var sss = vec3<f32>(0.0);

  if (mat == MAT_STONE) {
    // Warm Mediterranean travertine veining + honed floor tile joints
    let vein = fbm2(vec2<f32>(p.x * 1.15 + p.z * 0.72, p.y * 2.4 + sin(p.z * 0.6) * 0.5));
    let bands = sin(p.y * 5.2 + vein * 4.5) * 0.5 + 0.5;
    albedo = mix(vec3<f32>(0.54, 0.44, 0.34), vec3<f32>(0.84, 0.74, 0.60), vein * 0.55 + bands * 0.45);
    rough = 0.58;

    // Large architectural honed travertine floor tiles on horizontal floor surfaces
    if (n.y > 0.85 && p.y < 0.35) {
      let tile_uv = p.xz * 0.78;
      let tile_id = floor(tile_uv);
      let tf = fract(tile_uv);
      let seam_x = smoothstep(0.0, 0.022, tf.x) * smoothstep(0.0, 0.022, 1.0 - tf.x);
      let seam_z = smoothstep(0.0, 0.022, tf.y) * smoothstep(0.0, 0.022, 1.0 - tf.y);
      let seam = seam_x * seam_z;
      let tile_var = hash12(tile_id) * 0.14 - 0.07;
      albedo = albedo * (0.94 + tile_var);
      albedo = mix(albedo * 0.52, albedo, seam);
      rough = mix(0.85, 0.32, seam);

      // Subtle wet sheen along basin curbs
      let near_water = (1.0 - smoothstep(1.72, 2.15, abs(p.x))) * step(p.z, 7.85);
      albedo *= mix(1.0, 0.82, near_water * 0.6);
      rough = mix(rough, 0.18, near_water * 0.7);
    }

    // Subtle stone block coursing on walls
    if (abs(n.x) > 0.75 || abs(n.z) > 0.75) {
      let cy = fract(p.y * 1.25);
      let cz = fract((p.z + p.x) * 0.55 + floor(p.y * 1.25) * 0.5);
      let joint = smoothstep(0.0, 0.022, cy) * smoothstep(0.0, 0.018, cz);
      albedo = mix(albedo * 0.76, albedo, joint);
    }
  } else if (mat == MAT_WATERFALL) {
    // Animated cascading liquid sheet with sunlit frothy foam
    let flow = fbm2(vec2<f32>(p.x * 5.5, p.y * 10.0 + t * 5.8));
    let lip1 = 1.0 - smoothstep(0.0, 0.06, abs(p.y - 0.22));
    let lip2 = 1.0 - smoothstep(0.0, 0.06, abs(p.y - 0.00));
    let lip3 = 1.0 - smoothstep(0.0, 0.06, abs(p.y + 0.20));
    let foam_band = smoothstep(0.32, 0.78, flow) + lip1 * 0.65 + lip2 * 0.65 + lip3 * 0.75;
    albedo = mix(vec3<f32>(0.24, 0.44, 0.48), vec3<f32>(0.98, 0.94, 0.86), clamp(foam_band, 0.0, 1.0));
    rough = 0.12;
    emissive = vec3<f32>(0.22, 0.24, 0.22) * clamp(foam_band, 0.0, 1.0);
  } else if (mat == MAT_IRON) {
    // Dark antique architectural bronze / wrought iron
    albedo = vec3<f32>(0.11, 0.095, 0.082);
    rough = 0.28;
    spec_tint = vec3<f32>(0.88, 0.72, 0.48);
  } else if (mat == MAT_WOOD) {
    // Warm Mediterranean walnut & oiled cedar wood grain
    let grain = fbm2(vec2<f32>(p.z * 6.5 + p.x * 2.0, p.y * 3.0));
    albedo = mix(vec3<f32>(0.22, 0.13, 0.075), vec3<f32>(0.42, 0.26, 0.14), grain);
    rough = 0.38;
  } else if (mat == MAT_BOOKS) {
    // Recessed library book spines: rich archival linen, ochre, umber, olive, muted terracotta
    let bid = floor(p.z * 9.0) + floor(p.y * 2.4) * 37.0;
    let r1 = hash12(vec2<f32>(bid, 1.73));
    let r2 = hash12(vec2<f32>(bid, 5.41));
    let c_umber = vec3<f32>(0.26, 0.18, 0.13);
    let c_linen = vec3<f32>(0.68, 0.58, 0.44);
    let c_ochre = vec3<f32>(0.54, 0.36, 0.16);
    let c_olive = vec3<f32>(0.24, 0.28, 0.18);
    let spine = mix(mix(c_umber, c_linen, r1), mix(c_ochre, c_olive, r2), step(0.48, r1));
    let spine_gap = smoothstep(0.0, 0.12, fract(p.z * 9.0));
    albedo = spine * (0.65 + 0.35 * spine_gap);
    rough = 0.78;
    // Warm architectural library alcove cove glow tucked inside the shelves
    emissive = vec3<f32>(0.44, 0.26, 0.10) * 0.28;
  } else if (mat == MAT_BARK) {
    let bark_n = fbm2(vec2<f32>(atan2(p.z, p.x) * 4.0, p.y * 4.5));
    albedo = mix(vec3<f32>(0.22, 0.19, 0.15), vec3<f32>(0.44, 0.39, 0.32), bark_n);
    rough = 0.88;
  } else if (mat == MAT_FOLIAGE) {
    // Silvery-sage Mediterranean olive leaves catching warm golden light
    let leaf_n = fbm2(p.xz * 3.8 + p.y * 2.9);
    albedo = mix(vec3<f32>(0.18, 0.24, 0.13), vec3<f32>(0.46, 0.50, 0.32), leaf_n);
    rough = 0.72;
    // Golden translucent subsurface scatter through olive canopy edges
    let wrap_sun = clamp((dot(n, sun_dir) + 0.65) / 1.65, 0.0, 1.0);
    let back_lit = pow(max(dot(view_dir, -sun_dir), 0.0), 3.0);
    sss = vec3<f32>(0.64, 0.58, 0.22) * (wrap_sun * 0.28 + back_lit * 0.35) * (0.4 + 0.6 * sh);
  } else if (mat == MAT_ALABASTER) {
    albedo = vec3<f32>(0.90, 0.84, 0.73);
    rough = 0.42;
  }

  // Lighting: Direct golden-hour sunlight + Mediterranean sky fill + warm travertine floor bounce
  let sun_radiance = vec3<f32>(2.35, 1.72, 1.04) * ndl * sh;
  let sky_fill = vec3<f32>(0.26, 0.34, 0.46) * (0.45 + 0.55 * n.y) * ao;
  let warm_bounce = vec3<f32>(0.52, 0.36, 0.20) * (0.35 + 0.65 * max(-n.y, 0.0)) * ao;

  // Soft sea-light bounce pouring in through the right ocean window & far sea peristyle
  let sea_prox = exp(-length(p - vec3<f32>(6.0, 1.5, 0.0)) * 0.24) +
                 exp(-max(p.z + 9.2, 0.0) * 0.28);
  let sea_fill = vec3<f32>(0.24, 0.36, 0.44) * sea_prox * 0.35 * ao;

  // Warm recessed alcove illumination inside left atelier & right library bays
  let alcove_l = exp(-abs(p.x + 5.8) * 0.95) * exp(-abs(p.z - 0.85) * 0.32) * (1.0 - smoothstep(0.6, 3.2, p.y));
  let alcove_r = exp(-abs(p.x - 5.9) * 1.15) * (smoothstep(3.1, 3.8, p.y) + step(2.2, abs(p.z)));
  let alcove_light = vec3<f32>(0.95, 0.64, 0.30) * (alcove_l * 0.42 + alcove_r * 0.24) * ao;

  // Specular highlight (Blinn-Phong)
  let spec_pow = mix(96.0, 10.0, rough);
  let spec = pow(ndh, spec_pow) * (1.0 - rough * 0.85) * sh * 0.65;

  // Responsive warm poetic glow near u.pointer_world.xyz
  let ptr_dist = length(p - u.pointer_world.xyz);
  let ptr_glow = vec3<f32>(1.05, 0.78, 0.38) * exp(-ptr_dist * 0.52) * 0.24;

  var col = albedo * (sun_radiance + sky_fill + warm_bounce + sea_fill + alcove_light)
          + spec_tint * spec
          + vec3<f32>(0.85, 0.68, 0.44) * fresnel * 0.08 * ao
          + sss
          + emissive
          + ptr_glow;

  return col;
}

// ─────────────────────────────────────────────────────────────────────────────
// Volumetric Golden God-Rays Slanting from the Overhead Skylight
// ─────────────────────────────────────────────────────────────────────────────

fn compute_god_rays(
  ro: vec3<f32>,
  rd: vec3<f32>,
  max_t: f32,
  sun_dir: vec3<f32>,
  frag_seed: f32,
) -> vec3<f32> {
  let limit = min(max_t, 16.5);
  if (limit < 0.8) {
    return vec3<f32>(0.0);
  }

  let steps: i32 = 10;
  let step_len = (limit - 0.6) / f32(steps);
  var accum = 0.0;

  // Henyey-Greenstein-like forward scattering bias toward the sun
  let phase = 0.45 + 0.55 * pow(max(dot(rd, sun_dir), 0.0), 3.0);

  for (var i: i32 = 0; i < steps; i += 1) {
    let march_t = 0.6 + (f32(i) + frag_seed) * step_len;
    let p = ro + rd * march_t;

    // Only scatter dust motes inside the sunlit interior hall volume
    if (abs(p.x) > 6.2 || p.y < 0.0 || p.y > 7.2 || p.z < -9.2 || p.z > 10.6) {
      continue;
    }

    // Project air sample upward along sun_dir onto the skylight plane (y ≈ 7.05)
    let dt_sky = (7.05 - p.y) / max(sun_dir.y, 0.15);
    let sky_hit = p + sun_dir * dt_sky;

    // Inside skylight opening? (|x| < 3.65, z in [-8.9, 10.4])
    let in_opening = (1.0 - smoothstep(3.35, 3.85, abs(sky_hit.x))) *
                     smoothstep(-9.2, -8.4, sky_hit.z) *
                     (1.0 - smoothstep(9.8, 10.7, sky_hit.z));

    if (in_opening > 0.01) {
      // Cast distinct golden light shafts between transverse skylight mullions (1.75m pitch)
      let z_mull = (sky_hit.z + 0.875) - 1.75 * floor((sky_hit.z + 0.875) / 1.75) - 0.875;
      let mull_gap = smoothstep(0.06, 0.24, abs(z_mull));
      // Soft dust density slightly richer toward the sunlit upper-mid air
      let height_w = smoothstep(0.0, 2.2, p.y) * (1.0 - smoothstep(4.5, 7.3, p.y));
      accum += in_opening * mull_gap * (0.35 + 0.65 * height_w) * step_len;
    }
  }

  return vec3<f32>(1.15, 0.84, 0.44) * accum * phase * 0.0165;
}

// ─────────────────────────────────────────────────────────────────────────────
// Fragment Main
// ─────────────────────────────────────────────────────────────────────────────

@fragment
fn fs_hall(in: HallOut) -> @location(0) vec4<f32> {
  let near_h = u.inv_view_proj * vec4<f32>(in.ndc, 0.0, 1.0);
  let far_h  = u.inv_view_proj * vec4<f32>(in.ndc, 1.0, 1.0);
  let ro = u.camera_pos.xyz;
  let rd = normalize((far_h.xyz / far_h.w) - (near_h.xyz / near_h.w));

  let motion_scale = select(1.0, 0.0, u.scene_params.w > 0.5);
  let t = u.time_params.x * motion_scale;
  let sun_dir = get_sun_dir();

  // 1. Primary SDF raymarch through the architectural hall (max 70 steps + bounding exit)
  var hit_t = 999.0;
  var hit_mat = -1.0;
  var march_t = 0.08;

  for (var i: i32 = 0; i < 70; i += 1) {
    let p = ro + rd * march_t;

    // Early bounding-box exit once ray cleanly leaves the hall envelope into the exterior sea/sky
    if (p.z < -10.3 || p.x > 7.1 || p.x < -7.1 || p.y > 7.9 || p.y < -1.4 || p.z > 12.1) {
      break;
    }

    let h = map_scene(p, t);
    let eps = 0.0022 + march_t * 0.00055;
    if (h.x < eps) {
      hit_t = march_t;
      hit_mat = h.y;
      break;
    }

    march_t += h.x * 0.90;
    if (march_t > 28.0) {
      break;
    }
  }

  // 2. Analytical intersection with the 3 stepped central reflecting pool water planes
  let water = intersect_pool_water(ro, rd);

  // Base background: exterior golden-hour Mediterranean sky, coastal cliffs & rolling Aegean sea
  var col = sample_exterior(ro, rd, sun_dir, t);
  var surface_t = 24.0;

  // 3. Resolve nearest surface (Solid Architecture vs. Translucent Reflective Pool Water)
  if (water.level >= 0 && water.t < hit_t) {
    surface_t = water.t;
    let wp = ro + rd * water.t;

    // Multi-layered animated ripples flowing gently down the basin (+Z) + pointer ripple
    let r1 = sin(wp.x * 4.2 + wp.z * 2.8 - t * 1.9);
    let r2 = cos(wp.x * 6.5 - wp.z * 5.2 - t * 2.4);
    let r3 = sin(wp.z * 9.5 - t * 3.1 + sin(wp.x * 3.0)) * 0.5;
    // Extra turbulence right below the 2 waterfall splash zones (z = -2.35 and z = 2.24)
    let splash1 = exp(-abs(wp.z + 2.34) * 2.8);
    let splash2 = exp(-abs(wp.z - 2.24) * 2.8);
    let splash = clamp(splash1 + splash2, 0.0, 1.0);
    let ripple_amp = 0.011 + splash * 0.028;

    let wn = normalize(vec3<f32>(
      (r1 * 0.6 + r2 * 0.4) * ripple_amp,
      1.0,
      (r2 * 0.5 + r3 * 0.5) * ripple_amp
    ));

    let refl_rd = reflect(rd, wn);
    let fresnel = 0.06 + 0.94 * pow(clamp(1.0 - max(dot(-rd, wn), 0.0), 0.0, 1.0), 4.2);
    let refl_col = sample_hall_reflection(wp + vec3<f32>(0.0, 0.03, 0.0), refl_rd, sun_dir, t);

    // Refracted submerged stone basin floor + animated golden caustics
    let water_depth = clamp(select(hit_t - water.t, 0.35, hit_t > 50.0), 0.05, 1.2);
    let bed_p = wp + rd * min(water_depth, 0.6);
    let bed_sh = calc_soft_shadow(wp + vec3<f32>(0.0, 0.06, 0.0), sun_dir, t);
    let caust1 = sin(bed_p.x * 7.5 + t * 1.8) * cos(bed_p.z * 7.2 - t * 1.6);
    let caust2 = sin((bed_p.x - bed_p.z) * 5.5 + t * 2.1);
    let caustics = pow(clamp((caust1 + caust2) * 0.35 + 0.55, 0.0, 1.0), 3.0) * bed_sh;

    let tile_b = smoothstep(0.0, 0.04, fract(bed_p.x * 1.1)) * smoothstep(0.0, 0.04, fract(bed_p.z * 1.1));
    let bed_stone = mix(vec3<f32>(0.16, 0.22, 0.20), vec3<f32>(0.42, 0.44, 0.34), tile_b * 0.65);
    let under_col = bed_stone * (0.45 + 0.95 * bed_sh) + vec3<f32>(0.95, 0.78, 0.42) * caustics * 0.42;

    // Depth-based teal-emerald water absorption
    let absorb = exp(-water_depth * vec3<f32>(1.45, 0.78, 0.68));
    var water_col = mix(under_col * absorb, refl_col, clamp(fresnel * 0.88 + 0.10, 0.0, 1.0));

    // Sunlit specular sparkle & waterfall splash foam
    let spec = pow(max(dot(refl_rd, sun_dir), 0.0), 110.0) * bed_sh;
    water_col += vec3<f32>(1.65, 1.22, 0.68) * spec * 1.15;

    let foam_n = fbm2(wp.xz * 6.5 - vec2<f32>(0.0, t * 2.6));
    let foam_mask = splash * smoothstep(0.28, 0.76, foam_n);
    water_col = mix(water_col, vec3<f32>(0.96, 0.91, 0.82) * (0.45 + 0.65 * bed_sh), foam_mask * 0.75);

    // Responsive warm golden shimmer near pointer_world
    let d_ptr = length(wp.xz - u.pointer_world.xz);
    water_col += vec3<f32>(1.05, 0.78, 0.38) * exp(-d_ptr * 0.75) * 0.20;

    // Subtle interior warm distance haze
    let fog = exp(-water.t * 0.018);
    col = mix(vec3<f32>(0.46, 0.37, 0.28), water_col, fog);
  } else if (hit_mat > 0.0) {
    surface_t = hit_t;
    let p = ro + rd * hit_t;
    let n = calc_normal(p, t);
    let solid_col = shade_solid(p, n, rd, hit_mat, sun_dir, t);

    // Gentle sunlit golden aerial perspective inside the hall
    let haze_col = vec3<f32>(0.54, 0.43, 0.32);
    let fog = exp(-hit_t * 0.017);
    col = mix(haze_col, solid_col, fog);
  }

  // 4. Add Volumetric Golden God-Rays Streaming from the Overhead Skylight
  let frag_seed = hash12(in.clip.xy);
  col += compute_god_rays(ro, rd, surface_t, sun_dir, frag_seed);

  // 5. Restrained architectural vignette + ACES filmic tone mapping
  let vig = 1.0 - dot(in.ndc * 0.42, in.ndc * 0.42);
  col *= clamp(vig, 0.56, 1.0);
  col = aces_tonemap(col * 0.98);

  return vec4<f32>(col, 1.0);
}
