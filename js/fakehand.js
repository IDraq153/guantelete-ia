// Mano izquierda falsa para la vista previa en PC (sin XR)
import * as THREE from 'three';

const FINGERS = [
  // nombre, x base, longitudes [metacarpal, proximal, intermedia, distal]
  ['index-finger',  0.024, [0.068, 0.040, 0.024, 0.020]],
  ['middle-finger', 0.006, [0.066, 0.045, 0.027, 0.021]],
  ['ring-finger',  -0.012, [0.062, 0.042, 0.026, 0.020]],
  ['pinky-finger', -0.028, [0.058, 0.032, 0.019, 0.018]],
];
const SEG = ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'];
const THUMB = ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'];

export function createFakeHand(scene) {
  const root = new THREE.Group();
  root.position.set(0, 1.25, -0.45);
  root.rotation.set(-0.35, 0.25, 0.15);
  scene.add(root);
  const joints = {};
  const mk = n => { const o = new THREE.Object3D(); o.jointRadius = 0.009; o.visible = true; root.add(o); joints[n] = o; return o; };
  mk('wrist');
  FINGERS.forEach(([f]) => SEG.forEach(s => mk(`${f}-${s}`)));
  THUMB.forEach(s => mk(`thumb-${s}`));

  const up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4();
  const p = new THREE.Vector3(), d = new THREE.Vector3(), tmp = new THREE.Vector3();
  const rotX = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return v.set(v.x, v.y * c - v.z * s, v.y * s + v.z * c); };

  function orient(chain) {
    for (let i = 0; i < chain.length; i++) {
      const a = chain[i], b = chain[i + 1] || null;
      if (b) d.subVectors(b.position, a.position); else d.subVectors(a.position, chain[i - 1].position);
      tmp.copy(a.position).add(d);
      m.lookAt(a.position, tmp, up);
      a.quaternion.setFromRotationMatrix(m);
    }
  }

  let snapT = -1, fistOn = false;
  function pose(time) {
    joints.wrist.position.set(0, 0, 0);
    joints.wrist.quaternion.identity();
    const snapping = snapT >= 0 && time - snapT < 0.5;
    FINGERS.forEach(([f, x, L], fi) => {
      let curl = 0.12 + 0.06 * Math.sin(time * 1.3 + fi * 0.7);
      if (snapping && f === 'middle-finger') curl = 0.9;
      if (fistOn) curl = 1.35;
      p.set(x, 0, -0.015);
      d.set((x) * 0.25, 0, -1).normalize();
      let ang = 0;
      const chain = [];
      for (let s = 0; s < 5; s++) {
        const j = joints[`${f}-${SEG[s]}`]; j.position.copy(p); chain.push(j);
        if (s < 4) { if (s > 0) ang += curl; tmp.copy(d); rotX(tmp, -ang); p.addScaledVector(tmp, L[s]); }
      }
      orient(chain);
    });
    p.set(0.022, -0.012, -0.01);
    d.set(0.75, -0.25, -0.6).normalize();
    const TL = [0.04, 0.032, 0.026];
    const chain = [];
    for (let s = 0; s < 4; s++) {
      const j = joints[`thumb-${THUMB[s]}`]; j.position.copy(p); chain.push(j);
      if (s < 3) { tmp.copy(d); rotX(tmp, -0.15 * s); p.addScaledVector(tmp, TL[s]); d.lerp(tmp.set(0.2, -0.1, -1).normalize(), 0.35).normalize(); }
    }
    orient(chain);
  }
  return { root, joints, update(dt, time) { pose(time); }, snap(time) { snapT = time; }, setFist(v) { fistOn = v; }, setTracked(v) { for (const k in joints) joints[k].visible = v; } };
}
