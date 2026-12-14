// cores.js — 4 AI cores seated on the gauntlet bracer + 4 holographic avatars.
// Pinch-grab with the free hand, snap-back to socket, floating cores, holograms that
// activate while their core is out of the socket. Holograms track, lean toward and react
// to the gauntlet hand (eye tracking, proximity, pointing, beams to pulled cores, react()).
import * as THREE from 'three';

// ---- tunables -------------------------------------------------------------
const CORE_R = 0.011;            // gem radius (m)
const GRAB_RADIUS = 0.06;        // pinch point to core distance to grab
const PINCH_ON = 0.025;          // thumb-tip <-> index-tip distance to start pinch
const PINCH_OFF = 0.04;         // hysteresis release distance
const SNAP_RADIUS = 0.05;        // release within this of socket -> snaps back
const TOUCH_RADIUS = 0.022;      // index tip touching a seated core
const TOUCH_COOLDOWN = 0.8;
const PINCH_DEBOUNCE = 0.08;     // s the release must stay open before dropping
const LOST_GRACE_HELD = 0.5;     // s of lost free-hand tracking before a held core is dropped
const PERCH_SCALE = 0.45;        // pet size multiplier while riding its core
const DIE_T = 0.9;               // s of the destroy sequence
const LOST_GRACE = 0.25;         // s of lost tracking before a held core is dropped
const SEAT_OFFSET = new THREE.Vector3(0, 0.008, 0); // core centre in socket local space
const HOLO_DIST = 1.2;           // m ahead of the user
const HOLO_SPACING = 0.45;       // m between holograms along the arc
const HOLO_SCALE_DORMANT = 0.95;   // body is ~0.47 units tall -> ~0.45 m dormant
const HOLO_SCALE_ACTIVE = 1.6;     // ~0.75 m when active
const PROX_RADIUS = 0.6;           // gauntlet hand closer than this excites a hologram
const POINT_COS = Math.cos(12 * Math.PI / 180);
const HEAD_Y = 0.1;                // head height in body space
const TAU = Math.PI * 2;
const PLACE_TIMEOUT = 4;         // s: place anyway if camera pose never looks valid
// ---- pet tunables ----
const PET_GRAB_R = 0.12;         // pinch to pet body/head distance to pick it up (scaled with size)
const PET_HELD_SCALE = 0.6;      // size multiplier while carried
const PET_SPEED = 0.25;          // m/s wandering speed
const PET_SEP = 0.35;            // min separation between pets (m)
const PET_WANDER_R = 1.2;        // wander radius around the user's head (m)
const FOLLOW_DIST = 2.5;         // horizontal distance at which pets follow the user
const FOLLOW_TO = 1.2;           // ...and come back to this distance
const Y_MIN = 0.4, Y_MAX = 2.2, FLOOR = 0.3, CEIL = 2.3;
const MAX_THROW = 4;             // m/s
const PET_TOUCH_R = 0.08;        // open-hand fingertip to pet distance for petting
const PET_TOUCH_V = 0.3;         // fingertip speed (m/s) for petting
// ---- gather (fist) tunables ----
const GATHER_DIST = 0.75;        // m in front of the camera
const GATHER_DROP = 0.12;        // m below camera height
const GATHER_GAP = 0.22;         // m between gathered pets
const GATHER_FLY = 0.5;          // s flight time
const GATHER_SCALE = 0.5;        // size multiplier while gathered

export function createCores(scene, gauntlet, otherHand, AIS, audio, gauntletHand) {
  // ---- temporaries (reused, no per-frame allocation) ----
  const tTh = new THREE.Vector3();
  const tIx = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const camQuat = new THREE.Quaternion();
  const fwd = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const WHITE = new THREE.Color(1, 1, 1);

  function play(name, opts) {
    try { if (audio && typeof audio.play === 'function') audio.play(name, opts); } catch (e) { /* ignore */ }
  }

  // ---- shared textures ----
  function makeGlowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    return t;
  }
  function makeScanTexture() {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 16;
    const g = c.getContext('2d');
    for (let y = 0; y < 16; y++) {
      const v = y < 6 ? 255 : (y < 9 ? 140 : 70);
      g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
      g.fillRect(0, y, 4, 1);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 7);
    return t;
  }
  function makeLabelTexture(text) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 512, 128);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = 'bold 72px system-ui, Arial, sans-serif';
    g.shadowColor = 'rgba(255,255,255,0.9)';
    g.shadowBlur = 18;
    g.fillStyle = '#ffffff';
    g.fillText(text, 256, 58);
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillRect(96, 108, 320, 3);
    for (let y = 0; y < 128; y += 4) { // scanline cut
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(0, y, 512, 1);
    }
    g.globalCompositeOperation = 'source-over';
    return new THREE.CanvasTexture(c);
  }
  const glowTex = makeGlowTexture();
  const scanTex = makeScanTexture();

  // ======================================================================
  // CORES
  // ======================================================================
  const gemGeo = new THREE.IcosahedronGeometry(CORE_R, 0);
  const innerGeos = [
    new THREE.OctahedronGeometry(CORE_R * 0.62, 0),
    new THREE.TetrahedronGeometry(CORE_R * 0.72, 0),
    new THREE.DodecahedronGeometry(CORE_R * 0.58, 0),
    new THREE.BoxGeometry(CORE_R * 0.9, CORE_R * 0.9, CORE_R * 0.9),
  ];

  const cores = [];
  const sockets = (gauntlet && gauntlet.sockets) || [];

  for (let i = 0; i < AIS.length; i++) {
    const ai = AIS[i];
    const color = new THREE.Color(ai.color);
    const group = new THREE.Group();
    group.name = 'core-' + ai.id;

    const outerMat = new THREE.MeshStandardMaterial({
      color: color.clone().multiplyScalar(0.35),
      emissive: color,
      emissiveIntensity: 1.5,
      metalness: 0.3,
      roughness: 0.15,
      flatShading: true,
      transparent: true,
      opacity: 0.93,
    });
    const outer = new THREE.Mesh(gemGeo, outerMat);
    const innerMat = new THREE.MeshBasicMaterial({
      color: color.clone().lerp(WHITE, 0.6),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(innerGeos[i % innerGeos.length], innerMat);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex,
      color: color,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    sprite.scale.setScalar(0.07);
    group.add(outer, inner, sprite);

    const socket = sockets[i] || null;
    if (socket) socket.add(group); else scene.add(group);
    group.position.copy(SEAT_OFFSET);

    cores.push({
      index: i,
      ai,
      color,
      group,
      outer,
      inner,
      sprite,
      socket,
      state: 'seated',         // 'seated' | 'held' | 'returning' | 'floating'
      flash: 0,
      touchCd: 0,
      phase: i * 1.7,
      floatBase: new THREE.Vector3(),
      lastGlow: -1,
    });
  }

  // ======================================================================
  // HOLOGRAMS
  // ======================================================================
  const holos = [];
  const PCOUNT = 34;     // pedestal particles per hologram
  const NB = 26;         // beam particles
  const NL = 24;         // beam line vertices

  function holoMat(h, color, opacity, wire) {
    const m = new THREE.MeshBasicMaterial({
      color,
      map: wire ? null : scanTex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      wireframe: !!wire,
    });
    h.mats.push({ m, base: opacity });
    return m;
  }
  function addRot(h, o, ax, s) { h.rot.push({ o, ax, s }); }
  function makeShell(h, color, n, r, cy) {
    const pos = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { // fibonacci sphere
      const y = 1 - (k + 0.5) / n * 2;
      const rad = Math.sqrt(1 - y * y);
      const a = k * 2.399963;
      pos[k * 3] = Math.cos(a) * rad * r;
      pos[k * 3 + 1] = y * r + cy;
      pos[k * 3 + 2] = Math.sin(a) * rad * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({
      color, size: 0.014, map: glowTex, transparent: true, opacity: 0.8,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    h.mats.push({ m, base: 0.8 });
    const p = new THREE.Points(geo, m);
    h.body.add(p);
    addRot(h, p, 'y', 0.5);
    return p;
  }

  // shared holo geometries
  const gSphere = new THREE.SphereGeometry(1, 16, 12);
  const gTorus = new THREE.TorusGeometry(1, 0.035, 6, 40);
  const gTorso = new THREE.CylinderGeometry(0.04, 0.1, 0.24, 16, 5, true);
  const gBase = new THREE.RingGeometry(0.09, 0.125, 40);
  const gBase2 = new THREE.RingGeometry(0.15, 0.165, 48);
  const gDisc = new THREE.CircleGeometry(0.15, 32);
  const gShaft = new THREE.CylinderGeometry(0.06, 0.12, 0.5, 20, 1, true);
  const gOcta = new THREE.OctahedronGeometry(1, 0);
  const gDodeca = new THREE.DodecahedronGeometry(1, 0);
  const gKnot = new THREE.TorusKnotGeometry(0.05, 0.016, 64, 8, 2, 3);
  const gBeam = new THREE.CylinderGeometry(0.012, 0.012, 0.3, 6, 1, true);
  const gCube = new THREE.BoxGeometry(0.03, 0.03, 0.03);
  const gLabel = new THREE.PlaneGeometry(0.42, 0.105);
  const gShock = new THREE.RingGeometry(0.95, 1.0, 48);

  function addBase(h, color) {
    const ring = new THREE.Mesh(gBase, holoMat(h, color, 0.6, false));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.2;
    ring.scale.setScalar(0.55);
    h.body.add(ring);
    addRot(h, ring, 'z', 0.6);
    // outer counter-rotating ring, glowing disc and a faint light shaft = energy pedestal
    const ring2 = new THREE.Mesh(gBase2, holoMat(h, color, 0.45, false));
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.y = -0.2;
    ring2.scale.setScalar(0.5);
    h.body.add(ring2);
    addRot(h, ring2, 'z', -0.9);
    const disc = new THREE.Mesh(gDisc, holoMat(h, color, 0.16, false));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -0.203;
    disc.scale.setScalar(0.5);
    h.body.add(disc);
    const shaft = new THREE.Mesh(gShaft, holoMat(h, color, 0.07, false));
    shaft.position.y = 0.05;
    shaft.scale.set(0.4, 0.8, 0.4);
    h.body.add(shaft);
  }
  function addTorso(h, color) {
    const t = new THREE.Mesh(gTorso, holoMat(h, color, 0.35, false));
    t.position.y = -0.06;
    h.body.add(t);
    return t;
  }
  function addSphere(h, color, r, x, y, z, op) {
    const s = new THREE.Mesh(gSphere, holoMat(h, color, op, false));
    s.scale.setScalar(r);
    s.position.set(x, y, z);
    return s;
  }
  // the "face": ONE big glowing eye (sclera + iris + dark pupil + catchlights) in front of the head.
  // The ball group squashes in Y to blink / narrow; iris+pupil slide over the sclera surface.
  const EYE_R = 0.038;
const gArc = new THREE.TorusGeometry(EYE_R * 0.8, EYE_R * 0.14, 6, 18, Math.PI);
  const EYE_PUPIL_X = [1, 1, 0.55, 1];  // GPT gets a narrower, slit-like pupil
  function addEye(h, color, kind) {
    const R = EYE_R;
    const eye = new THREE.Group();
    eye.position.set(0, HEAD_Y, 0.18);
    // soft halo behind the eye
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color, transparent: true, opacity: 0.45,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    halo.scale.set(R * 6, R * 5, 1);
    halo.position.z = -0.006;
    h.mats.push({ m: halo.material, base: 0.45 });
    eye.add(halo);
    const ball = new THREE.Group();
    eye.add(ball);
    const sclera = new THREE.Mesh(gSphere, holoMat(h, color.clone().lerp(WHITE, 0.55), 0.6, false));
    sclera.scale.set(R * 1.2, R, R * 0.8);
    ball.add(sclera);
    const irisG = new THREE.Group();
    ball.add(irisG);
    const irisOuter = new THREE.Mesh(gSphere, holoMat(h, color, 1.0, false));
    irisOuter.scale.set(R * 0.62, R * 0.62, R * 0.12);
    const irisInner = new THREE.Mesh(gSphere, holoMat(h, color.clone().lerp(WHITE, 0.4), 1.0, false));
    irisInner.scale.set(R * 0.46, R * 0.46, R * 0.12);
    irisInner.position.z = R * 0.03;
    const pm = new THREE.MeshBasicMaterial({ color: 0x03040a, transparent: true, opacity: 0.95, depthWrite: false });
    h.mats.push({ m: pm, base: 0.95 });
    const pupil = new THREE.Mesh(gSphere, pm);
    pupil.scale.set(R * 0.24 * EYE_PUPIL_X[kind & 3], R * 0.24, R * 0.12);
    pupil.position.z = R * 0.07;
    irisG.add(irisOuter, irisInner, pupil);
    const cm = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    h.mats.push({ m: cm, base: 1 });
    const c1 = new THREE.Mesh(gSphere, cm);
    c1.scale.setScalar(R * 0.12);
    const c2 = new THREE.Mesh(gSphere, cm);
    c2.scale.setScalar(R * 0.055);
    ball.add(c1, c2);
    sclera.renderOrder = 1; irisOuter.renderOrder = 2; irisInner.renderOrder = 3;
    pupil.renderOrder = 4; c1.renderOrder = 5; c2.renderOrder = 5;
    const arc = new THREE.Mesh(gArc, holoMat(h, color.clone().lerp(WHITE, 0.5), 1.0, false));
    arc.position.set(0, -EYE_R * 0.25, EYE_R * 0.2);
    arc.visible = false;
    arc.renderOrder = 6;
    eye.add(arc);
    h.eyeArc = arc;
    h.body.add(eye);
    h.eye = eye; h.eyeBall = ball; h.irisG = irisG; h.pupilM = pupil; h.catch1 = c1; h.catch2 = c2;
    h.eyeKind = kind & 3;
  }

  const builders = {
    // claude: head orb inside three gyroscope rings
    0(h, c) {
      addBase(h, c); addTorso(h, c);
      h.body.add(addSphere(h, c, 0.065, 0, 0.1, 0, 0.7));
      const pivot = new THREE.Group();
      pivot.position.y = 0.1;
      const radii = [0.1, 0.12, 0.14];
      const axes = ['x', 'y', 'z'];
      for (let k = 0; k < 3; k++) {
        const r = new THREE.Mesh(gTorus, holoMat(h, c, 0.75, false));
        r.scale.setScalar(radii[k]);
        r.rotation.x = k === 0 ? Math.PI / 2 : 0;
        r.rotation.y = k === 1 ? Math.PI / 2 : 0;
        pivot.add(r);
        addRot(h, r, axes[k], 0.9 + k * 0.5);
      }
      h.body.add(pivot);
      makeShell(h, c, 70, 0.17, 0.0);
    },
    // gemini: twin orbiting orbs over a faceted diamond
    1(h, c) {
      addBase(h, c);
      const pivot = new THREE.Group();
      pivot.position.y = 0.1;
      pivot.add(addSphere(h, c, 0.045, 0.065, 0, 0, 0.75));
      pivot.add(addSphere(h, c, 0.045, -0.065, 0, 0, 0.75));
      h.body.add(pivot);
      addRot(h, pivot, 'y', 1.6);
      const solid = new THREE.Mesh(gOcta, holoMat(h, c, 0.3, false));
      const wire = new THREE.Mesh(gOcta, holoMat(h, c, 0.8, true));
      const dia = new THREE.Group();
      solid.scale.set(0.09, 0.16, 0.09);
      wire.scale.copy(solid.scale);
      dia.add(solid, wire);
      dia.position.y = -0.06;
      h.body.add(dia);
      addRot(h, dia, 'y', 0.8);
      makeShell(h, c, 60, 0.16, 0.0);
    },
    // gpt: torus-knot head over stacked spinning rings
    2(h, c) {
      addBase(h, c);
      const knot = new THREE.Mesh(gKnot, holoMat(h, c, 0.8, false));
      knot.position.y = 0.1;
      h.body.add(knot);
      addRot(h, knot, 'y', 1.1);
      addRot(h, knot, 'x', 0.7);
      const ys = [0.0, -0.08, -0.16];
      const rs = [0.1, 0.075, 0.05];
      for (let k = 0; k < 3; k++) {
        const r = new THREE.Mesh(gTorus, holoMat(h, c, 0.7, false));
        r.scale.setScalar(rs[k]);
        r.rotation.x = Math.PI / 2;
        r.position.y = ys[k];
        h.body.add(r);
        addRot(h, r, 'z', (k % 2 ? -1 : 1) * (0.8 + k * 0.4));
      }
      makeShell(h, c, 60, 0.18, 0.0);
    },
    // grok: crystalline head, central beam, orbiting cubes
    3(h, c) {
      addBase(h, c);
      const head = new THREE.Group();
      const dSolid = new THREE.Mesh(gDodeca, holoMat(h, c, 0.35, false));
      const dWire = new THREE.Mesh(gDodeca, holoMat(h, c, 0.9, true));
      const iOcta = new THREE.Mesh(gOcta, holoMat(h, c, 0.8, false));
      dSolid.scale.setScalar(0.075); dWire.scale.setScalar(0.08); iOcta.scale.setScalar(0.04);
      head.add(dSolid, dWire, iOcta);
      head.position.y = 0.1;
      h.body.add(head);
      addRot(h, head, 'y', 0.9);
      addRot(h, head, 'x', 0.5);
      const beam = new THREE.Mesh(gBeam, holoMat(h, c, 0.5, false));
      beam.position.y = -0.04;
      h.body.add(beam);
      const pivot = new THREE.Group();
      pivot.position.y = -0.05;
      for (let k = 0; k < 4; k++) {
        const cube = new THREE.Mesh(gCube, holoMat(h, c, 0.7, true));
        const a = k * Math.PI / 2;
        cube.position.set(Math.cos(a) * 0.11, (k % 2 ? 0.04 : -0.04), Math.sin(a) * 0.11);
        pivot.add(cube);
        addRot(h, cube, 'y', 2.0);
      }
      h.body.add(pivot);
      addRot(h, pivot, 'y', 1.3);
    },
  };

  // per-AI personality: bob amplitude/frequency, sway, glance rate, jitter (glitchy)
  const PERSONALITY = [
    { bob: 0.012, bf: 1.0, sway: 0.03, swf: 0.7, glitch: 0, spd: 0.9, rest: 3.0 },      // calm, deliberate
    { bob: 0.020, bf: 1.7, sway: 0.07, swf: 1.3, glitch: 0, spd: 1.2, rest: 1.6 },      // playful, swaying
    { bob: 0.008, bf: 1.2, sway: 0.015, swf: 2.1, glitch: 0.2, spd: 1.0, rest: 2.6 },   // precise, tiny ticks
    { bob: 0.015, bf: 1.4, sway: 0.05, swf: 1.0, glitch: 1.0, spd: 1.3, rest: 1.1 },    // jittery, glitchy
  ];

  function makeParticles(h, color) {
    const pos = new Float32Array(PCOUNT * 3);
    const st = new Float32Array(PCOUNT * 4); // ang, rad, y, speed
    for (let k = 0; k < PCOUNT; k++) {
      st[k * 4] = Math.random() * TAU;
      st[k * 4 + 1] = 0.03 + Math.random() * 0.11;
      st[k * 4 + 2] = -0.2 + Math.random() * 0.62;
      st[k * 4 + 3] = 0.05 + Math.random() * 0.1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({
      color: color.clone().lerp(WHITE, 0.3), size: 0.013, map: glowTex, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    h.mats.push({ m, base: 0.9 });
    const p = new THREE.Points(geo, m);
    p.frustumCulled = false;
    h.body.add(p);
    h.pPoints = p; h.pPos = pos; h.pSt = st;
  }

  function makeBeam(h, color) {
    const col = color.clone().lerp(WHITE, 0.35);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NB * 3), 3));
    const pm = new THREE.PointsMaterial({
      color: col, size: 0.016, map: glowTex, transparent: true, opacity: 0.0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const pts = new THREE.Points(pg, pm);
    pts.frustumCulled = false;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NL * 3), 3));
    const lm = new THREE.LineBasicMaterial({
      color, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const line = new THREE.Line(lg, lm);
    line.frustumCulled = false;
    pts.visible = line.visible = false;
    scene.add(pts, line);
    h.beamPts = pts; h.beamLine = line;
    h.beamP = pg.attributes.position.array; h.beamL = lg.attributes.position.array;
  }

  // ---- sparkle burst (world space, pooled per pet) ----
  const SPN = 18;
  function makeSparks(h, color) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(SPN * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({
      color: color.clone().lerp(WHITE, 0.6), size: 0.026, map: glowTex, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const p = new THREE.Points(geo, m);
    p.frustumCulled = false;
    p.visible = false;
    scene.add(p);
    h.spPts = p; h.spP = pos; h.spV = new Float32Array(SPN * 3); h.spT = 0;
  }
  function sparkle(h) {
    const P = h.spP, V = h.spV;
    for (let k = 0; k < SPN; k++) {
      const a = Math.random() * TAU, y = Math.random() * 2 - 1, r = Math.sqrt(1 - y * y);
      const sp = 0.4 + Math.random() * 0.8;
      V[k * 3] = Math.cos(a) * r * sp; V[k * 3 + 1] = y * sp + 0.2; V[k * 3 + 2] = Math.sin(a) * r * sp;
      P[k * 3] = h.head.x; P[k * 3 + 1] = h.head.y; P[k * 3 + 2] = h.head.z;
    }
    h.spT = 0.9;
    h.spPts.visible = true;
  }

  // ---- speech bubbles (textures pre-rendered once per message) ----
  const BUB_W = 0.4, BUB_H = 0.2, BUB_LIFE = 3.5;
  const gBubble = new THREE.PlaneGeometry(BUB_W, BUB_H);
  gBubble.translate(0, BUB_H / 2, 0);   // origin at bottom-centre (tail tip)
  const MESSAGES = [
    ['\u00bfEn qu\u00e9 puedo ayudarte hoy?', 'Preg\u00fantame lo que quieras', 'Estoy listo para pensar contigo', 'Pensemos esto con calma', 'Cu\u00e9ntame tu idea'],
    ['\u00bfBusco algo por ti?', 'Puedo ayudarte con eso', '\u00bfQu\u00e9 exploramos hoy?', 'Conecto ideas, \u00bfcu\u00e1les?', '\u00a1Vamos a descubrir algo!'],
    ['\u00bfEn qu\u00e9 puedo servirte?', 'Dime y lo resolvemos', '\u00bfEscribimos algo juntos?', 'Tengo un plan, \u00bfempezamos?', 'Listo para trabajar'],
    ['\u00bfQu\u00e9 quieres saber?', 'Pregunta sin miedo', 'Tengo respuestas, \u00bfy t\u00fa preguntas?', 'Sorpr\u00e9ndeme con una duda', '\u00bfSin filtros? Dispara'],
  ];
  const GREETS = [
    '\u00a1Hola! Soy {n}, \u00bfen qu\u00e9 te ayudo?', '\u00a1Hola! Soy {n}, \u00bfqu\u00e9 exploramos?',
    '\u00a1Hola! \u00bfEn qu\u00e9 puedo servirte?', '\u00a1Hola! Soy {n}, \u00bfqu\u00e9 quieres saber?',
  ];
  const ACTIVATED = [
    '\u00a1Activado! \u00bfQu\u00e9 necesitas?', '\u00a1Despierto! \u00bfQu\u00e9 buscamos?',
    '\u00a1En l\u00ednea! Dime qu\u00e9 necesitas', '\u00a1Libre al fin! \u00bfQu\u00e9 quieres saber?',
  ];
  const HAPPY = [
    ['\u00a1Jeje, gracias!', '\u00a1Eso me gusta!', '\u00a1Otra vez!'],
    ['\u00a1Qu\u00e9 rico, jiji!', '\u00a1Me encanta!', '\u00a1Sigue, sigue!'],
    ['Afecto recibido, gracias', '\u00a1Eso me gusta!', '\u00a1Otra vez, por favor!'],
    ['\u00a1Jaja, cosquillas!', '\u00a1Eso estuvo bien!', '\u00a1Otra vez!'],
  ];
  const PICK = [
    ['\u00a1Wiii!', '\u00bfA d\u00f3nde vamos?'],
    ['\u00a1Wiii, volamos!', '\u00a1Arriba! \u00bfY ahora?'],
    ['\u00bfA d\u00f3nde vamos?', 'Transporte en curso'],
    ['\u00a1Wiii!', '\u00bfA d\u00f3nde me llevas?'],
  ];
  const VOICE = [[1.0, 1.0], [1.2, 1.05], [0.9, 1.0], [0.7, 0.95]]; // [pitch, rate]

  function makeBubbleTexture(text, color) {
    const W = 384, H = 192;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const x0 = 10, y0 = 10, x1 = W - 10, y1 = 146, r = 28, cx = W / 2;
    g.beginPath();
    g.moveTo(x0 + r, y0);
    g.arcTo(x1, y0, x1, y1, r);
    g.arcTo(x1, y1, x0, y1, r);
    g.lineTo(cx + 22, y1);
    g.lineTo(cx, H - 6);
    g.lineTo(cx - 22, y1);
    g.arcTo(x0, y1, x0, y0, r);
    g.arcTo(x0, y0, x1, y0, r);
    g.closePath();
    g.fillStyle = 'rgba(6,10,22,0.86)';
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = '#' + color.getHexString();
    g.shadowColor = g.strokeStyle;
    g.shadowBlur = 10;
    g.stroke();
    g.shadowBlur = 0;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const maxW = x1 - x0 - 36;
    let fs = 40, lines = [text];
    for (; fs >= 22; fs -= 3) {
      g.font = 'bold ' + fs + 'px system-ui, Arial, sans-serif';
      if (g.measureText(text).width <= maxW) { lines = [text]; break; }
      const words = text.split(' ');
      let best = null;
      for (let k = 1; k < words.length; k++) { // best balanced 2-line split
        const l1 = words.slice(0, k).join(' '), l2 = words.slice(k).join(' ');
        const w = Math.max(g.measureText(l1).width, g.measureText(l2).width);
        if (w <= maxW && (!best || w < best.w)) best = { w, l: [l1, l2] };
      }
      if (best) { lines = best.l; break; }
      lines = [text];
    }
    g.fillStyle = '#ffffff';
    g.shadowColor = g.strokeStyle;
    g.shadowBlur = 6;
    const lh = fs * 1.18, cy = (y0 + y1) / 2 + 2;
    for (let k = 0; k < lines.length; k++) {
      g.fillText(lines[k], cx, cy + (k - (lines.length - 1) / 2) * lh);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    return t;
  }

  function makeBubble(h) {
    const k = h.index % 4;
    h.msgs = [];
    for (let m = 0; m < MESSAGES[k].length; m++) {
      h.msgs.push({ text: MESSAGES[k][m], tex: makeBubbleTexture(MESSAGES[k][m], h.color) });
    }
    const gt = GREETS[k].replace('{n}', h.ai.name || 'IA');
    h.greet = { text: gt, tex: makeBubbleTexture(gt, h.color) };
    h.activated = { text: ACTIVATED[k], tex: makeBubbleTexture(ACTIVATED[k], h.color) };
    h.happies = HAPPY[k].map((t) => ({ text: t, tex: makeBubbleTexture(t, h.color) }));
    h.nooo = { text: '\u00a1Nooo!', tex: makeBubbleTexture('\u00a1Nooo!', h.color) };
    h.back = { text: '\u00a1He vuelto!', tex: makeBubbleTexture('\u00a1He vuelto!', h.color) };
    h.picks = PICK[k].map((t) => ({ text: t, tex: makeBubbleTexture(t, h.color) }));
    const mat = new THREE.MeshBasicMaterial({
      map: null, transparent: true, opacity: 0, depthWrite: false, toneMapped: false,
    });
    const mesh = new THREE.Mesh(gBubble, mat);
    mesh.visible = false;
    mesh.renderOrder = 10;
    mesh.frustumCulled = false;
    scene.add(mesh);
    h.bub = { mesh, mat, t: 0, active: false };
  }

  // ---- voice (best effort) ----
  let voiceOn = true;
  let esVoice = null;
  function pickVoice() {
    try {
      const vs = window.speechSynthesis.getVoices();
      if (!vs || !vs.length) return;
      let v = null;
      for (let i = 0; i < vs.length; i++) { if (vs[i].lang && vs[i].lang.toLowerCase().indexOf('es') === 0) { v = vs[i]; break; } }
      esVoice = v;
    } catch (e) { /* ignore */ }
  }
  function speak(i, text) {
    try {
      if (!voiceOn || typeof window === 'undefined' || !window.speechSynthesis ||
          typeof SpeechSynthesisUtterance === 'undefined') return;
      const ss = window.speechSynthesis;
      if (!esVoice) pickVoice();
      ss.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = esVoice && esVoice.lang ? esVoice.lang : 'es-ES';
      if (esVoice) u.voice = esVoice;
      const vp = VOICE[i % 4];
      u.pitch = vp[0]; u.rate = vp[1];
      ss.speak(u);
    } catch (e) { /* ignore */ }
  }
  function setVoice(enabled) {
    voiceOn = !!enabled;
    if (!voiceOn) { try { window.speechSynthesis.cancel(); } catch (e) { /* ignore */ } }
  }

  // show a bubble on hologram i. entry: {text, tex} or undefined = random line
  function say(i, entry) {
    const h = holos[i];
    if (!h || !h.bub) return;
    if (h.dead && entry !== h.nooo) return;
    if (!entry) {
      let m = Math.floor(Math.random() * h.msgs.length);
      if (m === h.lastMsg) m = (m + 1) % h.msgs.length;
      h.lastMsg = m;
      entry = h.msgs[m];
    }
    const b = h.bub;
    b.mat.map = entry.tex;
    b.mat.needsUpdate = true;
    b.t = 0;
    b.active = true;
    b.mesh.visible = true;
    b.mesh.scale.setScalar(0.001);
    b.mat.opacity = 0;
    h.sayCd = 4;
    idleT = Math.max(idleT, 4);
    speak(i, entry.text);
  }
  let idleT = 8;

  for (let i = 0; i < AIS.length; i++) {
    const ai = AIS[i];
    const color = new THREE.Color(ai.color);
    const group = new THREE.Group();   // placed + yaw-faced + bobbed
    const body = new THREE.Group();    // scaled / leaned
    group.add(body);
    group.visible = false;
    const h = {
      index: i, ai, color, group, body,
      mats: [], rot: [],
      act: 0, out: false, baseY: 0,
      scale: HOLO_SCALE_DORMANT,
      label: null,
      head: new THREE.Vector3(),
      yaw: 0, yawInit: false,
      prox: 0, sel: 0, look: 0, charge: 0, burst: 0, beamAmt: 0,
      wakeT: 0, waking: false, woke: false, flare: 0,
      pers: PERSONALITY[i % 4],
      glitchT: 1 + Math.random() * 2, glitchX: 0, glitchY: 0,
      ax: 0, az: 0,
      eye: null, eyeBall: null, irisG: null, pupilM: null, catch1: null, catch2: null, eyeKind: 0,
      eRX: 0, eRY: 0, eOX: 0, eOY: 0, blinkAt: 2 + Math.random() * 3, blinkP: -1, openV: 1,
      bub: null, msgs: null, greetT: -1, sayCd: 0, wasPointed: false, lastMsg: -1,
      pPoints: null, pPos: null, pSt: null,
      beamPts: null, beamLine: null, beamP: null, beamL: null,
      shock: null, scan: null,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), target: new THREE.Vector3(),
      restT: 2 + Math.random() * 3, following: false, holder: null, hOff: new THREE.Vector3(),
      hold: 0, lively: 0, petCd: 0, pickCd: 0, happy: 0, happyEyeT: 0, eyeHap: 0, free: 9,
      tumX: 0, tumZ: 0, tvx: 0, tvz: 0, spinOff: 0, spinV: 0, prevHX: 0, prevHZ: 0,
      dead: false, dying: 0, gone: false, perched: false, perchT: 0, rideK: 0, nooo: null, back: null, greetE: null,
      gFrom: new THREE.Vector3(), gTo: new THREE.Vector3(), gT: 1, gat: 0,
      eyeArc: null, spPts: null, spP: null, spV: null, spT: 0, happies: null, picks: null,
    };
    (builders[i % 4] || builders[0])(h, color);
    addEye(h, color, i % 4);
    makeParticles(h, color);
    makeBeam(h, color);
    makeSparks(h, color);
    body.scale.setScalar(HOLO_SCALE_DORMANT);

    // snap shockwave ring + equip scan ring (not in h.mats: driven manually)
    const shockMat = new THREE.MeshBasicMaterial({
      color: color.clone().lerp(WHITE, 0.4), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const shock = new THREE.Mesh(gShock, shockMat);
    shock.rotation.x = -Math.PI / 2;
    shock.position.y = -0.2;
    shock.visible = false;
    body.add(shock);
    h.shock = shock;
    const scanMat = new THREE.MeshBasicMaterial({
      color: color.clone().lerp(WHITE, 0.6), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const scan = new THREE.Mesh(gShock, scanMat);
    scan.rotation.x = -Math.PI / 2;
    scan.scale.setScalar(0.18);
    scan.visible = false;
    body.add(scan);
    h.scan = scan;

    const lm = new THREE.MeshBasicMaterial({
      map: makeLabelTexture(ai.name),
      color: color.clone(),
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const label = new THREE.Mesh(gLabel, lm);
    h.label = label;
    group.add(label);
    scene.add(group);
    makeBubble(h);
    holos.push(h);
  }

  // ---- placement relative to the camera ----
  let placed = false;
  let validFrames = 0;
  let waited = 0;

  function placeHolograms(finiteCam) {
    if (finiteCam) {
      fwd.set(0, 0, -1).applyQuaternion(camQuat);
      fwd.y = 0;
      if (fwd.lengthSq() < 0.04) fwd.set(0, 0, -1); else fwd.normalize();
    } else {
      camPos.set(0, 1.5, 0);
      fwd.set(0, 0, -1);
    }
    const rx = -fwd.z, rz = fwd.x; // right vector (flat)
    const step = HOLO_SPACING / HOLO_DIST;
    for (let i = 0; i < holos.length; i++) {
      const a = (i - (holos.length - 1) / 2) * step;
      const s = Math.sin(a) * HOLO_DIST, c = Math.cos(a) * HOLO_DIST;
      const g = holos[i].group;
      g.position.set(camPos.x + fwd.x * c + rx * s, camPos.y - 0.05, camPos.z + fwd.z * c + rz * s);
      holos[i].baseY = g.position.y;
      holos[i].pos.copy(g.position);
      holos[i].target.copy(g.position);
      holos[i].vel.set(0, 0, 0);
      holos[i].restT = 2 + Math.random() * 3;
      holos[i].yaw = Math.atan2(camPos.x - g.position.x, camPos.z - g.position.z);
      holos[i].yawInit = true;
      g.rotation.y = holos[i].yaw;
      g.visible = true;
    }
    placed = true;
  }

  function tryPlace(camera, dt) {
    camera.getWorldPosition(camPos);
    camera.getWorldQuaternion(camQuat);
    const finite = isFinite(camPos.x + camPos.y + camPos.z + camQuat.x + camQuat.y + camQuat.z + camQuat.w);
    const identity = camPos.lengthSq() < 1e-8 && Math.abs(camQuat.w) > 0.999999;
    if (finite && !identity) validFrames++; else validFrames = 0;
    waited += dt;
    if (validFrames >= 3) placeHolograms(true);
    else if (waited > PLACE_TIMEOUT) placeHolograms(finite);
  }

  // ======================================================================
  // INTERACTION (free hand)
  // ======================================================================
  let pinching = false;
  let offT = 0;
  let held = null;
  let lostTimer = 0;
  let surge = 0;
  let tipValid = false;
  const tipPos = new THREE.Vector3();

  function jointOk(j) { return !!j && j.visible !== false; }

  // ---- per-hand state (pinch point, fingertip speeds, pinch-point history for throws) ----
  const HMASK = 15;
  function makeHS(hand) {
    return {
      hand, th: new THREE.Vector3(), ix: new THREE.Vector3(), md: new THREE.Vector3(), mid: new THREE.Vector3(),
      ixPrev: new THREE.Vector3(), mdPrev: new THREE.Vector3(), hasPrev: false, hasMdPrev: false,
      valid: false, mdOk: false, spI: 0, spM: 0, pinching: false, lost: 0, heldPet: null,
      hist: new Float32Array((HMASK + 1) * 4), hI: 0, hN: 0,
      sq: new Float32Array(15), sqY: new Float32Array(5), sqV: new Float32Array(5),
      sqOk: new Uint8Array(5), sqHas: new Uint8Array(5),
    };
  }
  const HS_O = makeHS(otherHand);
  const HS_G = makeHS(gauntletHand);
  let clock = 0;

  // fills hs.th/ix/md/mid + tip speeds; returns pinch distance or -1 if untracked
  function readHandState(hs, dt) {
    hs.valid = false; hs.mdOk = false;
    const H = hs.hand;
    if (!H || H.visible === false || !H.joints) { hs.hasPrev = hs.hasMdPrev = false; return -1; }
    const J = H.joints;
    const th = J['thumb-tip'], ix = J['index-finger-tip'];
    if (!jointOk(th) || !jointOk(ix)) { hs.hasPrev = hs.hasMdPrev = false; return -1; }
    th.getWorldPosition(hs.th);
    ix.getWorldPosition(hs.ix);
    if (!isFinite(hs.th.x + hs.th.y + hs.th.z + hs.ix.x + hs.ix.y + hs.ix.z) ||
        (hs.th.lengthSq() < 1e-10 && hs.ix.lengthSq() < 1e-10)) { hs.hasPrev = hs.hasMdPrev = false; return -1; }
    hs.mid.addVectors(hs.th, hs.ix).multiplyScalar(0.5);
    const md = J['middle-finger-tip'];
    if (jointOk(md)) {
      md.getWorldPosition(hs.md);
      hs.mdOk = isFinite(hs.md.x + hs.md.y + hs.md.z) && hs.md.lengthSq() > 1e-10;
    }
    if (hs.hasPrev && dt > 0) hs.spI += (hs.ix.distanceTo(hs.ixPrev) / dt - hs.spI) * 0.6; else hs.spI = 0;
    if (hs.mdOk && hs.hasMdPrev && dt > 0) hs.spM += (hs.md.distanceTo(hs.mdPrev) / dt - hs.spM) * 0.6; else hs.spM = 0;
    hs.ixPrev.copy(hs.ix); hs.hasPrev = true;
    if (hs.mdOk) { hs.mdPrev.copy(hs.md); hs.hasMdPrev = true; } else hs.hasMdPrev = false;
    hs.valid = true;
    // history of the pinch point
    const o = hs.hI * 4;
    hs.hist[o] = clock; hs.hist[o + 1] = hs.mid.x; hs.hist[o + 2] = hs.mid.y; hs.hist[o + 3] = hs.mid.z;
    hs.hI = (hs.hI + 1) & HMASK;
    if (hs.hN <= HMASK) hs.hN++;
    return hs.th.distanceTo(hs.ix);
  }

  // pinch point velocity over the last ~100 ms (writes into out)
  function handVel(hs, out) {
    out.set(0, 0, 0);
    if (hs.hN < 2) return;
    const n = (hs.hI + HMASK) & HMASK;
    const tN = hs.hist[n * 4];
    let best = -1;
    for (let k = 1; k < hs.hN; k++) {
      const idx = (hs.hI + HMASK - k) & HMASK;
      if (tN - hs.hist[idx * 4] > 0.11) break;
      best = idx;
    }
    if (best < 0) return;
    const span = tN - hs.hist[best * 4];
    if (span < 0.03) return;
    out.set(hs.hist[n * 4 + 1] - hs.hist[best * 4 + 1], hs.hist[n * 4 + 2] - hs.hist[best * 4 + 2],
            hs.hist[n * 4 + 3] - hs.hist[best * 4 + 3]).multiplyScalar(1 / span);
  }

  // fills mid, tipPos; returns pinch distance or -1 if untracked
  function readOtherHand(dt) {
    tipValid = false;
    const d = readHandState(HS_O, dt);
    if (d < 0) return -1;
    mid.copy(HS_O.mid);
    tipPos.copy(HS_O.ix);
    tipValid = true;
    return d;
  }

  // ---- pets: grab / release / petting ----
  const tmpV = new THREE.Vector3();
  const HOLD_REST = new THREE.Vector3(0, -0.03, 0);

  function petDist(h, p) { // distance from point p to the pet's head / body centre / lower body
    const g = h.group.position, sc = h.scale;
    const dx = p.x - g.x, dz = p.z - g.z;
    const dxz = dx * dx + dz * dz;
    let best = 1e9;
    for (let k = 0; k < 3; k++) {
      const dy = p.y - (g.y + (k === 0 ? HEAD_Y : (k === 1 ? 0.02 : -0.1)) * sc);
      const d2 = dxz + dy * dy;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }

  function petReady(h) { return !gathered && !h.dead && !h.perched && h.group.visible && !h.holder && !(h.waking && h.wakeT < 0.9); }

  function grabPet(hs) {
    let best = null, bestR = 1;
    for (let i = 0; i < holos.length; i++) {
      const h = holos[i];
      if (!petReady(h)) continue;
      const r = PET_GRAB_R * Math.max(0.8, h.scale / 1.2);
      const q = petDist(h, hs.mid) / r;
      if (q < bestR) { bestR = q; best = h; }
    }
    if (!best) return;
    best.holder = hs;
    hs.heldPet = best;
    best.hOff.subVectors(best.pos, hs.mid);
    if (best.hOff.length() > 0.2) best.hOff.setLength(0.2);
    best.vel.set(0, 0, 0);
    best.following = false;
    best.burst = Math.max(best.burst, 0.2);
    play('pluck', { index: best.index, id: best.ai.id, color: best.ai.color, soft: true });
    if (best.pickCd <= 0 && Math.random() < 0.5 && best.picks) {
      best.pickCd = 8;
      say(best.index, best.picks[Math.floor(Math.random() * best.picks.length)]);
    }
  }

  function releasePet(hs, lostTrack) {
    const h = hs.heldPet;
    hs.heldPet = null;
    if (!h) return;
    h.holder = null;
    if (lostTrack) tmpV.set(0, 0, 0); else handVel(hs, tmpV);
    const sp = tmpV.length();
    if (sp > MAX_THROW) tmpV.multiplyScalar(MAX_THROW / sp);
    h.vel.copy(tmpV);
    h.free = 0;
    h.petCd = Math.max(h.petCd, 0.6);
    const k = Math.min(sp, MAX_THROW);
    h.tvx = (Math.random() - 0.5) * 2 * (1.5 + k * 1.3);
    h.tvz = (Math.random() - 0.5) * 2 * (1.5 + k * 1.3);
    h.spinV = (Math.random() - 0.5) * 2 * (2 + k * 2.5);
    h.target.copy(h.pos);
    h.target.y = Math.min(1.9, Math.max(0.8, h.target.y));
    h.restT = 1.2 + Math.random() * 1.5;
  }

  function petReact(h) {
    h.petCd = 3;
    h.happy = 1;
    h.happyEyeT = 1.1;
    h.vel.y += 0.7;
    h.spinV += (Math.random() < 0.5 ? -1 : 1) * 7;
    h.tvz += (Math.random() - 0.5) * 6;
    h.burst = Math.max(h.burst, 0.35);
    sparkle(h);
    play('pluck', { index: h.index, id: h.ai.id, color: h.ai.color, soft: true });
    if (h.happies) say(h.index, h.happies[Math.floor(Math.random() * h.happies.length)]);
  }

  function updatePetting(hs) {
    if (!hs.valid || hs.pinching || hs.heldPet) return;
    const sp = hs.mdOk && hs.spM > hs.spI ? hs.spM : hs.spI;
    if (sp < PET_TOUCH_V) return;
    for (let i = 0; i < holos.length; i++) {
      const h = holos[i];
      if (h.petCd > 0 || !petReady(h)) continue;
      if (petDist(h, hs.ix) < PET_TOUCH_R || (hs.mdOk && petDist(h, hs.md) < PET_TOUCH_R)) petReact(h);
    }
  }

  function updateGauntletPinch(dt) {
    const hs = HS_G;
    const d = readHandState(hs, dt);
    if (d >= 0) {
      hs.lost = 0;
      if (!hs.pinching && d < PINCH_ON) { hs.pinching = true; grabPet(hs); }
      else if (hs.pinching && d > PINCH_OFF) { hs.pinching = false; releasePet(hs, false); }
    } else if (hs.heldPet) {
      hs.lost += dt;
      if (hs.lost > LOST_GRACE) { hs.pinching = false; releasePet(hs, true); }
    } else hs.pinching = false;
  }

  function isOut(c) { return c.state !== 'seated'; }

  function tryGrab() {
    let best = null, bestD = GRAB_RADIUS;
    for (let i = 0; i < cores.length; i++) {
      const c = cores[i];
      if (c.state === 'held') continue;
      c.group.getWorldPosition(tmpA);
      const d = tmpA.distanceTo(mid);
      if (d < bestD) { bestD = d; best = c; }
    }
    if (!best) return;
    scene.attach(best.group);         // keeps world transform
    best.group.quaternion.set(0, 0, 0, 1);
    best.state = 'held';
    best.flash = Math.max(best.flash, 0.8);
    held = best;
    play('pluck', { index: best.index, id: best.ai.id, color: best.ai.color });
  }

  function releaseHeld(lost) {
    const c = held;
    held = null;
    if (!c) return;
    let near = false;
    if (c.socket && !lost) {
      c.socket.updateWorldMatrix(true, false);
      c.socket.getWorldPosition(tmpB);
      c.group.getWorldPosition(tmpA);
      near = tmpA.distanceTo(tmpB) < SNAP_RADIUS;
    }
    if (near) {
      c.socket.attach(c.group);       // keep world position, then glide to seat
      c.group.quaternion.set(0, 0, 0, 1);
      c.group.scale.setScalar(1);
      c.state = 'returning';
    } else {
      c.state = 'floating';
      c.floatBase.copy(c.group.position);
    }
  }

  function updateInteraction(dt) {
    const d = readOtherHand(dt);
    const wasPinch = pinching;
    if (d >= 0) {
      lostTimer = 0;
      if (!pinching && d < PINCH_ON) { pinching = true; offT = 0; tryGrab(); }
      else if (pinching) {
        if (d > PINCH_OFF) {
          offT += dt;
          if (offT >= PINCH_DEBOUNCE) { pinching = false; offT = 0; releaseHeld(false); }
        } else offT = 0;
      }
    } else if (held || HS_O.heldPet) {
      lostTimer += dt;
      if (lostTimer > LOST_GRACE_HELD) { pinching = false; offT = 0; releaseHeld(true); }
    } else {
      pinching = false; offT = 0;
    }
    HS_O.pinching = pinching;
    if (pinching && d >= 0 && !held && !HS_O.heldPet) tryGrab();   // pinch slid onto a gem
    if (!wasPinch && pinching && !held) grabPet(HS_O);   // cores keep priority
    if (HS_O.heldPet && !pinching) releasePet(HS_O, d < 0);

    // touch flash on seated cores with the index tip
    if (tipValid && !pinching) {
      for (let i = 0; i < cores.length; i++) {
        const c = cores[i];
        if (c.state !== 'seated' || c.touchCd > 0) continue;
        c.group.getWorldPosition(tmpA);
        if (tmpA.distanceTo(tipPos) < TOUCH_RADIUS) {
          c.flash = 1;
          c.touchCd = TOUCH_COOLDOWN;
          play('pluck', { index: c.index, id: c.ai.id, color: c.ai.color, soft: true });
        }
      }
    }
  }

  // ======================================================================
  // PER-FRAME
  // ======================================================================
  function updateCores(dt, time) {
    for (let i = 0; i < cores.length; i++) {
      const c = cores[i];
      const g = c.group;
      if (c.touchCd > 0) c.touchCd -= dt;
      if (c.flash > 0) c.flash = Math.max(0, c.flash - dt * 1.8);

      if (c.state === 'held') {
        g.position.lerp(mid, 1 - Math.exp(-35 * dt));
      } else if (c.state === 'returning') {
        g.position.lerp(SEAT_OFFSET, 1 - Math.exp(-18 * dt));
        if (g.position.distanceTo(SEAT_OFFSET) < 0.0015) {
          g.position.copy(SEAT_OFFSET);
          c.state = 'seated';
          c.flash = 1;
          play('seat', { index: c.index, id: c.ai.id, color: c.ai.color });
        }
      } else if (c.state === 'floating') {
        const t = time * 1.7 + c.phase;
        g.position.set(c.floatBase.x + Math.sin(t * 0.6) * 0.002,
                       c.floatBase.y + Math.sin(t) * 0.006,
                       c.floatBase.z + Math.cos(t * 0.5) * 0.002);
      }

      const out = c.state !== 'seated';
      const pulse = 0.5 + 0.5 * Math.sin(time * 3 + c.phase);
      const spin = (out ? 2.2 : 0.8) + surge * 4;
      c.outer.rotation.y += dt * spin;
      c.outer.rotation.x += dt * spin * 0.6;
      c.inner.rotation.y -= dt * spin * 1.4;
      c.inner.rotation.z += dt * spin * 0.8;

      c.outer.material.emissiveIntensity = 1.0 + pulse * 0.6 + (out ? 0.7 : 0) + c.flash * 2.0 + surge * 2.0;
      const ss = 0.065 + pulse * 0.01 + (out ? 0.015 : 0) + c.flash * 0.05 + surge * 0.05;
      c.sprite.scale.set(ss, ss, 1);
      c.sprite.material.opacity = Math.min(1, 0.5 + pulse * 0.25 + c.flash * 0.4 + surge * 0.3);
      const s = 1 + c.flash * 0.25 + surge * 0.2;
      c.outer.scale.setScalar(s);

      // socket trim glow on the gauntlet
      if (gauntlet && typeof gauntlet.setCoreGlow === 'function') {
        let lvl = out ? 0.08 : 0.5 + pulse * 0.25;
        lvl = Math.min(1, lvl + c.flash * 0.4 + surge * 0.5);
        if (Math.abs(lvl - c.lastGlow) > 0.01) {
          c.lastGlow = lvl;
          gauntlet.setCoreGlow(i, lvl);
        }
      }
    }
  }


  // ======================================================================
  // GAUNTLET-HAND AWARENESS (wrist position + index pointing ray)
  // ======================================================================
  const wristPos = new THREE.Vector3();
  const pOrig = new THREE.Vector3();
  const pDir = new THREE.Vector3();
  const pTip = new THREE.Vector3();
  const vHolo = new THREE.Vector3();
  const coreW = new THREE.Vector3();
  let wristValid = false;
  let pointValid = false;
  let trackMix = 0;        // smoothed 0..1 "gauntlet hand tracked"
  let fistTarget = 0;
  let gathered = false;
  let wakeActive = false;

  function readGauntletHand() {
    wristValid = false;
    pointValid = false;
    const H = gauntletHand;
    if (!H || H.visible === false || !H.joints) return;
    const J = H.joints;
    const w = J['wrist'];
    if (!jointOk(w)) return;
    w.getWorldPosition(wristPos);
    if (!isFinite(wristPos.x + wristPos.y + wristPos.z) || wristPos.lengthSq() < 1e-10) return;
    wristValid = true;
    const a = J['index-finger-phalanx-proximal'], b = J['index-finger-tip'];
    if (!jointOk(a) || !jointOk(b)) return;
    a.getWorldPosition(pOrig);
    b.getWorldPosition(pTip);
    pDir.subVectors(pTip, pOrig);
    const l = pDir.length();
    if (!isFinite(l) || l < 1e-4 || pOrig.lengthSq() < 1e-10) return;
    pDir.multiplyScalar(1 / l);
    pointValid = true;
  }

  function wrapAngle(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }

  // ---- pet motion: carried / thrown / wandering ----
  const tmpD = new THREE.Vector3();
  const tmpC = new THREE.Vector3();

  function pickTarget(h, i) {
    let bestScore = -1;
    for (let t = 0; t < 3; t++) {
      const a = Math.random() * TAU, r = 0.6 + Math.random() * (PET_WANDER_R - 0.6);
      tmpC.set(camPos.x + Math.cos(a) * r, 1.0 + Math.random() * 0.7, camPos.z + Math.sin(a) * r);
      let md = 9;
      for (let j = 0; j < holos.length; j++) {
        if (j === i) continue;
        const o = holos[j];
        const d1 = tmpC.distanceTo(o.target), d2 = tmpC.distanceTo(o.pos);
        if (d1 < md) md = d1;
        if (d2 < md) md = d2;
      }
      if (md > bestScore) { bestScore = md; h.target.copy(tmpC); }
    }
    h.restT = h.pers.rest * (0.6 + Math.random() * 0.8) * (1 - 0.5 * h.lively);
  }

  // ---- squash = destroy ----
  const SQ_NAMES = ['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip', 'middle-finger-metacarpal'];
  function readSquash(hs, dt) {
    const H = hs.hand;
    if (!hs.valid || !H || !H.joints) { hs.sqOk.fill(0); hs.sqHas.fill(0); return; }
    for (let k = 0; k < 5; k++) {
      hs.sqOk[k] = 0;
      const j = H.joints[SQ_NAMES[k]];
      if (!jointOk(j)) { hs.sqHas[k] = 0; continue; }
      j.getWorldPosition(tmpA);
      if (!isFinite(tmpA.x + tmpA.y + tmpA.z) || tmpA.lengthSq() < 1e-10) { hs.sqHas[k] = 0; continue; }
      hs.sq[k * 3] = tmpA.x; hs.sq[k * 3 + 1] = tmpA.y; hs.sq[k * 3 + 2] = tmpA.z;
      if (hs.sqHas[k] && dt > 0) hs.sqV[k] += ((hs.sqY[k] - tmpA.y) / dt - hs.sqV[k]) * 0.6; else hs.sqV[k] = 0;
      hs.sqY[k] = tmpA.y; hs.sqHas[k] = 1; hs.sqOk[k] = 1;
    }
  }

  function destroyPet(h) {
    if (h.holder) releasePet(h.holder, true);
    h.dead = true; h.dying = DIE_T; h.gone = false; h.perched = false;
    h.happyEyeT = 0; h.burst = 1; h.vel.set(0, 0, 0);
    sparkle(h);
    for (let k = 0; k < SPN * 3; k++) h.spV[k] *= 2.4;
    h.spT = 1.2;
    say(h.index, h.nooo);
    play('crackle');
    play('pluck', { pitch: 0.5 });
  }

  function updateSquash(hs) {
    if (!hs.valid) return;
    if (hs === HS_O && pinching) return;
    for (let i = 0; i < holos.length; i++) {
      const h = holos[i];
      if (!h.perched || h.dead || h.perchT < 0.3 || h.rideK < 0.6) continue;
      let hit = false, fist = 0;
      for (let k = 0; k < 5; k++) {
        if (!hs.sqOk[k]) continue;
        tmpB.set(hs.sq[k * 3], hs.sq[k * 3 + 1], hs.sq[k * 3 + 2]);
        const d = petDist(h, tmpB);
        if (k !== 3 && d < 0.05 && hs.sqV[k] > 0.4) hit = true;
        if (k < 4 && d < 0.06) fist++;
      }
      if (hit || fist >= 4) destroyPet(h);
    }
  }

  function regen(h, i, c) {
    h.dead = false; h.gone = false; h.dying = 0; h.perched = false; h.rideK = 0; h.perchT = 0; h.holder = null;
    c.group.getWorldPosition(coreW);
    h.pos.set(coreW.x, coreW.y + 0.35, coreW.z);
    h.vel.set(0, 0, 0); h.free = 0; h.following = false;
    h.target.copy(h.pos); h.restT = 1;
    h.group.position.copy(h.pos);
    h.group.visible = true;
    h.waking = true; h.wakeT = 0; h.woke = false; h.flare = 0;
    h.eyeBall.visible = true; h.eyeArc.visible = false; h.eyeHap = 0; h.happyEyeT = 0;
    h.burst = 0; h.tumX = h.tumZ = h.tvx = h.tvz = h.spinV = h.spinOff = 0;
    h.greetT = 1.0; h.greetE = h.back;
    c.flash = 1;
  }

  function stepPet(h, i, dt, time, camOk, kAct) {
    const pos = h.pos, vel = h.vel, g = h.group;
    h.hold += ((h.holder ? 1 : 0) - h.hold) * (1 - Math.exp(-10 * dt));
    h.lively += ((h.out ? 1 : 0) - h.lively) * kAct;
    if (h.petCd > 0) h.petCd -= dt;
    if (h.pickCd > 0) h.pickCd -= dt;
    if (h.happy > 0) h.happy = Math.max(0, h.happy - dt / 1.6);
    if (h.happyEyeT > 0) h.happyEyeT -= dt;
    const ox = pos.x, oz = pos.z;

    const wantPerch = cores[i].state !== 'seated' && !gathered && !h.dead;
    if (wantPerch !== h.perched) {
      h.perched = wantPerch;
      if (wantPerch) { if (h.holder) releasePet(h.holder, true); h.following = false; h.perchT = 0; }
      else if (!gathered && !h.dead) { // hop off the core
        vel.y += 0.9; h.free = 0; h.target.copy(pos); h.restT = 0.6 + Math.random() * 1.2;
        h.tvx += (Math.random() - 0.5) * 3;
      }
    }

    if (h.perched) {
      h.perchT += dt;
      cores[i].group.getWorldPosition(coreW);
      const tx = coreW.x, ty = coreW.y + 0.04 + 0.2 * h.scale, tz = coreW.z;
      const ex = tx - pos.x, ey = ty - pos.y, ez = tz - pos.z;
      const stt = 0.08 + Math.min(0.35, Math.sqrt(ex * ex + ey * ey + ez * ez) * 0.4);
      const om = 2 / stt, xx = om * dt, eK = 1 / (1 + xx + 0.48 * xx * xx + 0.235 * xx * xx * xx);
      let tp = (vel.x - om * ex) * dt; vel.x = (vel.x - om * tp) * eK; pos.x = tx + (-ex + tp) * eK;
      tp = (vel.y - om * ey) * dt; vel.y = (vel.y - om * tp) * eK; pos.y = ty + (-ey + tp) * eK;
      tp = (vel.z - om * ez) * dt; vel.z = (vel.z - om * tp) * eK; pos.z = tz + (-ez + tp) * eK;
      h.free = 0;
    } else if (h.dead) {
      vel.set(0, 0, 0);
    } else if (h.holder) {
      const hs = h.holder;
      h.hOff.lerp(HOLD_REST, 1 - Math.exp(-6 * dt));
      tmpD.copy(hs.mid).add(h.hOff);
      pos.lerp(tmpD, 1 - Math.exp(-18 * dt));
      vel.set(0, 0, 0);
      h.free = 0;
      // swing a little against the carrying motion
      const k = 1 / dt;
      h.tvz += -(pos.x - ox) * k * 3 * dt;
      h.tvx += (pos.z - oz) * k * 3 * dt;
    } else if (gathered) {
      // fly to the formation slot (ease-out), then stay perfectly still
      if (h.gT < 1) h.gT = Math.min(1, h.gT + dt / GATHER_FLY);
      const e = 1 - (1 - h.gT) * (1 - h.gT) * (1 - h.gT);
      pos.x = h.gFrom.x + (h.gTo.x - h.gFrom.x) * e;
      pos.y = h.gFrom.y + (h.gTo.y - h.gFrom.y) * e;
      pos.z = h.gFrom.z + (h.gTo.z - h.gFrom.z) * e;
      vel.set(0, 0, 0);
      h.free = 0;
    } else {
      h.free += dt;
      if (camOk) {
        const hx = camPos.x - pos.x, hz = camPos.z - pos.z;
        const hd = Math.sqrt(hx * hx + hz * hz);
        if (!h.following && hd > FOLLOW_DIST) h.following = true;
        else if (h.following && hd < FOLLOW_TO + 0.5) { h.following = false; pickTarget(h, i); }
        if (h.following) {
          const a = Math.atan2(-hz, -hx) + (i - (holos.length - 1) / 2) * 0.3;
          h.target.set(camPos.x + Math.cos(a) * FOLLOW_TO, 1.3, camPos.z + Math.sin(a) * FOLLOW_TO);
        } else {
          tmpD.subVectors(h.target, pos);
          if (tmpD.lengthSq() < 0.01) {
            h.restT -= dt;
            if (h.restT <= 0) pickTarget(h, i);
          }
        }
        // desired velocity
        tmpD.subVectors(h.target, pos);
        const dist = tmpD.length();
        let speed = PET_SPEED * h.pers.spd * (1 + 0.9 * h.lively);
        if (h.following) speed = Math.min(1.6, Math.max(speed, 0.5 + 0.35 * (hd - FOLLOW_TO)));
        const vm = Math.min(speed, dist * 0.9);
        if (dist > 1e-4) tmpD.multiplyScalar(vm / dist); else tmpD.set(0, 0, 0);
        tmpD.y += Math.sin(time * 5 + i * 1.7) * 0.12 * h.lively;
        // separation from the other pets and from the user's head
        for (let j = 0; j < holos.length; j++) {
          if (j === i) continue;
          const o = holos[j];
          if (o.dead) continue;
          let dx = pos.x - o.pos.x, dy = pos.y - o.pos.y, dz = pos.z - o.pos.z;
          const dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dd < PET_SEP) {
            if (dd < 1e-4) { dx = (i - j) * 0.01; dz = 0.01; dy = 0; }
            const f = (PET_SEP - dd) / PET_SEP * 0.5 / (dd < 1e-4 ? 0.01 : dd);
            tmpD.x += dx * f; tmpD.y += dy * f * 0.5; tmpD.z += dz * f;
          }
        }
        if (hd < 0.6 && hd > 1e-4) {
          const f = (0.6 - hd) * 1.5 / hd;
          tmpD.x -= hx * f; tmpD.z -= hz * f;
        }
        const u = Math.min(1, h.free / 1.2);
        const rate = 1.1 + 3.4 * u * u * (3 - 2 * u);
        const kv = 1 - Math.exp(-rate * dt);
        vel.x += (tmpD.x - vel.x) * kv;
        vel.y += (tmpD.y - vel.y) * kv;
        vel.z += (tmpD.z - vel.z) * kv;
      } else {
        vel.multiplyScalar(Math.exp(-2 * dt));
      }
      // soft limits
      if (pos.y > Y_MAX) vel.y -= (pos.y - Y_MAX) * 30 * dt;
      else if (pos.y < Y_MIN) vel.y += (Y_MIN - pos.y) * 30 * dt;
      pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
      if (pos.y < FLOOR) {
        pos.y = FLOOR; if (vel.y < 0) { vel.y = -vel.y * 0.45; h.tvx += (Math.random() - 0.5) * 3; }
      } else if (pos.y > CEIL) {
        pos.y = CEIL; if (vel.y > 0) { vel.y = -vel.y * 0.45; h.tvz += (Math.random() - 0.5) * 3; }
      }
    }
    // tumble spring (wobbles after a throw, then settles) + spin
    h.tvx += (-h.tumX * 14 - h.tvx * 2.4) * dt;
    h.tvz += (-h.tumZ * 14 - h.tvz * 2.4) * dt;
    h.tumX += h.tvx * dt; h.tumZ += h.tvz * dt;
    h.spinOff = wrapAngle(h.spinOff);
    h.spinV += (-h.spinOff * 3 - h.spinV * 1.8) * dt;
    h.spinOff += h.spinV * dt;
    h.baseY = pos.y;
    g.position.x = pos.x; g.position.z = pos.z; g.position.y = pos.y;
  }

  function updateSparks(h, dt) {
    if (h.spT <= 0) { if (h.spPts.visible) h.spPts.visible = false; return; }
    h.spT -= dt;
    const P = h.spP, V = h.spV, dr = Math.exp(-2.5 * dt);
    for (let k = 0; k < SPN * 3; k++) { P[k] += V[k] * dt; V[k] *= dr; }
    h.spPts.geometry.attributes.position.needsUpdate = true;
    h.spPts.material.opacity = Math.max(0, Math.min(1, h.spT / 0.5));
  }

  // speech bubble (billboard, pop-in, fade-out); returns true while visible
  function stepBubble(h, i, dt, time, sc) {
    const bb = h.bub;
    if (!bb.active) return false;
    bb.t += dt;
    const t = bb.t;
    if (t >= BUB_LIFE) { bb.active = false; bb.mesh.visible = false; return false; }
    let bs = 1;
    if (t < 0.28) { const x = t / 0.28 - 1; bs = 1 + 2.70158 * x * x * x + 1.70158 * x * x; }
    bb.mesh.scale.setScalar(Math.max(0.001, bs));
    bb.mat.opacity = t > BUB_LIFE - 0.5 ? (BUB_LIFE - t) / 0.5 : Math.min(1, t / 0.12);
    bb.mesh.position.set(h.head.x, h.head.y + 0.17 * sc + 0.03 + Math.sin(time * 2 + i) * 0.006, h.head.z);
    bb.mesh.quaternion.copy(camQuat);
    return true;
  }

  function updateHolos(dt, time, camera) {
    if (!placed) return;
    if (camera) camera.getWorldPosition(camPos);
    const camOk = isFinite(camPos.x + camPos.y + camPos.z);
    scanTex.offset.y = -(time * 0.15) % 1;

    readGauntletHand();
    trackMix += ((wristValid ? 1 : 0) - trackMix) * (1 - Math.exp(-5 * dt));

    // which hologram is pointed at (smallest angle within 12 deg)
    let pointed = -1;
    if (pointValid && !gathered) {
      let bestCos = POINT_COS;
      for (let i = 0; i < holos.length; i++) {
        const h = holos[i];
        if (h.dead) continue;
        vHolo.subVectors(h.head, pOrig);
        const d = vHolo.length();
        if (d < 0.05) continue;
        const cs = vHolo.dot(pDir) / d;
        if (cs > bestCos) { bestCos = cs; pointed = i; }
      }
    }

    let anyBubble = false;
    camera && camera.getWorldQuaternion(camQuat);
    const kAct = 1 - Math.exp(-4 * dt);
    const kFast = 1 - Math.exp(-8 * dt);
    wakeActive = false;
    for (let i = 0; i < holos.length; i++) {
      const h = holos[i];
      const c = cores[i];
      const P = h.pers;
      const out = isOut(c);
      if (out !== h.out) {
        h.out = out;
        if (out && !h.dead) say(i, h.activated);
        play('hum', { index: i, id: h.ai.id, color: h.ai.color, active: out });
      }
      h.act += ((out ? 1 : 0) - h.act) * kAct;
      const act = h.act;
      const flash = c.flash;
      const g = h.group;
      const noWrist = gathered || h.perched;

      if (h.dying > 0) {
        h.dying -= dt;
        if (h.dying <= 0) {
          h.dying = 0; h.gone = true; g.visible = false;
          if (h.bub.active) h.bub.t = Math.max(h.bub.t, BUB_LIFE - 0.5);
        }
      }
      if (h.dead && !h.dying && !out) regen(h, i, c);
      if (h.gone) {
        if (g.visible) g.visible = false;
        updateSparks(h, dt);
        h.beamAmt = 0;
        if (h.beamPts.visible) h.beamPts.visible = h.beamLine.visible = false;
        if (stepBubble(h, i, dt, time, h.scale)) anyBubble = true;
        continue;
      }

      // ---- equip wake-up sequence (staggered) ----
      let wakeMul = 1, scanP = -1;
      if (h.waking) {
        h.wakeT += dt;
        const t = h.wakeT;
        if (t < 0) { wakeMul = 0; }
        else {
          if (!h.woke) { h.woke = true; c.flash = Math.max(c.flash, 1); }
          if (t < 0.9) { scanP = t / 0.9; wakeMul = 0.1 + 0.9 * scanP; h.flare = 0; }
          else if (t < 1.8) { h.flare = 1 - (t - 0.9) / 0.9; }
          else { h.flare = 0; h.waking = false; h.woke = false; }
        }
        wakeActive = true;
      }

      stepPet(h, i, dt, time, camOk, kAct);
      updateSparks(h, dt);

      // ---- smoothed reactions ----
      let proxT = 0, dist = 9;
      h.head.set(g.position.x, g.position.y + HEAD_Y * h.scale, g.position.z);
      h.gat += ((gathered ? 1 : 0) - h.gat) * (1 - Math.exp(-(gathered ? 7 : 8) * dt));
      h.rideK += ((h.perched ? 1 : 0) - h.rideK) * (1 - Math.exp(-8 * dt));
      if (wristValid && !noWrist) {
        dist = h.head.distanceTo(wristPos);
        proxT = Math.max(0, 1 - dist / PROX_RADIUS);
      }
      h.prox += (proxT - h.prox) * kFast;
      h.sel += (((pointed === i) ? 1 : 0) - h.sel) * kFast;
      if (h.sayCd > 0) h.sayCd -= dt;
      if (pointed === i) {
        if (!h.wasPointed && h.sayCd <= 0 && !(h.waking && h.wakeT < 0.9)) say(i);
        h.wasPointed = true;
      } else h.wasPointed = false;
      if (h.greetT >= 0) { h.greetT -= dt; if (h.greetT < 0) { h.greetT = -1; say(i, h.greetE || h.greet); h.greetE = null; } }
      h.look += (trackMix - h.look) * kAct;
      h.charge += (fistTarget - h.charge) * (1 - Math.exp(-(fistTarget > h.charge ? 6 : 3) * dt));
      if (h.burst > 0) h.burst = Math.max(0, h.burst - dt * 0.9);
      const prox = h.prox, sel = h.sel, charge = h.charge, burst = h.burst;

      const dieMul = h.dying > 0 ? (0.25 + 0.75 * Math.random()) * Math.min(1, h.dying / 0.4) : 1;
      const inten = (0.3 + 0.7 * act + 0.6 * flash + 0.8 * surge + 0.5 * prox + 0.6 * sel +
                     0.7 * charge + 1.0 * h.flare + 0.8 * burst + 0.3 * h.hold + 0.6 * h.happy) * wakeMul * dieMul;
      for (let k = 0; k < h.mats.length; k++) {
        const e = h.mats[k];
        e.m.opacity = Math.min(1, e.base * inten);
      }

      // ---- scale: breathing, crouch when charging, swell when excited ----
      const breathe = 1 + 0.025 * Math.sin(time * 1.6 * P.bf + i * 2.1);
      const sc = (HOLO_SCALE_DORMANT + (HOLO_SCALE_ACTIVE - HOLO_SCALE_DORMANT) * act) *
                 (1 + 0.2 * flash + 0.25 * surge + 0.1 * prox + 0.25 * h.flare + 0.2 * burst + 0.1 * h.happy) *
                 (1 - 0.16 * charge) * (1 - (1 - PET_HELD_SCALE) * h.hold) * breathe * (1 - (1 - GATHER_SCALE) * h.gat) * (1 - (1 - PERCH_SCALE) * h.rideK);
      h.scale = sc;
      let sy = sc * (1 - 0.14 * charge);
      let by = 0;
      if (scanP >= 0) { // materialize bottom-up from a scan line
        const e = scanP * scanP * (3 - 2 * scanP);
        sy = Math.max(0.001, sy * e);
        by = -0.2 * sc * (1 - e);
      }
      h.body.scale.set(sc * (1 + 0.1 * charge), sy, sc * (1 + 0.1 * charge));
      h.body.position.y = by;
      if (scanP >= 0 || h.flare > 0) {
        h.scan.visible = scanP >= 0;
        if (scanP >= 0) {
          const e = scanP * scanP * (3 - 2 * scanP);
          h.scan.position.y = -0.2 + 0.47 * e;
          h.scan.scale.setScalar(0.1 + 0.14 * Math.sin(Math.PI * e) + 0.08);
          h.scan.material.opacity = 0.9 * (1 - 0.4 * e);
        }
      } else if (h.scan.visible) h.scan.visible = false;

      // ---- rotations of parts ----
      const spin = (0.25 + 2.2 * act + 3 * surge + 1.6 * prox + 1.2 * sel + 3 * charge + 4 * burst + 2 * h.lively + 3 * h.happy + 1.5 * h.hold) * dt;
      for (let k = 0; k < h.rot.length; k++) {
        const r = h.rot[k];
        r.o.rotation[r.ax] += r.s * spin;
      }

      // ---- facing: camera by default, turn toward the wrist when tracked ----
      let tx = camPos.x, ty = camPos.y, tz = camPos.z;
      if (wristValid && !noWrist) { tx = wristPos.x; ty = wristPos.y; tz = wristPos.z; }
      const camYaw = Math.atan2(camPos.x - g.position.x, camPos.z - g.position.z);
      let tgtYaw = camYaw;
      if (wristValid && !noWrist) {
        const wy = Math.atan2(wristPos.x - g.position.x, wristPos.z - g.position.z);
        tgtYaw = camYaw + wrapAngle(wy - camYaw) * 0.75 * h.look;
      }
      if (camOk) {
        if (!h.yawInit) { h.yaw = camYaw; h.yawInit = true; }
        h.yaw += wrapAngle(tgtYaw - h.yaw) * (1 - Math.exp(-(4 + 6 * prox) * dt));
        g.rotation.y = h.yaw + h.spinOff;
      }

      // ---- personality motion + lean toward the hand ----
      let gl = 0;
      if (P.glitch > 0) {
        h.glitchT -= dt;
        if (h.glitchT < 0) { h.glitchT = (0.8 + Math.random() * 2.5) / (0.6 + P.glitch); h.glitchX = (Math.random() - 0.5) * 0.05 * P.glitch; h.glitchY = 0.12; }
        if (h.glitchY > 0) { h.glitchY -= dt; gl = h.glitchX; } else h.glitchX = 0;
      }
      g.position.y = h.pos.y + Math.sin(time * 1.1 * P.bf + i * 1.3) * P.bob * (0.4 + act + 0.5 * prox + h.lively) * (1 - h.gat) * (1 - h.rideK) +
        0.003 * Math.sin(time * 1.5 + i * 1.3) * h.gat;
      // direction to target in group-local space
      const dx = tx - g.position.x, dy = ty - h.head.y, dz = tz - g.position.z;
      const cy = Math.cos(h.yaw + h.spinOff), sny = Math.sin(h.yaw + h.spinOff);
      let lx = dx * cy - dz * sny, lz = dx * sny + dz * cy, ly = dy;
      const ll = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1;
      lx /= ll; ly /= ll; lz /= ll;
      const hl = Math.sqrt(lx * lx + lz * lz) || 1;
      const lean = 0.32 * prox * (1 - 0.5 * charge);
      h.body.rotation.x = lean * (lz / hl) + 0.04 * Math.sin(time * P.swf * 0.8 + i) + 0.1 * charge + h.tumX;
      h.body.rotation.z = -lean * (lx / hl) + P.sway * Math.sin(time * P.swf + i * 1.9) + gl + h.tumZ +
                           0.16 * h.happy * Math.sin(time * 22);
      // attraction vector for pedestal particles toward the gauntlet (body-local, horizontal)
      h.ax = (lx / hl) * 0.3; h.az = (lz / hl) * 0.3;

      // ---- eye: body turns toward the target, iris/pupil slide, blink, dilate/narrow ----
      if (h.eye) {
        const R = EYE_R;
        const cl = (v) => (v > 1 ? 1 : (v < -1 ? -1 : v));
        h.eRY += (cl(Math.atan2(lx, lz) / 0.9) * 0.45 - h.eRY) * kFast;
        h.eRX += (cl(-Math.asin(cl(ly)) / 0.9) * 0.35 - h.eRX) * kFast;
        h.eye.rotation.y = h.eRY;
        h.eye.rotation.x = h.eRX;
        h.eOX += (cl(lx * 1.6) * R * 0.38 - h.eOX) * kFast;
        h.eOY += (cl(ly * 1.6) * R * 0.3 - h.eOY) * kFast;
        const ox = h.eOX, oy = h.eOY;
        const q = 1 - (ox * ox) / (1.44 * R * R) - (oy * oy) / (R * R);
        const zi = 0.8 * R * Math.sqrt(q > 0 ? q : 0) * 0.97;
        h.irisG.position.set(ox, oy, zi);
        h.catch1.position.set(0.24 * R + ox * 0.4, 0.28 * R + oy * 0.4, zi + 0.15 * R);
        h.catch2.position.set(-0.16 * R + ox * 0.4, -0.2 * R + oy * 0.4, zi + 0.14 * R);
        // pupil dilation: excited/pointed widens, charging narrows
        const dil = Math.max(0.5, 1 + 0.45 * sel + 0.3 * prox - 0.4 * charge + 0.12 * Math.sin(time * 14) * sel);
        h.pupilM.scale.set(R * 0.24 * EYE_PUPIL_X[h.eyeKind] * dil, R * 0.24 * dil, R * 0.12);
        // blink
        if (h.blinkP < 0) {
          if (time >= h.blinkAt) h.blinkP = 0;
        } else {
          h.blinkP += dt / 0.18;
          if (h.blinkP >= 1) { h.blinkP = -1; h.blinkAt = time + 2.5 + Math.random() * 3.5; }
        }
        const bl = h.blinkP >= 0 ? 1 - Math.sin(Math.PI * h.blinkP) : 1;
        const lidT = (1 + 0.12 * Math.max(sel, prox * 0.6)) * (1 - 0.5 * charge);
        h.openV += (lidT - h.openV) * kFast;
        const sy2 = h.openV * bl;
        h.eyeBall.scale.set(1 + 0.04 * sel, sy2 < 0.06 ? 0.06 : sy2, 1);
        if (h.dying > 0) { // eye pops, then flickers out
          const q = 1 - h.dying / DIE_T;
          h.eyeBall.scale.multiplyScalar(q < 0.2 ? 1 + 7 * q : (q > 0.75 ? 0.001 : (Math.random() < 0.45 ? 0.05 : 1.3 * (1 - q))));
        }
        h.eyeHap += ((h.happyEyeT > 0 ? 1 : 0) - h.eyeHap) * kFast;
        const hap = h.eyeHap > 0.5;
        if (h.eyeBall.visible === hap) h.eyeBall.visible = !hap;
        if (h.eyeArc.visible !== hap) h.eyeArc.visible = hap;
      }

      // ---- pedestal particles (rise; pulled toward the gauntlet on fist; burst on snap) ----
      const st = h.pSt, pp = h.pPos;
      const rise = 0.7 + act * 1.6 + burst * 5 + charge * 1.5 + prox;
      for (let k = 0; k < PCOUNT; k++) {
        const o = k * 4;
        let y = st[o + 2] + st[o + 3] * dt * rise;
        if (y > 0.42) {
          y = -0.2; st[o + 1] = 0.03 + Math.random() * 0.11;
          st[o] = Math.random() * TAU; st[o + 3] = 0.05 + Math.random() * 0.1;
        }
        st[o + 2] = y;
        const a = st[o] + dt * (0.6 + act * 1.5 + charge * 2) * ((k & 1) ? -1 : 1);
        st[o] = a;
        const tt = (y + 0.2) / 0.62;
        const r = st[o + 1] * (1 + burst * 1.4) * (1 - 0.7 * charge * tt);
        const pull = charge * tt * tt;
        pp[k * 3] = Math.cos(a) * r + h.ax * pull;
        pp[k * 3 + 1] = y;
        pp[k * 3 + 2] = Math.sin(a) * r + h.az * pull;
      }
      h.pPoints.geometry.attributes.position.needsUpdate = true;

      // ---- snap shockwave ----
      if (burst > 0.01) {
        h.shock.visible = true;
        const q = 1 - burst;
        h.shock.scale.setScalar(0.15 + q * 2.4);
        h.shock.material.opacity = burst * burst * 0.9;
      } else if (h.shock.visible) h.shock.visible = false;

      // ---- beam to the pulled-out core ----
      h.beamAmt += (((out && !h.dead) ? 1 : 0) - h.beamAmt) * (1 - Math.exp(-5 * dt));
      const ba = h.beamAmt;
      if (ba > 0.01) {
        h.beamPts.visible = h.beamLine.visible = true;
        c.group.getWorldPosition(coreW);
        const hx = h.head.x, hy = h.head.y - 0.03 * sc, hz = h.head.z;
        const bx = coreW.x - hx, by2 = coreW.y - hy, bz = coreW.z - hz;
        const len = Math.sqrt(bx * bx + by2 * by2 + bz * bz);
        const amp = Math.min(0.02, 0.006 + len * 0.012);
        const arc = Math.min(0.12, len * 0.08);
        const bp = h.beamP;
        for (let k = 0; k < NB; k++) {
          let s = (k / NB + time * (0.5 + 0.3 * flash)) % 1;
          const env = Math.sin(Math.PI * s);
          const w = Math.sin(s * 14 - time * 9 + k * 1.7) * amp * env;
          bp[k * 3] = hx + bx * s + w;
          bp[k * 3 + 1] = hy + by2 * s + arc * env + Math.cos(s * 11 - time * 7 + k) * amp * 0.6 * env;
          bp[k * 3 + 2] = hz + bz * s + Math.cos(s * 14 - time * 9 + k * 1.7) * amp * env;
        }
        const lp = h.beamL;
        for (let k = 0; k < NL; k++) {
          const s = k / (NL - 1);
          const env = Math.sin(Math.PI * s);
          const w = Math.sin(s * 9 - time * 6) * amp * 0.5 * env;
          lp[k * 3] = hx + bx * s + w;
          lp[k * 3 + 1] = hy + by2 * s + arc * env;
          lp[k * 3 + 2] = hz + bz * s - w;
        }
        h.beamPts.geometry.attributes.position.needsUpdate = true;
        h.beamLine.geometry.attributes.position.needsUpdate = true;
        h.beamPts.material.opacity = Math.min(1, ba * (0.75 + 0.25 * Math.sin(time * 20 + i)));
        h.beamLine.material.opacity = ba * (0.35 + 0.15 * Math.sin(time * 13 + i));
      } else if (h.beamPts.visible) {
        h.beamPts.visible = h.beamLine.visible = false;
      }

      // ---- label ----
      const lab = h.label;
      lab.position.y = -0.1 - 0.2 * sc;
      const pulse = sel * (0.5 + 0.5 * Math.sin(time * 11));
      lab.scale.setScalar((0.75 + 0.35 * act + 0.1 * surge + 0.12 * sel + 0.15 * pulse) * (wakeMul > 0 ? 1 : 0.001));
      lab.material.opacity = Math.min(1, (0.3 + 0.7 * act + 0.5 * flash + 0.6 * surge + 0.5 * sel + 0.4 * pulse + 0.3 * prox) * wakeMul);
      tmpColor.copy(h.color).lerp(WHITE, Math.min(1, act * 0.5 + flash * 0.4 + surge * 0.5 + sel * 0.6 + h.flare * 0.5));
      lab.material.color.copy(tmpColor);

      if (stepBubble(h, i, dt, time, sc)) anyBubble = true;
    }

    // idle chatter: one bubble at a time
    if (!wakeActive && !gathered) {
      idleT -= dt;
      if (idleT <= 0) {
        idleT = 7 + Math.random() * 5;
        if (!anyBubble && holos.length) say(Math.floor(Math.random() * holos.length));
      }
    }
  }

  function update(dt, time, camera) {
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.1) dt = 0.1;
    if (!placed && camera) tryPlace(camera, dt);
    if (surge > 0) surge = Math.max(0, surge - dt * 0.7);
    clock += dt;
    updateInteraction(dt);
    updateGauntletPinch(dt);
    updatePetting(HS_O);
    updatePetting(HS_G);
    readSquash(HS_O, dt); readSquash(HS_G, dt);
    updateSquash(HS_O); updateSquash(HS_G);
    updateCores(dt, time);
    updateHolos(dt, time, camera);
  }

  // all cores + holograms surge together. Pass silent=true to skip the 'surge' audio.
  function triggerAll(silent) {
    surge = 1;
    for (let i = 0; i < cores.length; i++) cores[i].flash = 1.2;
    if (!silent) play('surge', { all: true });
  }

  // formation is computed once, at fist-close
  function startGather() {
    if (HS_O.heldPet) releasePet(HS_O, true);
    if (HS_G.heldPet) releasePet(HS_G, true);
    if (!isFinite(camPos.x + camPos.y + camPos.z + camQuat.x + camQuat.y + camQuat.z + camQuat.w)) return;
    fwd.set(0, 0, -1).applyQuaternion(camQuat);
    fwd.y = 0;
    if (fwd.lengthSq() < 0.04) fwd.set(0, 0, -1); else fwd.normalize();
    const rx = -fwd.z, rz = fwd.x;
    const n = holos.length, step = GATHER_GAP / GATHER_DIST;
    for (let i = 0; i < n; i++) {
      const h = holos[i];
      if (h.dead) continue;
      const a = (i - (n - 1) / 2) * step;
      const s = Math.sin(a) * GATHER_DIST, c = Math.cos(a) * GATHER_DIST;
      h.gFrom.copy(h.pos);
      h.gTo.set(camPos.x + fwd.x * c + rx * s, camPos.y - GATHER_DROP, camPos.z + fwd.z * c + rz * s);
      h.gT = 0;
      h.following = false;
      h.vel.set(0, 0, 0);
    }
    gathered = true;
  }

  function endGather() {
    gathered = false;
    for (let i = 0; i < holos.length; i++) {
      const h = holos[i];
      h.vel.set(0, 0, 0);
      h.free = 0;
      h.following = false;
      h.target.copy(h.pos);
      h.restT = 0.3 + Math.random() * 1.2;
    }
  }

  // gauntlet-driven events: 'equip' | 'fist' ({closed}) | 'snap'
  function react(name, opts) {
    if (name === 'equip') {
      for (let i = 0; i < holos.length; i++) {
        if (holos[i].dead) continue;
        holos[i].wakeT = -i * 0.25 - 0.001; // <0 => hidden until its turn
        holos[i].waking = true;
        holos[i].woke = false;
        holos[i].flare = 0;
        holos[i].greetT = 1.2 + i * 0.9;
      }
    } else if (name === 'fist') {
      fistTarget = (opts && opts.closed) ? 1 : 0;
      if (fistTarget && !gathered && placed) startGather();
      else if (!fistTarget && gathered) endGather();
      if (!fistTarget) { // release: small pop
        for (let i = 0; i < holos.length; i++) { holos[i].burst = Math.max(holos[i].burst, 0.35); cores[i].flash = Math.max(cores[i].flash, 0.5); }
      }
    } else if (name === 'snap') {
      surge = 1;
      for (let i = 0; i < holos.length; i++) { holos[i].burst = 1; cores[i].flash = 1.2; }
    }
  }

  return { update, triggerAll, react, setVoice, cores, holograms: holos, pets: holos };
}
