import * as THREE from 'three'

// ─────────────────────────────────────────────────────────────────────────────
// Battle surface damage drawn INSIDE a part's own PBR material.
//
// The old marks were separate flat planes and decals drawn unlit
// (MeshBasicMaterial / an unlit ShaderMaterial): a painted black blot for every
// hit, black ink trees for cracks and pure-white streaks for scratches. They
// ignored the arena lights, floated off curved surfaces and grew into patches
// at a distance.
//
// Here the damage is part of the surface itself: the material's own
// MeshStandard/MeshPhysical shader is extended (onBeforeCompile) so that, at
// each damaged spot, it changes the base colour, roughness, metalness and the
// shading normal before lighting runs. A crack is a narrow recessed line whose
// walls catch and lose the light, a scrape exposes bare metal that reflects the
// arena, plastic goes pale and matte where it is stressed, a dent darkens a
// touch in its bowl and is bent by the real geometry (MeshDeformer) — and
// everything responds to the lights and the camera like the rest of the part.
//
// Damage FEATURES live in uniforms (DMG_MAX per mesh), each in the mesh's own
// frame, so they ride the part, never touch another mesh and never z-fight.
// Feature layout (4 × vec4):
//   F0 = centre (mesh-local xyz), radius (world units)
//   F1 = surface normal (rotation-only local frame), kind
//   F2 = direction along the surface (same frame), seed 0..1
//   F3 = x reach / amount (0 = not there yet), y strength, z depth (world), w spare
// Kinds: 1 dent · 2 crack · 3 scratch / scrape · 4 soot (fire / blast only) · 5 pit (round impact)
// Distances are taken in the mesh's scaled frame (uDmgS), so a stretched box
// still gets round dents and straight scratches.
// ─────────────────────────────────────────────────────────────────────────────

export const DMG_MAX = 16
export const KIND = { dent: 1, crack: 2, scratch: 3, soot: 4, pit: 5 }
export const LOOK = { plastic: 0, aluminium: 1, iron: 2 }

const GLSL_COMMON = /* glsl */`
#define DMG_MAX ${DMG_MAX}
uniform vec4 uDmg[DMG_MAX * 4];
uniform int uDmgN;
uniform float uDmgLook;      // 0 plastic · 1 aluminium · 2 iron
uniform float uDmgPaint;     // 1 = a painted / coloured surface over the substrate, 0 = bare metal
uniform vec3 uDmgBare;       // exposed substrate colour (linear)
uniform vec3 uDmgS;          // mesh world scale (local → world proportions)
uniform float uDmgDentBump;  // extra apparent depth for dents the geometry could not bend finely
varying vec3 vDmgPos;
varying vec3 vDmgNrm;
`

const GLSL_FRAG = /* glsl */`
float dmgH11(float n) { return fract(sin(n * 127.1 + 0.37) * 43758.5453); }
float dmgH21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float dmgNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dmgH21(i), dmgH21(i + vec2(1.0, 0.0)), u.x), mix(dmgH21(i + vec2(0.0, 1.0)), dmgH21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float dmgFbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { s += a * dmgNoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s / 0.875; }
// Antialiased line coverage. d = distance to the centre line, w = half width,
// fw = one pixel in the same units. A line thinner than a pixel keeps a pixel
// but loses contrast in proportion (it never widens into a blot).
float dmgLine(float d, float w, float fw) {
  float we = max(w, fw * 0.75);
  return clamp((we - d) / fw + 0.5, 0.0, 1.0) * min(1.0, pow(w / we, 0.6));
}

// One crack: 3–5 main fractures running out from the impact at irregular
// angles and lengths, wobbling and kinking, tapering to fine tips; thinner
// branches start part-way out once it has been hit again. p in units of the
// crack radius R; widths are WORLD widths (a crack in a big plate is not fatter).
void dmgCrack(vec2 p, float R, float reach, float str, float seed, float fw,
              inout float core, inout float lip, inout float h) {
  float r = length(p);
  if (r > reach * 1.02 + 0.02) return;
  float a = atan(p.y, p.x);
  float N = 3.0 + floor(seed * 2.99);
  for (int set = 0; set < 2; set++) {
    float fs = float(set);
    float Nn = N * (1.0 + 1.5 * fs);
    float wob = (dmgNoise(vec2(r * 4.0 + fs * 3.1, seed * 37.0 + fs * 11.0)) - 0.5) * 0.7
              + (dmgNoise(vec2(r * 15.0, seed * 13.0 + fs)) - 0.5) * 0.22
              + (dmgNoise(vec2(r * 46.0, seed * 7.0 + fs)) - 0.5) * 0.07;   // fine kinks
    float aa = a + 0.12 * wob / max(r, 0.05);
    float sec = aa * Nn / 6.2831853 + seed * 5.0 + fs * 0.37;
    float k = floor(sec + 0.5);
    float kid = mod(k, Nn);
    float jit = (dmgH11(kid * 3.7 + seed * 17.0 + fs) - 0.5) * 0.6;      // rays at uneven angles
    float perp = abs(sec - k - jit) * 6.2831853 / Nn * r;
    float hl = dmgH11(kid + seed * 31.0 + fs * 5.0);
    float start = set == 0 ? 0.0 : mix(0.15, 0.55, dmgH11(kid * 2.9 + seed * 3.0));
    float len = set == 0 ? mix(0.3, 1.0, hl * hl) : mix(0.12, 0.4, hl);
    float exists = set == 0 ? 1.0 : step(0.45, dmgH11(kid * 4.1 + seed * 9.0)) * smoothstep(0.35, 0.7, str);
    float tip = (start + len) * reach;
    float along = (r - start) / max(tip - start, 1e-3);
    if (exists < 0.5 || along < 0.0 || along > 1.0) continue;
    float ww = (set == 0 ? 1.0 : 0.55) * (0.04 + 0.05 * str) * (0.7 + 0.6 * dmgNoise(vec2(r * 9.0, seed * 3.0 + fs)));
    float w = ww / R * pow(1.0 - along, 0.6) * smoothstep(0.0, 0.04, r);
    core = max(core, dmgLine(perp, w, fw));
    lip = max(lip, dmgLine(perp, w * 2.2, fw));
    h -= w * R * 1.6 * smoothstep(w * 2.0, 0.0, perp) * smoothstep(0.6, 2.0, w / fw);
  }
  // Brittle plastic also breaks along a partial ring around the impact.
  if (uDmgLook < 0.5 && str > 0.55) {
    float ringR = 0.38 * reach;
    float gap = step(0.58, dmgNoise(vec2(a * 2.4 + seed * 9.0, seed * 3.0)));
    float w = 0.03 * str / R;
    float d = abs(r - ringR - (dmgNoise(vec2(a * 6.0, seed)) - 0.5) * 0.05);
    core = max(core, dmgLine(d, w, fw) * gap);
    lip = max(lip, dmgLine(d, w * 2.2, fw) * gap);
  }
}

// A scrape along the travel: a few distinct grooves of uneven length, depth
// and brightness over a field of very fine scratches, and (on a hard scrape)
// paint torn off in an irregular patch. p.x along the travel, p.y across, in
// units of the scrape radius. lines = grooves (expose), fine = micro-scratches
// (finish only), chips = torn paint.
void dmgScratch(vec2 p, float R, float reach, float str, float seed, float fw,
                inout float lines, inout float fine, inout float chips, inout float h) {
  float env = 1.0 - smoothstep(0.5, 1.0, length(vec2(p.x * 0.6, p.y * 1.8)));
  if (env <= 0.0) return;
  float front = -1.7 + 3.4 * reach;                      // the scrape runs along as it forms
  float run = 1.0 - smoothstep(front - 0.25, front, p.x);
  if (run <= 0.0) return;
  float wav = (dmgNoise(vec2(p.x * 0.9, seed * 19.0)) - 0.5);
  // Grooves: ~12 lanes across, 30–60 % used, each its own length and width.
  float q = p.y * 12.0 + wav * 0.8;
  float id = floor(q), fr = abs(fract(q) - 0.5);
  float on = step(0.7 - 0.35 * str, dmgH11(id + seed * 71.0));
  float s0 = mix(-1.7, 0.6, dmgH11(id * 1.37 + seed * 3.0));
  float s1 = s0 + mix(0.4, 2.6, dmgH11(id * 2.71 + seed * 5.0));
  float seg = smoothstep(s0, s0 + 0.25, p.x) * (1.0 - smoothstep(s1 - 0.4, s1, p.x));
  float wl = (0.02 + 0.03 * dmgH11(id * 5.3 + seed)) * (0.7 + 0.6 * str) * 12.0 / R;   // half-width 0.2–0.65 mm, in lane units
  wl = min(wl, 0.22);
  float ln = dmgLine(fr, wl, fw * 12.0) * seg * on * mix(0.35, 1.0, dmgH11(id * 9.1 + seed));
  lines = max(lines, ln * env * run);
  h -= ln * env * run * 0.004 * smoothstep(1.0, 3.0, wl / (fw * 12.0));
  // Micro-scratches: dense and faint, change only the finish.
  float q2 = p.y * 70.0 + wav * 3.0;
  float on2 = step(0.5, dmgH11(floor(q2) + seed * 13.0));
  float s2 = dmgH11(floor(q2) * 1.9 + seed);
  float seg2 = smoothstep(s2 * 2.0 - 1.7, s2 * 2.0 - 1.4, p.x) * (1.0 - smoothstep(s2 * 2.0 - 0.6, s2 * 2.0 - 0.2, p.x));
  fine = max(fine, dmgLine(abs(fract(q2) - 0.5), 0.12, fw * 70.0) * on2 * seg2 * env * run);
  // Torn paint: an irregular patch along the line of heaviest contact (hard scrapes only).
  float heavy = smoothstep(0.55, 0.9, str);
  float ch = dmgFbm(vec2(p.x * 1.6, p.y * 5.0) + seed * 13.0);
  float c = smoothstep(0.66, 0.7, ch * 0.7 + env * 0.5 * heavy) * heavy;
  chips = max(chips, c * run);
}

// Light → strong: the colour, roughness, metalness and height of the damage
// at this fragment. Runs once per fragment over the mesh's features.
void dmgEval(inout vec3 col, inout float rough, inout float metal, out float hgt) {
  hgt = 0.0;
  if (uDmgN <= 0) return;
  vec3 P = vDmgPos;
  vec3 nS = normalize(vDmgNrm / uDmgS);
  // One screen pixel in world units at this fragment (uniform control flow).
  float fwW = length(fwidth(P * uDmgS)) * 0.7 + 1e-5;
  float core = 0.0, lip = 0.0, lines = 0.0, fine = 0.0, chips = 0.0, soot = 0.0, ao = 0.0, whiten = 0.0, crush = 0.0;
  for (int i = 0; i < DMG_MAX; i++) {
    if (i >= uDmgN) break;
    vec4 F0 = uDmg[i * 4], F1 = uDmg[i * 4 + 1], F2 = uDmg[i * 4 + 2], F3 = uDmg[i * 4 + 3];
    if (F3.x <= 0.0) continue;                           // not formed yet (replay of an earlier moment)
    float R = F0.w;
    vec3 rel = (P - F0.xyz) * uDmgS;
    float dist = length(rel);
    if (dist > R * 1.75) continue;
    int kind = int(F1.w + 0.5);
    vec3 n = F1.xyz;
    // Only the faces turned toward the hit: nothing wraps round an edge onto
    // a side the blow never reached.
    float face = smoothstep(0.15, 0.55, dot(nS, n));
    if (face <= 0.0) continue;
    vec3 t = F2.xyz - n * dot(F2.xyz, n);
    t = dot(t, t) > 1e-6 ? normalize(t) : normalize(cross(n, abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 b = cross(n, t);
    vec2 p = vec2(dot(rel, t), dot(rel, b)) / R;
    float fw = fwW / R;
    float seed = F2.w;
    if (kind == 1) {                                     // dent: shading of the bowl + compressed finish
      // Skewed with the blow, steeper at the rim than the geometry's smooth bowl:
      // the crease where the panel folds catches the light.
      float s = length(p - vec2(0.18, 0.0) * (1.0 - dist / R));
      float k = s < 1.0 ? (1.0 - s * s) * (1.0 - s * s) : 0.0;
      hgt -= F3.x * (0.8 * k + 0.2 * smoothstep(1.0, 0.45, s)) * uDmgDentBump * face;
      ao = max(ao, 0.2 * k * F3.y * face);
      crush = max(crush, k * F3.y * face);
      // Plastic folded hard enough whitens in broken patches round the rim (never a clean ring).
      if (uDmgLook < 0.5) whiten = max(whiten, exp(-((s - 0.72) / 0.18) * ((s - 0.72) / 0.18)) * smoothstep(0.5, 0.8, dmgFbm(p * 3.5 + seed * 11.0)) * 0.35 * smoothstep(0.5, 0.9, F3.y) * face);
      else if (F3.y > 0.55) chips = max(chips, smoothstep(0.72, 0.76, dmgFbm(p * 7.0 + seed * 21.0)) * smoothstep(0.65, 0.2, s) * (F3.y - 0.5) * 2.0 * face);
    } else if (kind == 2) {
      float c0 = 0.0, l0 = 0.0, h0 = 0.0;
      dmgCrack(p, R, F3.x, F3.y, seed, fw, c0, l0, h0);
      core = max(core, c0 * face); lip = max(lip, l0 * face); hgt += h0 * face;
    } else if (kind == 3) {
      float l0 = 0.0, f0 = 0.0, c0 = 0.0, h0 = 0.0;
      dmgScratch(p, R, F3.x, F3.y, seed, fw, l0, f0, c0, h0);
      lines = max(lines, l0 * face); fine = max(fine, f0 * face); chips = max(chips, c0 * face); hgt += h0 * R * face;
    } else if (kind == 4) {
      float s = dist / R + (dmgFbm(p * 3.0 + seed * 5.0) - 0.5) * 0.7;
      soot = max(soot, smoothstep(1.0, 0.25, s) * F3.x * face);
    } else if (kind == 5) {                              // round impact: small crater, chipped ring
      float s = dist / R;
      float k = s < 1.0 ? (1.0 - s * s) * (1.0 - s * s) : 0.0;
      hgt -= F3.z * k * F3.x * face;
      hgt += F3.z * 0.22 * exp(-((s - 0.95) / 0.14) * ((s - 0.95) / 0.14)) * F3.x * face;   // pushed-up lip
      ao = max(ao, 0.35 * smoothstep(0.38, 0.12, s) * F3.x * face);         // shadowed bottom, not a painted dot
      float ring = smoothstep(1.05, 0.75, s + (dmgFbm(p * 4.0 + seed * 9.0) - 0.5) * 0.55) * F3.x;
      chips = max(chips, ring * face * (0.55 + 0.45 * F3.y));
      crush = max(crush, k * face);
    }
  }
  float cut = max(0.0, lip - core);                      // the crack's edge, outside its dark core
  if (uDmgLook < 0.5) {
    // PLASTIC: stress whitening (paler, matte) along cracks, grooves and dent
    // rims; fine scuffs only dull the finish. No metal is ever shown.
    float w = clamp(max(max(cut * 0.5, whiten), max(lines * 0.5, chips * 0.35)), 0.0, 1.0);
    col = mix(col, col + (vec3(0.82) - col) * 0.55, w);
    rough = mix(rough, 0.92, clamp(max(max(w, fine * 0.5), crush * 0.3), 0.0, 1.0));
  } else {
    float metalLook = uDmgLook < 1.5 ? 1.0 : 0.78;       // aluminium bright, iron duller
    vec3 bare = uDmgBare;
    // Brushed streaks inside bare metal: the reflections run along the scrape.
    float streak = clamp(lines + fine * 0.6, 0.0, 1.0);
    if (uDmgPaint > 0.5) {
      // Paint scraped through to the metal, lit by the arena (not painted white).
      float ex = clamp(max(chips, lines * 0.85), 0.0, 1.0);
      col = mix(col, bare * mix(0.85, 1.05, streak), ex);
      metal = mix(metal, 0.9, ex);
      rough = mix(rough, mix(0.42, 0.22, streak) / metalLook, ex);
      rough = mix(rough, min(1.0, rough + 0.15), fine * (1.0 - ex));   // scuffed paint goes duller
      // A torn crack edge shows a sliver of metal.
      col = mix(col, bare, cut * 0.35); metal = mix(metal, 0.85, cut * 0.35);
    } else {
      // Bare metal: grooves are burnished (smoother, brighter), fine scratches
      // haze the finish, scraped patches go dull; a torn edge catches the light.
      rough = mix(rough, 0.16, lines * 0.7);
      col *= 1.0 + 0.15 * lines;
      rough = mix(rough, min(1.0, rough + 0.18), fine * 0.6);
      rough = mix(rough, min(1.0, rough + 0.3), chips * 0.6);
      rough = mix(rough, 0.3, cut * 0.5);
    }
    rough = mix(rough, min(1.0, rough + 0.12), crush);   // the compressed finish in a dent dulls
  }
  // Crack interior: a narrow shadowed gap — the part's own colour, very dark, fully rough.
  col = mix(col, col * 0.16 + vec3(0.01), core * 0.9);
  rough = mix(rough, 1.0, core);
  metal = mix(metal, 0.0, core * 0.8);
  col *= 1.0 - ao;
  // Soot (fire / blast only): dull, darker, irregular — never from a plain collision.
  col = mix(col, vec3(0.035, 0.03, 0.026), soot * 0.6);
  rough = mix(rough, 0.95, soot);
  metal *= 1.0 - soot * 0.6;
}

// Bump from a height field (screen-space derivatives), in view space.
vec3 dmgPerturb(vec3 surfPos, vec3 surfNorm, float hgt, float faceDir) {
  vec3 sx = dFdx(surfPos), sy = dFdy(surfPos);
  vec3 R1 = cross(sy, surfNorm), R2 = cross(surfNorm, sx);
  float det = dot(sx, R1) * faceDir;
  vec2 dh = vec2(dFdx(hgt), dFdy(hgt));
  vec3 grad = sign(det) * (dh.x * R1 + dh.y * R2);
  return normalize(abs(det) * surfNorm - grad);
}
`

/** The uniforms one mesh's damage lives in (shared by every material slot of that mesh). */
export function damageUniforms() {
  return {
    uDmg: { value: new Float32Array(DMG_MAX * 16) },
    uDmgN: { value: 0 },
    uDmgS: { value: new THREE.Vector3(1, 1, 1) },
    uDmgDentBump: { value: 0.35 },
  }
}

/** True if this material can carry surface damage (metal-roughness PBR). */
export function canDamage(mat) {
  return !!mat?.isMeshStandardMaterial
}

/**
 * A battle copy of `mat` whose shader draws the damage in `shared` (from
 * damageUniforms). The original material is never modified. Every copy
 * compiles to ONE shared program per material variant (customProgramCacheKey).
 * look: LOOK code of the part's build material; bare: exposed substrate colour.
 */
export function damageMaterial(mat, shared, { look = 0, bare = 0xc9ced6 } = {}) {
  const m = mat.clone()
  const own = {
    uDmgLook: { value: look },
    uDmgPaint: { value: (mat.metalness ?? 0) < 0.5 ? 1 : 0 },
    uDmgBare: { value: new THREE.Color(bare) },
  }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared, own)
    sh.vertexShader = GLSL_COMMON + sh.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  vDmgNrm = objectNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vDmgPos = transformed;')
    sh.fragmentShader = GLSL_COMMON + GLSL_FRAG + sh.fragmentShader
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  float dmgH;\n  dmgEval(diffuseColor.rgb, roughnessFactor, metalnessFactor, dmgH);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  if (uDmgN > 0) normal = dmgPerturb(-vViewPosition, normal, dmgH, faceDirection);')
  }
  m.customProgramCacheKey = () => 'cx-battle-damage-1'
  m.userData = { ...m.userData, battleDamage: true }
  return m
}
