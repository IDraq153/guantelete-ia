import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Snap detection thresholds (meters / seconds)
// ---------------------------------------------------------------------------
const CLOSE_DIST = 0.025;      // thumb-tip <-> middle-tip distance considered "pressed together"
const OPEN_DIST = 0.06;        // distance that must be exceeded after release to count as the snap
const HOLD_TIME = 0.06;        // pressed must be held at least this long (s)
const SNAP_WINDOW = 0.25;      // after release, d must exceed OPEN_DIST within this time (s)
const PALM_DROP = 0.02;        // middle-tip -> wrist distance must decrease by more than this (m)
const COOLDOWN = 1.2;          // minimum time between snaps (s)

// ---------------------------------------------------------------------------
// Snap effect constants
// ---------------------------------------------------------------------------
const AI_COLORS = [0xff8a3d, 0x4f8cff, 0x2fd38a, 0xf2f2f2];
const EFFECT_DURATION = 1.5;   // s
const PARTICLE_COUNT = 400;
const RING_MAX_SCALE = 3.2;    // final radius in meters (ring base radius 1)
const SHELL_MAX_SCALE = 2.6;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

function getJoint(hand, name) {
  const j = hand && hand.joints && hand.joints[name];
  if (!j || j.visible === false) return null;
  return j;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------
export function createSnap(hand, onSnap) {
  let clock = 0;
  let closedTime = 0;          // continuous time spent pressed
  let armed = false;           // held long enough, waiting for release
  let lastClosedAt = -1e9;     // clock when last pressed frame occurred
  let wristDistAtClose = 0;    // middle-tip -> wrist distance at last pressed frame
  let lastSnapAt = -1e9;

  function update(dt /*, time */) {
    clock += dt;

    const thumb = getJoint(hand, 'thumb-tip');
    const mid = getJoint(hand, 'middle-finger-tip');
    const wrist = getJoint(hand, 'wrist');
    if (!thumb || !mid || !wrist) {
      // lost tracking: reset
      closedTime = 0;
      armed = false;
      return;
    }

    thumb.getWorldPosition(_a);
    mid.getWorldPosition(_b);
    const d = _a.distanceTo(_b);
    wrist.getWorldPosition(_a);
    const wristDist = _a.distanceTo(_b); // _b = middle tip

    if (d < CLOSE_DIST) {
      closedTime += dt;
      if (closedTime >= HOLD_TIME) armed = true;
      lastClosedAt = clock;
      wristDistAtClose = wristDist;
      return;
    }

    closedTime = 0;
    if (!armed) return;

    const since = clock - lastClosedAt;
    if (since > SNAP_WINDOW) {
      armed = false;
      return;
    }

    if (d > OPEN_DIST) {
      armed = false;
      if (wristDistAtClose - wristDist > PALM_DROP && clock - lastSnapAt >= COOLDOWN) {
        lastSnapAt = clock;
        if (onSnap) onSnap();
      }
    }
  }

  return { update };
}

// ---------------------------------------------------------------------------
// Effect
// ---------------------------------------------------------------------------
let _spriteTex = null;
function getSpriteTexture() {
  if (_spriteTex) return _spriteTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.5)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  _spriteTex = new THREE.CanvasTexture(c);
  return _spriteTex;
}

export function createSnapEffect(scene) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  // Rings (one per AI color, different tilts)
  const ringGeo = new THREE.TorusGeometry(1, 0.012, 8, 64);
  const rings = [];
  const ringMats = [];
  for (let i = 0; i < 4; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: AI_COLORS[i],
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const m = new THREE.Mesh(ringGeo, mat);
    m.rotation.set(
      Math.PI / 2 + (i - 1.5) * 0.35,
      (i % 2 ? 1 : -1) * i * 0.25,
      i * 0.6
    );
    m.frustumCulled = false;
    group.add(m);
    rings.push(m);
    ringMats.push(mat);
  }

  // Spherical shell
  const shellMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), shellMat);
  shell.frustumCulled = false;
  group.add(shell);

  // Particles
  const positions = new Float32Array(PARTICLE_COUNT * 3);
  const colors = new Float32Array(PARTICLE_COUNT * 3);
  const velocities = new Float32Array(PARTICLE_COUNT * 3);
  const tmpColor = new THREE.Color();
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    tmpColor.setHex(AI_COLORS[i % 4]);
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }
  const pGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  pGeo.setAttribute('position', posAttr);
  pGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const pMat = new THREE.PointsMaterial({
    size: 0.03,
    map: getSpriteTexture(),
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(pGeo, pMat);
  points.frustumCulled = false;
  group.add(points);

  // Flash light
  const light = new THREE.PointLight(0xffffff, 0, 4, 2);
  group.add(light);

  const FLASH_PEAK = 6;
  let active = false;
  let t = 0;
  const shellColor = new THREE.Color();
  const colA = new THREE.Color();
  const colB = new THREE.Color();

  function trigger(origin) {
    if (origin) group.position.copy(origin);
    group.visible = true;
    active = true;
    t = 0;

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const i3 = i * 3;
      positions[i3] = 0;
      positions[i3 + 1] = 0;
      positions[i3 + 2] = 0;
      // uniform direction on sphere
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const speed = 0.6 + Math.random() * 1.8;
      velocities[i3] = s * Math.cos(phi) * speed;
      velocities[i3 + 1] = u * speed;
      velocities[i3 + 2] = s * Math.sin(phi) * speed;
    }
    posAttr.needsUpdate = true;
    update(0, 0);
  }

  function update(dt /*, time */) {
    if (!active) return;
    t += dt;
    const k = Math.min(t / EFFECT_DURATION, 1);
    if (k >= 1) {
      active = false;
      group.visible = false;
      light.intensity = 0;
      return;
    }

    const easeOut = 1 - Math.pow(1 - k, 3);
    const fade = 1 - k;

    // Rings: staggered expansion
    for (let i = 0; i < 4; i++) {
      const delay = i * 0.06;
      const kk = Math.min(Math.max((k - delay) / (1 - delay), 0), 1);
      const e = 1 - Math.pow(1 - kk, 3);
      const sc = 0.05 + e * RING_MAX_SCALE;
      rings[i].scale.setScalar(sc);
      ringMats[i].opacity = (1 - kk) * 0.9;
      // keep tube thickness roughly constant as the ring grows
      rings[i].scale.z = Math.max(sc * 0.4, 0.05);
    }

    // Shell: fast expansion, color cycles through AI colors
    shell.scale.setScalar(0.05 + easeOut * SHELL_MAX_SCALE);
    shellMat.opacity = fade * fade * 0.35;
    const f = k * 3.999;
    const idx = Math.floor(f);
    colA.setHex(AI_COLORS[idx & 3]);
    colB.setHex(AI_COLORS[(idx + 1) & 3]);
    shellColor.copy(colA).lerp(colB, f - idx);
    shellMat.color.copy(shellColor);

    // Particles: integrate with drag
    const drag = Math.max(0, 1 - 2.2 * dt);
    for (let i = 0; i < PARTICLE_COUNT * 3; i += 3) {
      velocities[i] *= drag;
      velocities[i + 1] = velocities[i + 1] * drag - 0.25 * dt; // slight gravity
      velocities[i + 2] *= drag;
      positions[i] += velocities[i] * dt;
      positions[i + 1] += velocities[i + 1] * dt;
      positions[i + 2] += velocities[i + 2] * dt;
    }
    posAttr.needsUpdate = true;
    pMat.opacity = Math.min(1, fade * 1.6);

    // Flash: sharp attack, quick decay
    const flash = Math.exp(-k * 9);
    light.intensity = FLASH_PEAK * flash;
    light.color.copy(shellColor).lerp(colB.setHex(0xffffff), 0.5);
  }

  return { trigger, update };
}
