import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AIS } from './core-data.js';
import { createAudio } from './audio.js';
import { createFakeHand } from './fakehand.js';
import { createGauntlet } from './gauntlet.js';
import { createCores } from './cores.js';
import { createSnap, createSnapEffect } from './snap.js';
import { createUniverse, detectCeilingFromFrame } from './universe.js';
import { createLightning, createGauntletStorm, createFistDetector, createEquipDetector } from './lightning.js';

const status = document.getElementById('status');
const btn = document.getElementById('enter');

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.getElementById('stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const previewBg = new THREE.Color(0x0b0d12);
scene.background = previewBg;
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.add(new THREE.HemisphereLight(0xfff2d6, 0x30260f, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(1, 2, 1); scene.add(sun);

const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.01, 150);
camera.position.set(0.25, 1.45, 0.25);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.25, -0.5);
controls.update();
window.__dbg = { camera, controls };

const grid = new THREE.GridHelper(6, 30, 0x3a3320, 0x1c1a14);
scene.add(grid);

// Fuente de mano intercambiable: mano falsa (PC) o mano real (XR)
const fake = createFakeHand(scene);
let leftSrc = fake, rightSrc = { joints: {} };
const gauntletHand = { get joints() { return leftSrc.joints || {}; } };
const otherHand = { get joints() { return rightSrc.joints || {}; } };

const audio = createAudio();
const gauntlet = createGauntlet(scene, gauntletHand, AIS);
const cores = createCores(scene, gauntlet, otherHand, AIS, audio, gauntletHand);
const universe = createUniverse(scene, renderer, {});
const lightning = createLightning(scene);
const storm = createGauntletStorm(lightning, gauntlet, gauntletHand);
const fistDet = createFistDetector(gauntletHand, c => {
  storm.fist(c); cores.react('fist', { closed: c });
  audio.play(c ? 'thunder' : 'crackle');
});
const equipDet = createEquipDetector(gauntlet, () => {
  storm.equip(); cores.react('equip'); audio.play('thunder', { big: true });
  if (!universe.isOpen) setTimeout(() => { universe.open(); audio.play('thunder', { big: true }); }, 1200);
});
const effect = createSnapEffect(scene);
const wristPos = new THREE.Vector3();
function doSnap() {
  const w = gauntletHand.joints.wrist;
  if (w) w.getWorldPosition(wristPos); else wristPos.set(0, 1.2, -0.4);
  effect.trigger(wristPos);
  cores.triggerAll(true);
  cores.react('snap');
  audio.play('surge');
}
const snap = createSnap(gauntletHand, doSnap);

// Manos XR
for (let i = 0; i < 2; i++) {
  const h = renderer.xr.getHand(i);
  scene.add(h);
  h.addEventListener('connected', e => {
    const side = e.data && e.data.handedness;
    if (side === 'left') leftSrc = h; else if (side === 'right') rightSrc = h;
  });
  h.addEventListener('disconnected', () => {
    if (leftSrc === h) leftSrc = { joints: {} };
    if (rightSrc === h) rightSrc = { joints: {} };
  });
}

let fistDown = false;
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (k === 's') { audio.unlock(); fake.snap(clock.elapsedTime); doSnap(); }
  if (k === 'f') { audio.unlock(); fistDown = !fistDown; fake.setFist(fistDown); }
  if (k === 'u' && !universe.isOpen) { audio.unlock(); universe.open(); }
  if (k === 'e') { audio.unlock(); fake.setTracked(false); setTimeout(() => fake.setTracked(true), 900); }
});
renderer.domElement.addEventListener('pointerdown', () => audio.unlock());

// Botón de entrada AR
async function setupButton() {
  if (!navigator.xr) { status.textContent = 'Este navegador no tiene WebXR. Ábrelo en el navegador del Quest. Vista previa: S = chasquido, F = puño, E = ponerse el guantelete, U = romper la realidad.'; return; }
  const ok = await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
  if (!ok) { status.textContent = 'Realidad mixta no disponible aquí. Ábrelo en el navegador del Quest. Vista previa: S = chasquido, F = puño, E = ponerse el guantelete, U = romper la realidad.'; return; }
  btn.hidden = false;
  status.textContent = 'Listo. Pulsa el botón y pon tus manos frente a ti (sin mandos).';
  btn.onclick = async () => {
    audio.unlock();
    try {
      const session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['hand-tracking'], optionalFeatures: ['local-floor', 'plane-detection']
      });
      await renderer.xr.setSession(session);
      session.addEventListener('end', onEnd);
      scene.background = null; grid.visible = false; fake.root.visible = false;
      leftSrc = { joints: {} };
      btn.hidden = true;
    } catch (err) {
      status.textContent = 'No se pudo iniciar: ' + err.message + '. Activa el seguimiento de manos en Ajustes del Quest.';
    }
  };
}
function onEnd() {
  scene.background = previewBg; grid.visible = true; fake.root.visible = true;
  leftSrc = fake; rightSrc = { joints: {} }; btn.hidden = false;
}
setupButton();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const clock = new THREE.Clock();
let ceilT = 0, ceilFound = false;
renderer.setAnimationLoop((ts, frame) => {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  const inXR = renderer.xr.isPresenting;
  if (!inXR) fake.update(dt, t);
  gauntlet.update(dt, t);
  snap.update(dt, t);
  fistDet.update(dt, t);
  equipDet.update(dt, t);
  storm.update(dt, t);
  lightning.update(dt, t);
  const cam = inXR ? renderer.xr.getCamera() : camera;
  cores.update(dt, t, cam);
  effect.update(dt, t);
  universe.update(dt, t, cam);
  if (inXR && frame && !ceilFound && (ceilT += dt) > 1.5) {
    ceilT = 0;
    const y = detectCeilingFromFrame(frame, renderer.xr.getReferenceSpace());
    if (y) { universe.setCeilingHeight(y); ceilFound = true; }
  }
  renderer.render(scene, camera);
});
