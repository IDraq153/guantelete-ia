// cores.js — 4 AI cores seated on the gauntlet bracer + 4 holographic avatars.
// Pinch-grab with the free hand, snap-back to socket, floating cores, holograms that
// activate while their core is out of the socket.
import * as THREE from 'three';

// ---- tunables -------------------------------------------------------------
const CORE_R = 0.011;            // gem radius (m)
const GRAB_RADIUS = 0.04;        // pinch point to core distance to grab
const PINCH_ON = 0.02;           // thumb-tip <-> index-tip distance to start pinch
const PINCH_OFF = 0.032;         // hysteresis release distance
const SNAP_RADIUS = 0.05;        // release within this of socket -> snaps back
const TOUCH_RADIUS = 0.022;      // index tip touching a seated core
const TOUCH_COOLDOWN = 0.8;
const LOST_GRACE = 0.25;         // s of lost tracking before a held core is dropped
const SEAT_OFFSET = new THREE.Vector3(0, 0.008, 0); // core centre in socket local space
const HOLO_DIST = 1.2;           // m ahead of the user
const HOLO_SPACING = 0.45;       // m between holograms along the arc
const HOLO_SCALE_DORMANT = 0.55;
const HOLO_SCALE_ACTIVE = 1.1;
const PLACE_TIMEOUT = 4;         // s: place anyway if camera pose never looks valid

export function createCores(scene, gauntlet, otherHand, AIS, audio) {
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
  const gOcta = new THREE.OctahedronGeometry(1, 0);
  const gDodeca = new THREE.DodecahedronGeometry(1, 0);
  const gKnot = new THREE.TorusKnotGeometry(0.05, 0.016, 64, 8, 2, 3);
  const gBeam = new THREE.CylinderGeometry(0.012, 0.012, 0.3, 6, 1, true);
  const gCube = new THREE.BoxGeometry(0.03, 0.03, 0.03);
  const gLabel = new THREE.PlaneGeometry(0.42, 0.105);

  function addBase(h, color) {
    const ring = new THREE.Mesh(gBase, holoMat(h, color, 0.6, false));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.2;
    h.body.add(ring);
    addRot(h, ring, 'z', 0.6);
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

  for (let i = 0; i < AIS.length; i++) {
    const ai = AIS[i];
    const color = new THREE.Color(ai.color);
    const group = new THREE.Group();   // placed + yaw-faced + bobbed
    const body = new THREE.Group();    // scaled
    group.add(body);
    group.visible = false;
    const h = {
      index: i, ai, color, group, body,
      mats: [], rot: [],
      act: 0, out: false, baseY: 0,
      scale: HOLO_SCALE_DORMANT,
      label: null,
    };
    (builders[i % 4] || builders[0])(h, color);
    body.scale.setScalar(HOLO_SCALE_DORMANT);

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
      g.rotation.y = Math.atan2(camPos.x - g.position.x, camPos.z - g.position.z);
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
  let held = null;
  let lostTimer = 0;
  let surge = 0;
  let tipValid = false;
  const tipPos = new THREE.Vector3();

  function jointOk(j) { return !!j && j.visible !== false; }

  // fills tTh, tIx, mid, tipPos; returns pinch distance or -1 if untracked
  function readOtherHand() {
    tipValid = false;
    if (!otherHand || otherHand.visible === false) return -1;
    const J = otherHand.joints;
    if (!J) return -1;
    const th = J['thumb-tip'], ix = J['index-finger-tip'];
    if (!jointOk(th) || !jointOk(ix)) return -1;
    th.getWorldPosition(tTh);
    ix.getWorldPosition(tIx);
    if (!isFinite(tTh.x + tTh.y + tTh.z + tIx.x + tIx.y + tIx.z)) return -1;
    if (tTh.lengthSq() < 1e-10 && tIx.lengthSq() < 1e-10) return -1; // untracked at origin
    mid.addVectors(tTh, tIx).multiplyScalar(0.5);
    tipPos.copy(tIx);
    tipValid = true;
    return tTh.distanceTo(tIx);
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

  function releaseHeld() {
    const c = held;
    held = null;
    if (!c) return;
    let near = false;
    if (c.socket) {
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
    const d = readOtherHand();
    if (d >= 0) {
      lostTimer = 0;
      if (!pinching && d < PINCH_ON) { pinching = true; tryGrab(); }
      else if (pinching && d > PINCH_OFF) { pinching = false; releaseHeld(); }
    } else if (held) {
      lostTimer += dt;
      if (lostTimer > LOST_GRACE) { pinching = false; releaseHeld(); }
    } else {
      pinching = false;
    }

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

  function updateHolos(dt, time, camera) {
    if (!placed) return;
    if (camera) camera.getWorldPosition(camPos);
    const camOk = isFinite(camPos.x + camPos.y + camPos.z);
    scanTex.offset.y = -(time * 0.15) % 1;
    const kAct = 1 - Math.exp(-4 * dt);
    for (let i = 0; i < holos.length; i++) {
      const h = holos[i];
      const c = cores[i];
      const out = isOut(c);
      if (out !== h.out) {
        h.out = out;
        play('hum', { index: i, id: h.ai.id, color: h.ai.color, active: out });
      }
      h.act += ((out ? 1 : 0) - h.act) * kAct;
      const act = h.act;
      const flash = c.flash;

      const inten = 0.3 + 0.7 * act + 0.6 * flash + 0.8 * surge;
      for (let k = 0; k < h.mats.length; k++) {
        const e = h.mats[k];
        e.m.opacity = Math.min(1, e.base * inten);
      }
      const sc = (HOLO_SCALE_DORMANT + (HOLO_SCALE_ACTIVE - HOLO_SCALE_DORMANT) * act) *
                 (1 + 0.2 * flash + 0.25 * surge);
      h.body.scale.setScalar(sc);

      const spin = (0.25 + 2.2 * act + 3 * surge) * dt;
      for (let k = 0; k < h.rot.length; k++) {
        const r = h.rot[k];
        r.o.rotation[r.ax] += r.s * spin;
      }

      const g = h.group;
      g.position.y = h.baseY + Math.sin(time * 1.1 + i * 1.3) * 0.012 * (0.4 + act);
      if (camOk) g.rotation.y = Math.atan2(camPos.x - g.position.x, camPos.z - g.position.z);

      const lab = h.label;
      lab.position.y = -0.1 - 0.2 * sc;
      lab.scale.setScalar(0.75 + 0.35 * act + 0.1 * surge);
      lab.material.opacity = Math.min(1, 0.3 + 0.7 * act + 0.5 * flash + 0.6 * surge);
      tmpColor.copy(h.color).lerp(WHITE, Math.min(1, act * 0.5 + flash * 0.4 + surge * 0.5));
      lab.material.color.copy(tmpColor);
    }
  }

  function update(dt, time, camera) {
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.1) dt = 0.1;
    if (!placed && camera) tryPlace(camera, dt);
    if (surge > 0) surge = Math.max(0, surge - dt * 0.7);
    updateInteraction(dt);
    updateCores(dt, time);
    updateHolos(dt, time, camera);
  }

  // all cores + holograms surge together. Pass silent=true to skip the 'surge' audio.
  function triggerAll(silent) {
    surge = 1;
    for (let i = 0; i < cores.length; i++) cores[i].flash = 1.2;
    if (!silent) play('surge', { all: true });
  }

  return { update, triggerAll, cores, holograms: holos };
}
