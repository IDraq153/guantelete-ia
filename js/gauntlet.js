// gauntlet.js (Agent A) - original golden armored gauntlet, re-posed every frame from hand joints.
//
// Frame assumptions (WebXR joint frames, same for both hands):
//   wrist joint: -Z toward the fingers, +Z toward the elbow, +Y = dorsal (back of hand), -Y = palm normal.
//   Other joints: +Y dorsal as well (used to roll finger plates around their bone). The bone direction itself is
//   always taken from joint POSITIONS, so only the +Y (dorsal) hint is taken from joint orientation.
// The forearm bracer copies the wrist joint orientation (its local +Z = toward elbow, +Y = dorsal).
// The group is added to `scene` at identity: all pieces are posed in world space.

import * as THREE from 'three';

const JOINT_NAMES = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];
const JI = {};
JOINT_NAMES.forEach((n, i) => { JI[n] = i; });
const N_JOINTS = JOINT_NAMES.length;

// Finger chains: [joint chain names], first segment index, default joint radius
const FINGERS = [
  { chain: ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'], start: 0, r: 0.0095 },
  { chain: ['index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip'], start: 1, r: 0.0085 },
  { chain: ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip'], start: 1, r: 0.0088 },
  { chain: ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip'], start: 1, r: 0.0082 },
  { chain: ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'], start: 1, r: 0.0072 },
];

const BRACER_LEN = 0.22;
const ARMOR_PAD = 0.0035;

// ---------------------------------------------------------------- procedural textures

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Height map (bump) with engraved lattice + border lines for large plates.
function makePlateBump() {
  const w = 512, h = 128;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#2a2a2a'; g.lineWidth = 3;
  // diamond lattice
  const s = 32;
  for (let x = -h; x < w + h; x += s) {
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x + h, h); g.stroke();
    g.beginPath(); g.moveTo(x + h, 0); g.lineTo(x, h); g.stroke();
  }
  // raised dots at crossings
  g.fillStyle = '#dcdcdc';
  for (let x = 0; x < w; x += s) {
    for (let y = s / 2; y < h; y += s) {
      g.beginPath(); g.arc(x, y, 2.6, 0, Math.PI * 2); g.fill();
    }
  }
  // border grooves
  g.strokeStyle = '#1c1c1c'; g.lineWidth = 5;
  g.strokeRect(0, 6, w, h - 12);
  g.lineWidth = 2;
  g.strokeRect(0, 14, w, h - 28);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 2;
  return t;
}

// Height map for finger plates: central groove along the bone + side lines + cross ticks.
function makeFingerBump() {
  const w = 128, h = 128;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#a0a0a0'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#222';
  g.fillRect(w * 0.5 - 4, 0, 8, h);       // centre groove
  g.fillRect(w * 0.2 - 2, 0, 4, h);       // side grooves
  g.fillRect(w * 0.8 - 2, 0, 4, h);
  g.fillStyle = '#e0e0e0';
  g.fillRect(w * 0.5 - 1.5, h * 0.5 - 8, 3, 16);
  g.fillStyle = '#222';
  g.fillRect(0, h * 0.12, w, 4);
  g.fillRect(0, h * 0.88 - 4, w, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 2;
  return t;
}

// Simple studio equirect environment (soft boxes) - converted to PMREM internally by the renderer.
function makeEnvTexture() {
  const w = 512, h = 256;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#fff3dc');
  grad.addColorStop(0.45, '#8a7b66');
  grad.addColorStop(0.52, '#4a3f33');
  grad.addColorStop(1.0, '#120e0a');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.fillStyle = '#ffffff';
  g.fillRect(40, 30, 90, 60);
  g.fillRect(300, 20, 120, 40);
  g.fillRect(200, 70, 30, 90);
  g.fillStyle = '#ffe2a8';
  g.fillRect(440, 50, 40, 100);
  g.fillRect(120, 110, 70, 14);
  g.fillStyle = '#9fb8ff';
  g.fillRect(350, 95, 50, 24);
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- geometry helpers

// Half-pipe along Z (open cylinder section). Dorsal (+Y) centred. +Z end has radius rt, -Z end radius rb.
function makePipe(arc, rt, rb, apexAtOrigin) {
  const g = new THREE.CylinderGeometry(rt, rb, 1, 16, 1, true, Math.PI - arc / 2, arc);
  g.rotateX(Math.PI / 2);
  if (apexAtOrigin) g.translate(0, -1, 0);
  return g;
}

// ---------------------------------------------------------------- main

export function createGauntlet(scene, hand, AIS) {
  const group = new THREE.Group();
  group.name = 'gauntlet';
  group.visible = false;
  scene.add(group);

  // Environment (only if integrator hasn't set one)
  if (!scene.environment) {
    try { scene.environment = makeEnvTexture(); } catch (e) { /* no DOM canvas: ignore */ }
  }

  // ---- materials
  const bumpA = makePlateBump();
  const bumpB = makeFingerBump();
  const matGold = new THREE.MeshStandardMaterial({ color: 0xd4a63a, metalness: 1, roughness: 0.3, bumpMap: bumpA, bumpScale: 2 });
  const matGoldFinger = new THREE.MeshStandardMaterial({ color: 0xd4a63a, metalness: 1, roughness: 0.3, bumpMap: bumpB, bumpScale: 2, side: THREE.DoubleSide });
  const matGoldBackSided = matGold.clone(); matGoldBackSided.side = THREE.DoubleSide;
  const matDark = new THREE.MeshStandardMaterial({ color: 0x8a6420, metalness: 1, roughness: 0.38 });
  const matLight = new THREE.MeshStandardMaterial({ color: 0xf0c85a, metalness: 1, roughness: 0.22 });
  const matLiner = new THREE.MeshStandardMaterial({ color: 0x15110c, metalness: 0.5, roughness: 0.6 });

  // ---- shared geometry
  const fingerPipe = makePipe(Math.PI * 1.15, 1, 0.88, false);
  const lipPipe = makePipe(Math.PI * 1.25, 1, 1, false);
  const backPipe = makePipe(1.9, 1, 1, true);
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitSphere = new THREE.SphereGeometry(1, 8, 6);
  const tipCone = new THREE.ConeGeometry(1, 1, 8);
  tipCone.rotateX(-Math.PI / 2);
  const barGeo = new THREE.CylinderGeometry(1, 1, 1, 8);
  barGeo.rotateZ(Math.PI / 2); // length along X

  // ================================================================ forearm bracer
  const bracer = new THREE.Group();
  bracer.visible = false;
  group.add(bracer);

  const rAt = (z) => 0.034 + 0.05 * z;
  const SQ = 0.85;
  function addBracerPlate(z0, z1, mat, extraBottom) {
    const g = new THREE.CylinderGeometry(rAt(z1), rAt(z0) + (extraBottom || 0), z1 - z0, 22, 1, true);
    g.rotateX(Math.PI / 2);
    const m = new THREE.Mesh(g, mat);
    m.position.z = (z0 + z1) / 2;
    m.scale.y = SQ;
    bracer.add(m);
    return m;
  }
  // inner liner fills the gaps between plates
  {
    const g = new THREE.CylinderGeometry(rAt(BRACER_LEN) - 0.003, rAt(0) - 0.003, BRACER_LEN, 18, 1, true);
    g.rotateX(Math.PI / 2);
    const m = new THREE.Mesh(g, matLiner);
    m.material.side = THREE.DoubleSide;
    m.position.z = BRACER_LEN / 2;
    m.scale.y = SQ;
    bracer.add(m);
  }
  addBracerPlate(0.002, 0.040, matGold, 0.006);   // flared cuff
  addBracerPlate(0.046, 0.115, matGold, 0.0);
  addBracerPlate(0.121, BRACER_LEN, matGold, 0.0);

  // trim rings at plate boundaries
  const ringGeo = new THREE.TorusGeometry(1, 0.075, 6, 24);
  const ringZ = [0.002, 0.043, 0.118, BRACER_LEN];
  for (let i = 0; i < ringZ.length; i++) {
    const R = rAt(ringZ[i]) + (i === 0 ? 0.006 : 0) + 0.0015;
    const m = new THREE.Mesh(ringGeo, i === 0 || i === 3 ? matDark : matLight);
    m.position.z = ringZ[i];
    m.scale.set(R, R * SQ, R);
    bracer.add(m);
  }

  // ---- dorsal panel with 4 sockets
  const panelZ = 0.135;
  const slope = SQ * 0.05;
  const panel = new THREE.Group();
  panel.position.set(0, SQ * rAt(panelZ) + 0.0045, panelZ);
  panel.rotation.x = -Math.atan(slope);
  bracer.add(panel);

  const panelBase = new THREE.Mesh(unitBox, matDark);
  panelBase.scale.set(0.058, 0.02, 0.17);
  panelBase.position.y = -0.01;
  panel.add(panelBase);

  const panelInset = new THREE.Mesh(unitBox, matGold);
  panelInset.scale.set(0.048, 0.003, 0.16);
  panelInset.position.y = 0.0015;
  panel.add(panelInset);

  for (let s = -1; s <= 1; s += 2) {
    const rail = new THREE.Mesh(unitBox, matLight);
    rail.scale.set(0.0035, 0.005, 0.168);
    rail.position.set(s * 0.0265, 0.0005, 0);
    panel.add(rail);
  }
  // end caps
  for (let s = -1; s <= 1; s += 2) {
    const cap = new THREE.Mesh(unitBox, matLight);
    cap.scale.set(0.054, 0.005, 0.0035);
    cap.position.set(0, 0.0005, s * 0.0835);
    panel.add(cap);
  }

  // rivets (single instanced mesh)
  {
    const zs = [-0.0755, -0.038, 0, 0.038, 0.0755];
    const inst = new THREE.InstancedMesh(unitSphere, matLight, zs.length * 2);
    const m4 = new THREE.Matrix4();
    const q0 = new THREE.Quaternion();
    const sc = new THREE.Vector3(0.0017, 0.0017, 0.0017);
    const p = new THREE.Vector3();
    let k = 0;
    for (let i = 0; i < zs.length; i++) {
      for (let s = -1; s <= 1; s += 2) {
        p.set(s * 0.0215, 0.003, zs[i]);
        m4.compose(p, q0, sc);
        inst.setMatrixAt(k++, m4);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    panel.add(inst);
  }

  // sockets: bezel ring, dark recess, emissive ring, halo
  const bezelGeo = new THREE.TorusGeometry(0.0145, 0.003, 8, 24); bezelGeo.rotateX(Math.PI / 2);
  const outerBezelGeo = new THREE.TorusGeometry(0.0172, 0.0013, 6, 24); outerBezelGeo.rotateX(Math.PI / 2);
  const recessGeo = new THREE.CircleGeometry(0.0125, 20); recessGeo.rotateX(-Math.PI / 2);
  const glowRingGeo = new THREE.TorusGeometry(0.0112, 0.0016, 6, 28); glowRingGeo.rotateX(Math.PI / 2);
  const haloGeo = new THREE.RingGeometry(0.0125, 0.026, 28, 1); haloGeo.rotateX(-Math.PI / 2);

  const sockets = [];
  const ringMats = [];
  const haloMats = [];
  const glow = [0, 0, 0, 0];
  const socketZ = [-0.057, -0.019, 0.019, 0.057];

  for (let i = 0; i < 4; i++) {
    const ai = (AIS && AIS[i]) || { color: 0xffffff };
    const sk = new THREE.Object3D();
    sk.name = 'socket' + i;
    sk.position.set(0, 0.003, socketZ[i]);
    panel.add(sk);
    sockets.push(sk);

    const bezel = new THREE.Mesh(bezelGeo, matLight);
    bezel.position.y = 0.0012;
    sk.add(bezel);
    const outer = new THREE.Mesh(outerBezelGeo, matDark);
    outer.position.y = 0.0004;
    sk.add(outer);
    const recess = new THREE.Mesh(recessGeo, matLiner);
    recess.position.y = 0.0004;
    sk.add(recess);

    const rm = new THREE.MeshStandardMaterial({
      color: 0x111111, emissive: new THREE.Color(ai.color), emissiveIntensity: 0.15,
      metalness: 0, roughness: 0.5,
    });
    ringMats.push(rm);
    const ring = new THREE.Mesh(glowRingGeo, rm);
    ring.position.y = 0.0014;
    sk.add(ring);

    const hm = new THREE.MeshBasicMaterial({
      color: new THREE.Color(ai.color), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    haloMats.push(hm);
    const halo = new THREE.Mesh(haloGeo, hm);
    halo.position.y = 0.0022;
    sk.add(halo);
  }

  function applyGlow(i, time) {
    const lv = glow[i];
    const pulse = 1 + 0.12 * Math.sin(time * 3 + i * 1.7);
    ringMats[i].emissiveIntensity = 0.15 + lv * 2.4 * pulse;
    haloMats[i].opacity = Math.min(1, lv * 0.5 * pulse);
    haloMats[i].visible = lv > 0.01;
  }

  // ================================================================ back of hand
  const backGroup = new THREE.Group();
  backGroup.visible = false;
  group.add(backGroup);

  const backPlate = new THREE.Mesh(backPipe, matGoldBackSided);
  const backPlate2 = new THREE.Mesh(backPipe, matGoldBackSided);
  const backRidge = new THREE.Mesh(unitBox, matDark);
  const barFront = new THREE.Mesh(barGeo, matLight);
  const barBack = new THREE.Mesh(barGeo, matDark);
  const rivetL = new THREE.Mesh(unitSphere, matLight);
  const rivetR = new THREE.Mesh(unitSphere, matLight);
  backGroup.add(backPlate, backPlate2, backRidge, barFront, barBack, rivetL, rivetR);

  // ================================================================ finger plates
  const segs = [];
  for (let f = 0; f < FINGERS.length; f++) {
    const F = FINGERS[f];
    const ids = F.chain.map((n) => JI[n]);
    for (let k = F.start; k < ids.length - 1; k++) {
      const mesh = new THREE.Mesh(fingerPipe, matGoldFinger);
      const lip = new THREE.Mesh(lipPipe, matDark);
      lip.scale.set(1.1, 1.1, 0.16);
      lip.position.z = -0.43;
      mesh.add(lip);
      mesh.visible = false;
      group.add(mesh);
      const isLast = k === ids.length - 2;
      let cap = null;
      if (isLast) {
        cap = new THREE.Mesh(tipCone, matLight);
        cap.visible = false;
        group.add(cap);
      }
      segs.push({ a: ids[k], b: ids[k + 1], mesh, cap, rDef: F.r * (1 - 0.05 * (k - F.start)) });
    }
  }

  // ================================================================ per-frame state (preallocated)
  const P = new Array(N_JOINTS);
  const Q = new Array(N_JOINTS);
  const OK = new Array(N_JOINTS).fill(false);
  const JR = new Array(N_JOINTS).fill(0);
  for (let i = 0; i < N_JOINTS; i++) { P[i] = new THREE.Vector3(); Q[i] = new THREE.Quaternion(); }

  const fwd = new THREE.Vector3();
  const up = new THREE.Vector3();
  const zAx = new THREE.Vector3();
  const xAx = new THREE.Vector3();
  const dorsal = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const kn = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const qBasis = new THREE.Quaternion();

  let tracked = false;

  // ---- tracking robustness: hold-last-pose + wrist smoothing (all preallocated)
  const GRACE = 0.8;            // s: keep last good pose this long after tracking is lost
  const JUMP2 = 0.15 * 0.15;    // m^2: per-frame jump considered implausible (occlusion glitch)
  const SNAP2 = 0.30 * 0.30;    // m^2: smoothing snaps instead of lerping beyond this
  const SMOOTH_RATE = 25;
  const rawP = new THREE.Vector3();
  const rawQ = new THREE.Quaternion();
  const tgtP = new THREE.Vector3();
  const tgtQ = new THREE.Quaternion();
  const swP = new THREE.Vector3();      // smoothed wrist pose
  const swQ = new THREE.Quaternion();
  const swInv = new THREE.Quaternion();
  const wLastP = new THREE.Vector3();   // last good raw wrist pose
  const wLastQ = new THREE.Quaternion();
  let wValid = false, wT = 0, hasSW = false;
  const LP = new Array(N_JOINTS);       // last good joint pose, in smoothed-wrist local space
  const LQ = new Array(N_JOINTS);
  const gValid = new Array(N_JOINTS).fill(false);
  const gT = new Array(N_JOINTS).fill(0);
  for (let i = 0; i < N_JOINTS; i++) { LP[i] = new THREE.Vector3(); LQ[i] = new THREE.Quaternion(); }

  function clearAll() {
    wValid = false; hasSW = false;
    for (let i = 0; i < N_JOINTS; i++) { OK[i] = false; gValid[i] = false; }
  }

  function readJoint(i, joints, handHidden) {
    const j = joints && !handHidden ? joints[JOINT_NAMES[i]] : null;
    if (!j || j.visible === false) return false;
    j.getWorldPosition(rawP);
    j.getWorldQuaternion(rawQ);
    if (!Number.isFinite(rawP.x + rawP.y + rawP.z + rawQ.x + rawQ.y + rawQ.z + rawQ.w)) return false;
    return true;
  }

  function fetchJoints(dt) {
    const joints = hand && hand.joints;
    const handHidden = hand && hand.visible === false;
    const now = performance.now() * 0.001;
    const d = dt > 0 && dt < 0.25 ? dt : (dt >= 0.25 ? 0.25 : 1 / 72);

    // ---- wrist
    let have = readJoint(0, joints, handHidden);
    if (have && wValid && rawP.distanceToSquared(wLastP) > JUMP2) have = false; // implausible jump
    if (have) {
      wLastP.copy(rawP); wLastQ.copy(rawQ); wValid = true; wT = now;
      const jr = joints[JOINT_NAMES[0]].jointRadius;
      JR[0] = typeof jr === 'number' && jr > 0 ? jr : 0;
    } else if (!(wValid && now - wT <= GRACE)) {
      clearAll();   // grace expired (or never tracked): hide
      return;
    }
    // target = fresh raw pose, or last good one while holding
    tgtP.copy(wLastP); tgtQ.copy(wLastQ);
    if (!hasSW || swP.distanceToSquared(tgtP) > SNAP2) {
      swP.copy(tgtP); swQ.copy(tgtQ); hasSW = true;
    } else {
      const k = 1 - Math.exp(-d * SMOOTH_RATE);
      swP.lerp(tgtP, k);
      swQ.slerp(tgtQ, k);
    }
    P[0].copy(swP); Q[0].copy(swQ); OK[0] = true;
    swInv.copy(swQ).invert();

    // ---- other joints (held in wrist-local space so they follow the stable wrist)
    for (let i = 1; i < N_JOINTS; i++) {
      let ok = readJoint(i, joints, handHidden);
      if (ok) {
        tmp.copy(rawP).sub(swP).applyQuaternion(swInv);
        if (gValid[i] && tmp.distanceToSquared(LP[i]) > JUMP2) ok = false;
        else {
          LP[i].copy(tmp);
          LQ[i].multiplyQuaternions(swInv, rawQ);
          P[i].copy(rawP); Q[i].copy(rawQ);
          gValid[i] = true; gT[i] = now; OK[i] = true;
          const jr = joints[JOINT_NAMES[i]].jointRadius;
          JR[i] = typeof jr === 'number' && jr > 0 ? jr : 0;
        }
      }
      if (!ok) {
        if (gValid[i] && now - gT[i] <= GRACE) {
          P[i].copy(LP[i]).applyQuaternion(swQ).add(swP);
          Q[i].multiplyQuaternions(swQ, LQ[i]);
          OK[i] = true;
        } else {
          gValid[i] = false; OK[i] = false;
        }
      }
    }
  }

  // Build orthonormal basis: Z = -fwd (toward elbow), Y = up (orthogonalised vs fwd), X = Y x Z. Returns false if degenerate.
  function basisFrom(fwdV, upHint, fallback) {
    zAx.copy(fwdV).negate();
    up.copy(upHint);
    up.addScaledVector(fwdV, -up.dot(fwdV));
    if (up.lengthSq() < 1e-4) {
      up.copy(fallback);
      up.addScaledVector(fwdV, -up.dot(fwdV));
      if (up.lengthSq() < 1e-4) { up.set(0, 1, 0); up.addScaledVector(fwdV, -up.dot(fwdV)); }
      if (up.lengthSq() < 1e-6) return false;
    }
    up.normalize();
    xAx.crossVectors(up, zAx);
    m4.makeBasis(xAx, up, zAx);
    qBasis.setFromRotationMatrix(m4);
    return true;
  }

  function poseBracer() {
    if (!OK[0]) { bracer.visible = false; return; }
    bracer.visible = true;
    tmp.set(0, 0, 1).applyQuaternion(Q[0]);
    bracer.position.copy(P[0]).addScaledVector(tmp, -0.006);
    bracer.quaternion.copy(Q[0]);
  }

  function poseBack() {
    const iW = 0, iI = JI['index-finger-phalanx-proximal'], iP = JI['pinky-finger-phalanx-proximal'];
    const iM = JI['middle-finger-phalanx-proximal'], iR = JI['ring-finger-phalanx-proximal'];
    if (!OK[iW] || !OK[iI] || !OK[iP]) { backGroup.visible = false; return; }
    // knuckle centre
    kn.copy(P[iI]).add(P[iP]);
    let cnt = 2;
    if (OK[iM]) { kn.add(P[iM]); cnt++; }
    if (OK[iR]) { kn.add(P[iR]); cnt++; }
    kn.multiplyScalar(1 / cnt);
    fwd.subVectors(kn, P[iW]);
    const L = fwd.length();
    if (L < 0.03) { backGroup.visible = false; return; }
    fwd.multiplyScalar(1 / L);
    dorsal.set(0, 1, 0).applyQuaternion(Q[iW]);
    if (!basisFrom(fwd, dorsal, dorsal)) { backGroup.visible = false; return; }
    backGroup.visible = true;

    const width = P[iI].distanceTo(P[iP]) + 0.014;
    const hw = width * 0.5;
    const sx = hw / 0.813;      // half-chord of the 1.9 rad arc = sx * sin(0.95)
    const sy = 0.03;
    const lift = 0.016;

    // main plate
    tmp.copy(P[iW]).add(kn).multiplyScalar(0.5).addScaledVector(up, lift);
    backPlate.position.copy(tmp);
    backPlate.quaternion.copy(qBasis);
    backPlate.scale.set(sx, sy, L * 1.0);

    // layered inner plate toward the wrist
    tmp.copy(P[iW]).addScaledVector(fwd, L * 0.3).addScaledVector(up, lift + 0.004);
    backPlate2.position.copy(tmp);
    backPlate2.quaternion.copy(qBasis);
    backPlate2.scale.set(sx * 0.62, sy * 0.8, L * 0.42);

    // central ridge
    tmp.copy(P[iW]).addScaledVector(fwd, L * 0.55).addScaledVector(up, lift + 0.0035);
    backRidge.position.copy(tmp);
    backRidge.quaternion.copy(qBasis);
    backRidge.scale.set(0.007, 0.004, L * 0.7);

    // knuckle roll bar (plain rolled edge) + wrist bar
    tmp.copy(P[iW]).addScaledVector(fwd, L * 1.0).addScaledVector(up, lift - 0.0015);
    barFront.position.copy(tmp);
    barFront.quaternion.copy(qBasis);
    barFront.scale.set(width * 0.95, 0.0042, 0.0042);

    tmp2.copy(P[iW]).addScaledVector(fwd, 0.002).addScaledVector(up, lift - 0.0005);
    barBack.position.copy(tmp2);
    barBack.quaternion.copy(qBasis);
    barBack.scale.set(width * 0.8, 0.0038, 0.0038);

    // rivets at ends of the knuckle bar
    rivetL.position.copy(tmp).addScaledVector(xAx, width * 0.475);
    rivetR.position.copy(tmp).addScaledVector(xAx, -width * 0.475);
    rivetL.scale.setScalar(0.0034);
    rivetR.scale.setScalar(0.0034);
  }

  function poseSegments() {
    const hasDorsal = OK[0];
    if (hasDorsal) dorsal.set(0, 1, 0).applyQuaternion(Q[0]); else dorsal.set(0, 1, 0);
    for (let s = 0; s < segs.length; s++) {
      const sg = segs[s];
      const a = sg.a, b = sg.b;
      if (!OK[a] || !OK[b]) {
        sg.mesh.visible = false;
        if (sg.cap) sg.cap.visible = false;
        continue;
      }
      fwd.subVectors(P[b], P[a]);
      const len = fwd.length();
      if (len < 0.004) {
        sg.mesh.visible = false;
        if (sg.cap) sg.cap.visible = false;
        continue;
      }
      fwd.multiplyScalar(1 / len);
      tmp.set(0, 1, 0).applyQuaternion(Q[a]);
      if (!basisFrom(fwd, tmp, dorsal)) {
        sg.mesh.visible = false;
        if (sg.cap) sg.cap.visible = false;
        continue;
      }
      const jr = JR[a] > 0 ? JR[a] : sg.rDef;
      const R = jr + ARMOR_PAD;
      const m = sg.mesh;
      m.visible = true;
      m.position.addVectors(P[a], P[b]).multiplyScalar(0.5);
      m.quaternion.copy(qBasis);
      m.scale.set(R, R, len * 0.93);

      const cap = sg.cap;
      if (cap) {
        cap.visible = true;
        cap.position.copy(P[b]).addScaledVector(fwd, -0.008).addScaledVector(up, R * 0.08);
        cap.quaternion.copy(qBasis);
        cap.scale.set(R * 1.05, R * 0.8, 0.024);
      }
    }
  }

  // ================================================================ API
  function update(dt, time) {
    fetchJoints(dt);
    tracked = OK[0];
    group.visible = tracked;
    if (!tracked) return;
    poseBracer();
    poseBack();
    poseSegments();
    for (let i = 0; i < 4; i++) applyGlow(i, time || 0);
  }

  function setCoreGlow(i, level) {
    if (i < 0 || i > 3) return;
    glow[i] = Math.max(0, Math.min(1, level));
    applyGlow(i, 0);
  }

  function setAllGlow(level) {
    for (let i = 0; i < 4; i++) setCoreGlow(i, level);
  }

  for (let i = 0; i < 4; i++) applyGlow(i, 0);

  return {
    group,
    sockets,
    update,
    setCoreGlow,
    setAllGlow,
    get visible() { return tracked; },
  };
}
