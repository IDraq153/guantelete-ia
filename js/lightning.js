// lightning.js (Agent B2) - pooled procedural lightning, gauntlet storm choreography, fist + equip detectors.
//
// Rendering: each pooled bolt is ONE mesh (one draw call). Every path segment is a "cross" of two ribbon quads
// (so it is visible from any angle without needing the camera), drawn twice: a wide soft halo (bolt colour)
// and a thinner white-blue core. Additive blending, soft gradient texture, no shadows, no per-frame allocation
// (all buffers/scratch objects are preallocated; paths are regenerated in place on each flicker).

import * as THREE from 'three';

const MAIN_SEG = 32;           // max main-path segments (power of two)
const BR_SEG = 8;              // segments per branch (power of two)
const MAX_BR = 4;              // max branches per bolt
const MAX_SEG = MAIN_SEG + MAX_BR * BR_SEG;
const PTS_MAIN = MAIN_SEG + 1;
const PTS_BR = BR_SEG + 1;
const PTS_TOTAL = PTS_MAIN + MAX_BR * PTS_BR;
const VERTS_PER_SEG = 16;      // 2 layers (halo, core) x 2 crossed quads x 4 verts
const HALO_W = 5.0;
const CORE_W = 1.3;
const POOL_SIZE = 12;

let sharedTex = null;
let sharedIndex = null;
let sharedUV = null;

function getGradientTexture() {
  if (sharedTex) return sharedTex;
  const w = 32;
  const data = new Uint8Array(w * 4);
  for (let i = 0; i < w; i++) {
    const t = Math.abs((i + 0.5) / w - 0.5) * 2;       // 0 centre .. 1 edge
    const v = Math.pow(Math.max(0, 1 - t), 1.6);
    const b = Math.round(v * 255);
    data[i * 4] = b; data[i * 4 + 1] = b; data[i * 4 + 2] = b; data[i * 4 + 3] = b;
  }
  const tex = new THREE.DataTexture(data, w, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedTex = tex;
  return tex;
}

function getSharedIndex() {
  if (sharedIndex) return sharedIndex;
  const idx = new Uint16Array(MAX_SEG * VERTS_PER_SEG / 4 * 6);
  let k = 0;
  for (let s = 0; s < MAX_SEG; s++) {
    for (let q = 0; q < 4; q++) {
      const b = s * VERTS_PER_SEG + q * 4;
      idx[k++] = b; idx[k++] = b + 1; idx[k++] = b + 2;
      idx[k++] = b; idx[k++] = b + 2; idx[k++] = b + 3;
    }
  }
  sharedIndex = new THREE.BufferAttribute(idx, 1);
  return sharedIndex;
}

function getSharedUV() {
  if (sharedUV) return sharedUV;
  const uv = new Float32Array(MAX_SEG * VERTS_PER_SEG * 2);
  let k = 0;
  for (let v = 0; v < MAX_SEG * VERTS_PER_SEG; v += 4) {
    uv[k++] = 0; uv[k++] = 0;
    uv[k++] = 1; uv[k++] = 0;
    uv[k++] = 1; uv[k++] = 1;
    uv[k++] = 0; uv[k++] = 1;
  }
  sharedUV = new THREE.BufferAttribute(uv, 2);
  return sharedUV;
}

// ---------------------------------------------------------------- path generation (no allocation)

// Midpoint displacement from A to B, n segments (power of two), written to pts at point index `off`.
function genPath(pts, off, n, ax, ay, az, bx, by, bz, jag) {
  const o0 = off * 3, o1 = (off + n) * 3;
  pts[o0] = ax; pts[o0 + 1] = ay; pts[o0 + 2] = az;
  pts[o1] = bx; pts[o1 + 1] = by; pts[o1 + 2] = bz;
  let dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (len < 1e-7) {
    for (let i = 1; i < n; i++) {
      const o = (off + i) * 3;
      pts[o] = ax; pts[o + 1] = ay; pts[o + 2] = az;
    }
    return;
  }
  const il = 1 / len;
  dx *= il; dy *= il; dz *= il;
  // u = normalize(d x ref), v = d x u
  let rx = 0, ry = 0, rz = 0;
  if (Math.abs(dy) < 0.9) ry = 1; else rx = 1;
  let ux = dy * rz - dz * ry, uy = dz * rx - dx * rz, uz = dx * ry - dy * rx;
  const iu = 1 / Math.sqrt(ux * ux + uy * uy + uz * uz);
  ux *= iu; uy *= iu; uz *= iu;
  const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
  for (let step = n >> 1; step >= 1; step >>= 1) {
    const amp = len * jag * (step / n);
    for (let i = step; i < n; i += step * 2) {
      const pa = (off + i - step) * 3, pb = (off + i + step) * 3, o = (off + i) * 3;
      const r1 = (Math.random() * 2 - 1) * amp, r2 = (Math.random() * 2 - 1) * amp;
      pts[o] = (pts[pa] + pts[pb]) * 0.5 + ux * r1 + vx * r2;
      pts[o + 1] = (pts[pa + 1] + pts[pb + 1]) * 0.5 + uy * r1 + vy * r2;
      pts[o + 2] = (pts[pa + 2] + pts[pb + 2]) * 0.5 + uz * r1 + vz * r2;
    }
  }
}

// Write the 16 verts of segment `seg` (halo cross + core cross) for the path segment ia -> ib.
function ribbon(pos, seg, pts, ia, ib, wa, wb) {
  const a = ia * 3, c = ib * 3;
  const ax = pts[a], ay = pts[a + 1], az = pts[a + 2];
  const bx = pts[c], by = pts[c + 1], bz = pts[c + 2];
  let dx = bx - ax, dy = by - ay, dz = bz - az;
  const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
  let o = seg * VERTS_PER_SEG * 3;
  if (l < 1e-8) {
    for (let k = 0; k < VERTS_PER_SEG; k++) { pos[o++] = ax; pos[o++] = ay; pos[o++] = az; }
    return;
  }
  const il = 1 / l;
  dx *= il; dy *= il; dz *= il;
  let rx = 0, ry = 0, rz = 0;
  if (Math.abs(dy) < 0.9) ry = 1; else rx = 1;
  let p1x = dy * rz - dz * ry, p1y = dz * rx - dx * rz, p1z = dx * ry - dy * rx;
  const ip = 1 / Math.sqrt(p1x * p1x + p1y * p1y + p1z * p1z);
  p1x *= ip; p1y *= ip; p1z *= ip;
  const p2x = dy * p1z - dz * p1y, p2y = dz * p1x - dx * p1z, p2z = dx * p1y - dy * p1x;
  for (let layer = 0; layer < 2; layer++) {
    const m = layer === 0 ? HALO_W : CORE_W;
    const w0 = wa * m, w1 = wb * m;
    for (let q = 0; q < 2; q++) {
      const px = q ? p2x : p1x, py = q ? p2y : p1y, pz = q ? p2z : p1z;
      pos[o++] = ax - px * w0; pos[o++] = ay - py * w0; pos[o++] = az - pz * w0;
      pos[o++] = ax + px * w0; pos[o++] = ay + py * w0; pos[o++] = az + pz * w0;
      pos[o++] = bx + px * w1; pos[o++] = by + py * w1; pos[o++] = bz + pz * w1;
      pos[o++] = bx - px * w1; pos[o++] = by - py * w1; pos[o++] = bz - pz * w1;
    }
  }
}

// ---------------------------------------------------------------- lightning pool

export function createLightning(scene) {
  const tex = getGradientTexture();
  const idxAttr = getSharedIndex();
  const uvAttr = getSharedUV();
  const bolts = [];

  const group = new THREE.Group();
  group.name = 'lightning';
  scene.add(group);

  for (let i = 0; i < POOL_SIZE; i++) {
    const pos = new Float32Array(MAX_SEG * VERTS_PER_SEG * 3);
    const col = new Float32Array(MAX_SEG * VERTS_PER_SEG * 3);
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(col, 3);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', colAttr);
    geo.setAttribute('uv', uvAttr);
    geo.setIndex(idxAttr);
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, vertexColors: true, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 20;
    group.add(mesh);
    bolts.push({
      mesh, geo, mat, pos, col, posAttr, colAttr,
      pts: new Float32Array(PTS_TOTAL * 3),
      active: false, age: 0, dur: 0.3, flickT: 0, flick: 1,
      fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, tz: 0, len: 0,
      width: 0.004, nBr: 0, mainN: 16, jag: 0.25,
      color: new THREE.Color(),
    });
  }

  // pooled flash light (intensity is animated; the light itself stays in the scene to avoid shader recompiles)
  const light = new THREE.PointLight(0x88bbff, 0, 4, 2);
  light.name = 'lightning-flash';
  scene.add(light);
  let flashLevel = 0;
  const flashColor = new THREE.Color();

  function acquire() {
    let worst = null, worstK = -1;
    for (let i = 0; i < bolts.length; i++) {
      const b = bolts[i];
      if (!b.active) return b;
      const k = b.age / b.dur;
      if (k > worstK) { worstK = k; worst = b; }
    }
    return worst;
  }

  function setColors(b) {
    const c = b.color, col = b.col;
    const hr = c.r * 0.7, hg = c.g * 0.7, hb = c.b * 0.7;
    const cr = 0.78 + c.r * 0.22, cg = 0.86 + c.g * 0.14, cb = 1.0;
    let o = 0;
    for (let s = 0; s < MAX_SEG; s++) {
      for (let v = 0; v < 8; v++) { col[o++] = hr; col[o++] = hg; col[o++] = hb; }
      for (let v = 0; v < 8; v++) { col[o++] = cr; col[o++] = cg; col[o++] = cb; }
    }
    b.colAttr.needsUpdate = true;
  }

  function regen(b) {
    const pts = b.pts, pos = b.pos, w = b.width;
    const mainN = b.mainN;
    genPath(pts, 0, mainN, b.fx, b.fy, b.fz, b.tx, b.ty, b.tz, b.jag);
    let seg = 0;
    for (let i = 0; i < mainN; i++) {
      const s0 = i / mainN, s1 = (i + 1) / mainN;
      ribbon(pos, seg++, pts, i, i + 1, w * (1 - 0.4 * s0), w * (1 - 0.4 * s1));
    }
    const len = b.len;
    const ndx = len > 1e-7 ? (b.tx - b.fx) / len : 0;
    const ndy = len > 1e-7 ? (b.ty - b.fy) / len : 0;
    const ndz = len > 1e-7 ? (b.tz - b.fz) / len : 0;
    for (let j = 0; j < b.nBr; j++) {
      const si = 2 + Math.floor(Math.random() * (mainN - 4));
      const o = si * 3;
      const sx = pts[o], sy = pts[o + 1], sz = pts[o + 2];
      let dx = ndx * 0.6 + (Math.random() * 2 - 1) * 0.8;
      let dy = ndy * 0.6 + (Math.random() * 2 - 1) * 0.8;
      let dz = ndz * 0.6 + (Math.random() * 2 - 1) * 0.8;
      const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const bl = len * (0.1 + Math.random() * 0.2) / dl;
      dx *= bl; dy *= bl; dz *= bl;
      const off = PTS_MAIN + j * PTS_BR;
      genPath(pts, off, BR_SEG, sx, sy, sz, sx + dx, sy + dy, sz + dz, 0.3);
      for (let i = 0; i < BR_SEG; i++) {
        const s0 = i / BR_SEG, s1 = (i + 1) / BR_SEG;
        ribbon(pos, seg++, pts, off + i, off + i + 1, w * 0.55 * (1 - 0.85 * s0), w * 0.55 * (1 - 0.85 * s1));
      }
    }
    b.geo.setDrawRange(0, seg * 24);
    b.posAttr.needsUpdate = true;
  }

  function strike(from, to, opts) {
    const b = acquire();
    const o = opts || null;
    b.fx = from.x; b.fy = from.y; b.fz = from.z;
    b.tx = to.x; b.ty = to.y; b.tz = to.z;
    const dx = b.tx - b.fx, dy = b.ty - b.fy, dz = b.tz - b.fz;
    b.len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    b.mainN = b.len > 0.6 ? 32 : (b.len > 0.15 ? 16 : 8);
    b.color.set(o && o.color !== undefined ? o.color : 0x6fb4ff);
    b.width = o && o.width !== undefined ? o.width : 0.004;
    const br = o && o.branches !== undefined ? o.branches : 2;
    b.nBr = br < 0 ? 0 : (br > MAX_BR ? MAX_BR : Math.round(br));
    b.dur = Math.max(0.05, o && o.duration !== undefined ? o.duration : 0.35);
    b.jag = o && o.jag !== undefined ? o.jag : 0.25;
    b.age = 0;
    b.flickT = 0.03 + Math.random() * 0.04;
    b.flick = 1;
    b.active = true;
    b.mesh.visible = true;
    b.mat.opacity = 0;
    setColors(b);
    regen(b);
    const fl = o && o.flash !== undefined ? o.flash : 0;
    if (fl > 0) flash(to, b.color, fl);
  }

  // Trigger the pooled flash light at a world position (intensity decays quickly; strongest call wins).
  function flash(pos, color, intensity) {
    light.position.copy(pos);
    if (color !== undefined && color !== null) { flashColor.set(color); light.color.copy(flashColor); }
    if (intensity > flashLevel) flashLevel = intensity;
  }

  function update(dt) {
    for (let i = 0; i < bolts.length; i++) {
      const b = bolts[i];
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.dur) {
        b.active = false;
        b.mesh.visible = false;
        b.mat.opacity = 0;
        continue;
      }
      b.flickT -= dt;
      if (b.flickT <= 0) {
        b.flickT = 0.03 + Math.random() * 0.05;
        regen(b);
        b.flick = 0.6 + Math.random() * 0.4;
        if (Math.random() < 0.12) b.flick *= 0.25;
      }
      const k = b.age / b.dur;
      const rise = Math.min(1, b.age / 0.025);
      let fall = 1;
      if (k > 0.3) { fall = 1 - (k - 0.3) / 0.7; fall = fall * Math.sqrt(fall); }
      b.mat.opacity = rise * fall * b.flick;
    }
    if (flashLevel > 0.005) {
      flashLevel *= Math.exp(-dt * 8);
      light.intensity = flashLevel * (0.75 + Math.random() * 0.25);
    } else {
      flashLevel = 0;
      light.intensity = 0;
    }
  }

  function clear() {
    for (let i = 0; i < bolts.length; i++) {
      bolts[i].active = false; bolts[i].mesh.visible = false; bolts[i].mat.opacity = 0;
    }
    flashLevel = 0; light.intensity = 0;
  }

  return { strike, flash, update, clear, group, light };
}

// ---------------------------------------------------------------- gauntlet storm choreography

const COLORS = [0x6fb4ff, 0x8fe6ff, 0xa38cff, 0xbfe0ff, 0x7fa8ff];
const FINGER_TIPS = ['thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'];
const KNUCKLES = [
  'thumb-phalanx-proximal', 'index-finger-phalanx-proximal', 'middle-finger-phalanx-proximal',
  'ring-finger-phalanx-proximal', 'pinky-finger-phalanx-proximal',
];

const EV_SKY = 0, EV_CRAWL = 1, EV_FINGERS = 2, EV_FLARE = 3, EV_FIST_ARC = 4, EV_FIST_OUT = 5, EV_OPEN = 6;
const EV_MAX = 64;

export function createGauntletStorm(lightning, gauntlet, hand, options) {
  const useGlow = !!(options && options.glow);   // opt-in: pulse gauntlet.setAllGlow on equip impact

  const O = { color: 0x6fb4ff, width: 0.004, branches: 2, duration: 0.3, flash: 0, jag: 0.25 };
  const W = new THREE.Vector3(), AX = new THREE.Vector3(), AY = new THREE.Vector3(), AZ = new THREE.Vector3();
  const Q = new THREE.Quaternion();
  const V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3();

  const evT = new Float32Array(EV_MAX);
  const evK = new Int8Array(EV_MAX);
  const evA = new Float32Array(EV_MAX);
  let evN = 0;
  let clock = 0;
  let fistClosed = false;
  let idleT = 0;
  let glowLevel = 0;

  const rnd = Math.random;
  const pickColor = () => COLORS[(rnd() * COLORS.length) | 0];

  function addEvent(delay, kind, a) {
    if (evN >= EV_MAX) return;
    evT[evN] = clock + delay; evK[evN] = kind; evA[evN] = a || 0;
    evN++;
  }
  function removeEvent(i) {
    evN--;
    evT[i] = evT[evN]; evK[i] = evK[evN]; evA[i] = evA[evN];
  }
  function clearEvents(minKind, maxKind) {
    for (let i = 0; i < evN;) {
      if (evK[i] >= minKind && evK[i] <= maxKind) removeEvent(i); else i++;
    }
  }

  function frame() {
    const j = hand && hand.joints && hand.joints.wrist;
    if (!j || j.visible === false || (hand && hand.visible === false)) return false;
    j.getWorldPosition(W);
    j.getWorldQuaternion(Q);
    AX.set(1, 0, 0).applyQuaternion(Q);
    AY.set(0, 1, 0).applyQuaternion(Q);
    AZ.set(0, 0, 1).applyQuaternion(Q);   // toward the elbow
    return true;
  }

  // point on the bracer surface: s metres from the wrist toward the elbow, theta around (0 = dorsal)
  function bracerPoint(out, s, theta) {
    const r = 0.034 + 0.05 * s;
    out.copy(W).addScaledVector(AZ, s - 0.006)
      .addScaledVector(AX, (r + 0.005) * Math.sin(theta))
      .addScaledVector(AY, (0.85 * r + 0.005) * Math.cos(theta));
    return out;
  }

  function jointPos(name, out) {
    const j = hand && hand.joints && hand.joints[name];
    if (!j || j.visible === false) return false;
    j.getWorldPosition(out);
    return true;
  }

  function randUnit(out) {
    out.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
    if (out.lengthSq() < 1e-4) out.set(0, 1, 0);
    return out.normalize();
  }

  function arc(a, b, width, dur, branches, flash) {
    O.color = pickColor(); O.width = width; O.duration = dur; O.branches = branches; O.flash = flash || 0; O.jag = 0.3;
    lightning.strike(a, b, O);
  }

  function bracerArc(sMax, small) {
    const s0 = 0.02 + rnd() * sMax;
    const th = rnd() * Math.PI * 2;
    bracerPoint(V1, s0, th);
    bracerPoint(V2, Math.min(0.22, Math.max(0, s0 + (rnd() - 0.5) * 0.09)), th + (rnd() - 0.5) * 1.4);
    arc(V1, V2, small ? 0.0009 : 0.0013, 0.1 + rnd() * 0.12, rnd() < 0.4 ? 1 : 0, 0.12);
  }

  function fingerArc() {
    const i = 1 + ((rnd() * 4) | 0);              // index..pinky
    if (!jointPos(FINGER_TIPS[i], V1)) return;
    const r = rnd();
    if (r < 0.55) {
      const k = i < 4 ? i + 1 : i - 1;
      if (!jointPos(FINGER_TIPS[k], V2)) return;
    } else if (r < 0.8) {
      if (!jointPos(FINGER_TIPS[0], V2)) return;
    } else {
      bracerPoint(V2, 0.03 + rnd() * 0.1, rnd() * Math.PI * 2);
    }
    arc(V1, V2, 0.0013, 0.12 + rnd() * 0.1, 0, 0.1);
  }

  function runEvent(kind, a) {
    if (!frame()) return;
    switch (kind) {
      case EV_SKY: {
        const big = a >= 6;
        V1.set(W.x + (big ? 0 : (rnd() - 0.5) * 0.9), W.y + 2.5, W.z + (big ? 0 : (rnd() - 0.5) * 0.9));
        if (big) bracerPoint(V2, 0.1, 0); else bracerPoint(V2, 0.02 + rnd() * 0.18, rnd() * Math.PI * 2);
        O.color = pickColor();
        O.width = big ? 0.014 : 0.006 + rnd() * 0.002;
        O.branches = big ? 4 : 2 + ((rnd() * 2) | 0);
        O.duration = big ? 0.6 : 0.3 + rnd() * 0.1;
        O.flash = big ? 5 : 2;
        O.jag = 0.2;
        lightning.strike(V1, V2, O);
        break;
      }
      case EV_CRAWL: {
        // arcs crawl along the bracer, from the elbow end toward the wrist as a goes 0 -> 1
        const s0 = 0.04 + (1 - a) * 0.16;
        for (let n = 0; n < 2; n++) {
          const th = rnd() * Math.PI * 2;
          bracerPoint(V1, s0 + rnd() * 0.03, th);
          bracerPoint(V2, Math.max(0, s0 - 0.05 - rnd() * 0.03), th + (rnd() - 0.5) * 1.6);
          arc(V1, V2, 0.0012, 0.12 + rnd() * 0.1, rnd() < 0.5 ? 1 : 0, 0.15);
        }
        break;
      }
      case EV_FINGERS: {
        const n = a > 0 ? a : 2;
        for (let i = 0; i < n; i++) fingerArc();
        break;
      }
      case EV_FLARE: {
        bracerPoint(V3, 0.08, 0);
        lightning.flash(V3, 0xcfe4ff, 6);
        if (useGlow) glowLevel = 1;
        for (let i = 0; i < 3; i++) fingerArc();
        break;
      }
      case EV_FIST_ARC: {
        // knuckle <-> knuckle, tip -> bracer, bracer arc
        const k = 1 + ((rnd() * 3) | 0);
        if (jointPos(KNUCKLES[k], V1) && jointPos(KNUCKLES[k + 1], V2)) arc(V1, V2, 0.0014, 0.1 + rnd() * 0.1, 0, 0.15);
        if (jointPos(FINGER_TIPS[1 + ((rnd() * 4) | 0)], V1)) {
          bracerPoint(V2, 0.03 + rnd() * 0.12, rnd() * Math.PI * 2);
          arc(V1, V2, 0.0014, 0.12 + rnd() * 0.1, 1, 0.2);
        }
        bracerArc(0.18, false);
        break;
      }
      case EV_FIST_OUT: {
        if (!jointPos(KNUCKLES[2], V1)) V1.copy(W);
        randUnit(V2);
        V2.multiplyScalar(0.5 + rnd() * 0.5).add(V1);
        O.color = pickColor(); O.width = 0.005; O.branches = 2; O.duration = 0.25; O.flash = 1.2; O.jag = 0.25;
        lightning.strike(V1, V2, O);
        break;
      }
      case EV_OPEN: {
        for (let i = 0; i < 3; i++) {
          if (!jointPos(FINGER_TIPS[1 + ((rnd() * 4) | 0)], V1)) continue;
          randUnit(V2).multiplyScalar(0.12 + rnd() * 0.08).add(V1);
          arc(V1, V2, 0.0012, 0.12 + rnd() * 0.06, 0, 0.1);
        }
        bracerArc(0.18, true);
        break;
      }
      default: break;
    }
  }

  function equip() {
    evN = 0;
    // 6 sky bolts + 1 big finishing strike over ~0.8 s
    const skyT = [0, 0.13, 0.26, 0.4, 0.54, 0.67, 0.8];
    for (let i = 0; i < skyT.length; i++) addEvent(skyT[i], EV_SKY, i);
    // crawling arcs along the bracer
    for (let i = 0; i < 12; i++) addEvent(0.08 + i * 0.09, EV_CRAWL, i / 11);
    // arcs between fingertips
    const fT = [0.2, 0.4, 0.6, 0.8, 0.95, 1.1];
    for (let i = 0; i < fT.length; i++) addEvent(fT[i], EV_FINGERS, 2);
    addEvent(0.8, EV_FLARE, 0);
  }

  function fist(closed) {
    fistClosed = !!closed;
    clearEvents(EV_FIST_ARC, EV_OPEN);
    if (closed) {
      for (let i = 0; i < 8; i++) addEvent(i * 0.075, EV_FIST_ARC, 0);
      addEvent(0.08, EV_FIST_OUT, 0);
      addEvent(0.3, EV_FIST_OUT, 0);
      idleT = 0.6 + rnd() * 0.2;
    } else {
      addEvent(0, EV_OPEN, 0);
      addEvent(0.07, EV_OPEN, 0);
    }
  }

  function update(dt, time) {
    clock += dt;
    for (let i = 0; i < evN;) {
      if (evT[i] <= clock) {
        const k = evK[i], a = evA[i];
        removeEvent(i);
        runEvent(k, a);
      } else i++;
    }
    if (fistClosed && gauntlet && gauntlet.visible) {
      idleT -= dt;
      if (idleT <= 0) {
        idleT = 0.3 + rnd() * 0.5;
        if (frame()) {
          bracerArc(0.18, true);
          if (rnd() < 0.4) fingerArc();
        }
      }
    }
    if (useGlow && glowLevel > 0) {
      glowLevel = Math.max(0, glowLevel - dt * 0.8);
      if (gauntlet && gauntlet.setAllGlow) gauntlet.setAllGlow(glowLevel);
    }
  }

  return { equip, fist, update, get busy() { return evN > 0; } };
}

// ---------------------------------------------------------------- detectors

const FIST_TIPS = ['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'];

export function createFistDetector(hand, onChange) {
  const pW = new THREE.Vector3(), pT = new THREE.Vector3();
  let closed = false;
  let pending = 0;

  function update(dt) {
    const joints = hand && hand.joints;
    if (!joints || hand.visible === false) { pending = 0; return; }
    const w = joints['wrist'];
    if (!w || w.visible === false) { pending = 0; return; }
    w.getWorldPosition(pW);
    let sum = 0;
    for (let i = 0; i < FIST_TIPS.length; i++) {
      const t = joints[FIST_TIPS[i]];
      if (!t || t.visible === false) { pending = 0; return; }   // untracked: ignore this frame
      t.getWorldPosition(pT);
      sum += pT.distanceTo(pW);
    }
    const mean = sum / FIST_TIPS.length;
    let want = closed;
    if (!closed && mean < 0.085) want = true;
    else if (closed && mean > 0.11) want = false;
    if (want !== closed) {
      pending += dt;
      if (pending >= 0.08) {
        closed = want;
        pending = 0;
        if (onChange) onChange(closed);
      }
    } else {
      pending = 0;
    }
  }

  return { update, get closed() { return closed; } };
}

export function createEquipDetector(gauntlet, onEquip) {
  let lastVisible = false;
  let hiddenTime = 0;
  let everVisible = false;
  let cooldown = 0;

  function update(dt) {
    if (cooldown > 0) cooldown -= dt;
    const vis = !!gauntlet.visible;
    if (vis && !lastVisible) {
      if ((!everVisible || hiddenTime >= 0.6) && cooldown <= 0) {
        cooldown = 2;
        if (onEquip) onEquip();
      }
      everVisible = true;
      hiddenTime = 0;
    } else if (!vis) {
      hiddenTime += dt;
    }
    lastVisible = vis;
  }

  return { update };
}
