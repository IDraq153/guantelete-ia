// universe.js - Reality itself shatters: a Voronoi-fragmented shell around the user (dome r~2.6 m + flat ceiling cap).
// Passthrough stays visible as the intact shards; stencil=1 is written ONLY for missing cells / crack strips,
// and the universe (dome, stars, planets, galaxy) renders only where stencil == 1.
// three@0.160, procedural, no assets. Needs camera.far >= ~100 (space dome radius 40 m).
import * as THREE from 'three';

/* ------------------------------------------------------------------ utils */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function hashPair(a, b) {
  let x = Math.imul(a + 1, 73856093) ^ Math.imul(b + 1, 19349663);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

const NOISE_GLSL = /* glsl */`
float hash31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1.0,0.0,0.0)), f.x), mix(hash31(i + vec3(0.0,1.0,0.0)), hash31(i + vec3(1.0,1.0,0.0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0.0,0.0,1.0)), hash31(i + vec3(1.0,0.0,1.0)), f.x), mix(hash31(i + vec3(0.0,1.0,1.0)), hash31(i + vec3(1.0,1.0,1.0)), f.x), f.y),
    f.z);
}
float fbm4(vec3 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return s;
}
`;

function stencilTest(mat) {
  mat.stencilWrite = true;            // enables stencil test in three
  mat.stencilWriteMask = 0x00;
  mat.stencilRef = 1;
  mat.stencilFunc = THREE.EqualStencilFunc;
  mat.stencilFail = THREE.KeepStencilOp;
  mat.stencilZFail = THREE.KeepStencilOp;
  mat.stencilZPass = THREE.KeepStencilOp;
  return mat;
}

/* ------------------------------------------------------- horizontal plane */
export function detectCeilingFromFrame(frame, refSpace) {
  try {
    if (!frame || !frame.detectedPlanes) return null;
    let best = null;
    frame.detectedPlanes.forEach((plane) => {
      try {
        if (plane.orientation !== 'horizontal') return;
        const pose = frame.getPose(plane.planeSpace, refSpace);
        if (!pose) return;
        const y = pose.transform.position.y;
        if (y > 1.8 && (best === null || y > best)) best = y;
      } catch (e) { /* ignore single plane */ }
    });
    return best;
  } catch (e) {
    return null;
  }
}

/* -------------------------------------------------- spherical Voronoi cells */
// polygon vertices: {x,y,z,e}; e = label of the edge going to the next vertex (neighbour id, -1 frame, -2 horizon)
function clipPoly(poly, nx, ny, nz, label) {
  const out = [], m = poly.length;
  for (let i = 0; i < m; i++) {
    const c = poly[i], n = poly[(i + 1) % m];
    const fc = c.x * nx + c.y * ny + c.z * nz, fn = n.x * nx + n.y * ny + n.z * nz;
    const cin = fc >= 0, nin = fn >= 0;
    if (cin) {
      out.push(c);
      if (!nin) { const t = fc / (fc - fn); out.push({ x: c.x + (n.x - c.x) * t, y: c.y + (n.y - c.y) * t, z: c.z + (n.z - c.z) * t, e: label }); }
    } else if (nin) {
      const t = fc / (fc - fn);
      out.push({ x: c.x + (n.x - c.x) * t, y: c.y + (n.y - c.y) * t, z: c.z + (n.z - c.z) * t, e: c.e });
    }
  }
  return out;
}

function buildCells(rand, count) {
  // jittered Fibonacci seeds on a hemisphere with a margin below the horizon
  const seeds = [];
  const y0 = -0.12, span = 1 - y0, golden = Math.PI * (3 - Math.sqrt(5)), jit = 0.075;
  for (let k = 0; k < count; k++) {
    const y = y0 + ((k + 0.5) / count) * span, r = Math.sqrt(Math.max(0, 1 - y * y)), phi = k * golden;
    let x = Math.cos(phi) * r + (rand() - 0.5) * 2 * jit, yy = y + (rand() - 0.5) * 2 * jit, z = Math.sin(phi) * r + (rand() - 0.5) * 2 * jit;
    const l = Math.hypot(x, yy, z); seeds.push([x / l, yy / l, z / l]);
  }
  const cells = [];
  for (let i = 0; i < count; i++) {
    const s = seeds[i];
    // tangent frame
    let ux, uy, uz;
    if (Math.abs(s[1]) < 0.99) { ux = s[2]; uy = 0; uz = -s[0]; } else { ux = 0; uy = -s[2]; uz = s[1]; }
    let ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
    const vx = s[1] * uz - s[2] * uy, vy = s[2] * ux - s[0] * uz, vz = s[0] * uy - s[1] * ux;
    const H = 1.3, corners = [[-H, -H], [H, -H], [H, H], [-H, H]];
    let poly = corners.map((c) => ({ x: s[0] + c[0] * ux + c[1] * vx, y: s[1] + c[0] * uy + c[1] * vy, z: s[2] + c[0] * uz + c[1] * vz, e: -1 }));
    poly = clipPoly(poly, 0, 1, 0, -2);
    const order = [];
    for (let j = 0; j < count; j++) if (j !== i) order.push([j, s[0] * seeds[j][0] + s[1] * seeds[j][1] + s[2] * seeds[j][2]]);
    order.sort((a, b) => b[1] - a[1]);
    for (let q = 0; q < 18 && poly.length >= 3; q++) {
      const j = order[q][0], sj = seeds[j];
      const nx = s[0] - sj[0], ny = s[1] - sj[1], nz = s[2] - sj[2], nl = Math.hypot(nx, ny, nz) || 1;
      poly = clipPoly(poly, nx / nl, ny / nl, nz / nl, j);
    }
    const cell = { valid: false, dirs: [], labels: [], cy: 0, cx: 0, cz: 0, seed: s, missing: false, frag: false };
    if (poly.length >= 3) {
      let cx = 0, cy = 0, cz = 0;
      for (const p of poly) {
        const l = Math.hypot(p.x, p.y, p.z);
        cell.dirs.push([p.x / l, p.y / l, p.z / l]); cell.labels.push(p.e);
        cx += p.x / l; cy += p.y / l; cz += p.z / l;
      }
      const l = Math.hypot(cx, cy, cz) || 1;
      cell.cy = cy / l; cell.cx = cx / l; cell.cz = cz / l;
      if (cell.cy > -0.02) cell.valid = true;
    }
    cells.push(cell);
  }
  return cells;
}

/* ================================================================== main */
export function createUniverse(scene, renderer, opts = {}) {
  const o = Object.assign({ autoOpen: false, ceilingHeight: 2.45, seed: 1337, radius: 2.6, baseHeight: 0.7, cells: 190, fragmentation: 1, maxFragments: 28 }, opts);
  const rand = mulberry32(o.seed);
  const uTime = { value: 0 };   // free-running clock
  const uOT = { value: 0 };     // seconds since open()

  let ceilH = o.ceilingHeight;
  const R = o.radius, Yb = o.baseHeight;
  let level = clamp(o.fragmentation, 0, 1);
  let centerAuto = true, opened = false, ot = 0, t = 0, wantAutoOpen = !!o.autoOpen;

  const group = new THREE.Group();
  group.name = 'universe';
  group.visible = false;
  scene.add(group);

  // root: origin on the floor below the shell center (horizontal center), y = metres above local floor
  const root = new THREE.Group();
  group.add(root);

  /* ---- cells & per-cell random data (stable across rebuilds) */
  const cells = buildCells(rand, o.cells);
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    c.rank = rand();
    c.dist = Math.acos(clamp(c.cy, -1, 1)) / (Math.PI / 2);          // 0 zenith .. 1 horizon
    c.r1 = rand(); c.r2 = rand(); c.r3 = rand();
    c.tCrack = 0; c.tDrop = 0; c.win = false; c.prot = false;
    let ax = rand() - 0.5, ay = rand() - 0.5, az = rand() - 0.5; const al = Math.hypot(ax, ay, az) || 1;
    c.axis = [ax / al, ay / al, az / al];
    c.rate = (0.3 + rand() * 0.8) * (rand() < 0.5 ? -1 : 1);
    c.fOut = rand() < 0.6; c.fAmp = rand(); c.fTan = rand() - 0.5; c.fPh = rand() * 6.28; c.fPick = rand();
  }

  /* ---- big planet geometry (seen from the eye at open time) */
  const EYE = 1.6, BIG_D = 35, BIG_R = 12, BIG_EL = 8;           // eye height, distance, radius, elevation (deg)
  const BIG_ANG = Math.asin(BIG_R / BIG_D) * 180 / Math.PI;       // ~20 deg half-width
  // gap lobes (u = azimuth offset, v = elevation offset from planet centre, deg; radius deg) - one big irregular window
  const LOBES = [[-5, 3, 13.5], [10, -6, 7.5], [-17, 9, 6.5], [3, 14, 6]];

  function classify() {
    let frags = 0;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      c.missing = false; c.frag = false;
      if (!c.valid) continue;
      // surface centroid -> weighting by azimuth (front = -Z) and height; angles as seen from the eye
      let sx = 0, sy = 0, sz = 0;
      for (let k = 0; k < c.dirs.length; k++) { const q = S(c.dirs[k]); sx += q[0]; sy += q[1]; sz += q[2]; }
      const m = c.dirs.length; sx /= m; sy /= m; sz /= m;
      const hl = Math.hypot(sx, sz) || 1e-6;
      const hz = sz / hl;
      const wAz = smooth(-0.75, 0.1, -hz);                                   // 0 behind .. 1 front/sides
      const wEl = smooth(0.6, 1.0, sy) * (1 - smooth(2.0, 2.4, sy));          // eye-level band
      const pWall = 0.06 + 0.52 * wAz * wEl;
      const pCeil = 0.06 + 0.6 * smooth(1.8, 2.35, sy);
      const p = Math.max(pWall, pCeil);
      const u = Math.atan2(sx, -sz) * 57.29578, v = Math.atan2(sy - EYE, hl) * 57.29578 - BIG_EL;
      let win = false;
      for (let k = 0; k < LOBES.length; k++) if (Math.hypot(u - LOBES[k][0], v - LOBES[k][1]) < LOBES[k][2]) { win = true; break; }
      c.win = win; c.prot = !win && Math.hypot(u, v) < BIG_ANG + 2;
      // timeline: ceiling first, walls 2.5-5 s, planet window last
      const wk = smooth(0.45, 0.7, c.dist);
      const ceilT = 0.05 + 2.4 * Math.pow(Math.max(c.dist, 0), 1.1);
      const wallT = 2.5 + 2.2 * c.r1;
      c.tCrack = win ? 4.4 + 0.6 * c.r2 : lerp(ceilT, wallT, wk) + c.r2 * 0.2;
      c.tDrop = c.tCrack + 0.9 + c.r3 * 0.9;
      let miss = c.rank < p * level;
      if (win && level > 0.3) miss = true; else if (c.prot) miss = false;
      c.missing = miss;
      if (miss && frags < o.maxFragments && c.fPick < 0.55) { c.frag = true; frags++; }
    }
  }

  /* ---- shell surface mapping: sphere r=R about (0,Yb,0), flattened at the ceiling */
  const S = (d) => [d[0] * R, Math.min(Yb + d[1] * R, ceilH), d[2] * R];

  /* ---- materials */
  const maskMat = new THREE.ShaderMaterial({
    uniforms: { uOT },
    vertexShader: /* glsl */`
      attribute vec3 aCtr; attribute float aDrop; uniform float uOT;
      void main(){
        float g = clamp((uOT - aDrop) / 0.45, 0.0, 1.0); g = g * g * (3.0 - 2.0 * g);
        vec3 p = aCtr + (position - aCtr) * g * 1.04;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `void main(){ gl_FragColor = vec4(0.0); }`,
    colorWrite: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.ReplaceStencilOp,
  });

  const rimMat = new THREE.ShaderMaterial({
    uniforms: { uTime, uOT },
    vertexShader: /* glsl */`
      attribute float aU; attribute float aS; attribute float aT; varying float vU; varying float vS; varying float vT;
      void main(){ vU = aU; vS = aS; vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uOT; varying float vU; varying float vS; varying float vT;
      void main(){
        float edge = 1.0 - abs(vS); float core = pow(edge, 2.0);
        float prog = uOT - vT - vU * 0.5;
        float rev = smoothstep(0.0, 0.1, prog);
        float fresh = 1.0 + 2.0 * (1.0 - smoothstep(0.0, 0.6, prog));
        float fl = 0.65 + 0.35 * sin(uTime * 13.0 + vU * 40.0 + vT * 9.0) * sin(uTime * 7.3 + vU * 11.0);
        vec3 c = mix(vec3(0.1, 0.9, 1.0), vec3(0.65, 0.3, 1.0), 0.5 + 0.5 * sin(vU * 6.0 + vT * 3.0 + uTime * 1.5));
        c = mix(c, vec3(1.0), core * 0.5);
        float a = (core * 0.9 + edge * 0.12) * fl * rev * fresh * 0.9;
        gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });

  const fragMat = new THREE.ShaderMaterial({
    uniforms: { uTime, uOT },
    vertexShader: /* glsl */`
      attribute vec3 aCtr; attribute vec4 aA; attribute vec4 aB; attribute float aE; attribute float aPh;
      uniform float uOT, uTime; varying float vE; varying float vPh; varying float vVis; varying vec3 vW;
      vec3 rot(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
      void main(){
        float tau = uOT - aB.w;
        vE = aE; vPh = aPh;
        if (tau < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vVis = 0.0; vW = vec3(0.0); return; }
        vVis = smoothstep(0.0, 0.25, tau);
        float ang = aA.w * (tau * 0.22 + (1.0 - exp(-tau * 1.5)) * 0.8);
        vec3 q = rot(position - aCtr, aA.xyz, ang);
        vec3 off = aB.xyz * (1.0 - exp(-tau * 0.9)) + vec3(0.0, 0.05 * sin(uTime * 0.4 + aPh), 0.0)
                 + 0.05 * vec3(sin(uTime * 0.31 + aPh * 2.0), 0.0, cos(uTime * 0.27 + aPh));
        vec3 w = aCtr + q + off; vW = w;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; varying float vE; varying float vPh; varying float vVis; varying vec3 vW;
      void main(){
        float rim = smoothstep(0.45, 1.0, vE);
        float sheen = pow(abs(sin((vW.x + vW.y * 1.3 + vW.z) * 3.0 + uTime * 0.7 + vPh)), 14.0) * 0.18;
        float fl = 0.75 + 0.25 * sin(uTime * 11.0 + vPh * 5.0);
        vec3 glass = vec3(0.85, 0.92, 1.0);
        vec3 edgeC = mix(vec3(0.1, 0.9, 1.0), vec3(0.65, 0.3, 1.0), 0.5 + 0.5 * sin(vPh * 3.0 + uTime));
        vec3 c = mix(glass, mix(edgeC, vec3(1.0), 0.25), rim);
        float a = (0.07 + sheen + vE * 0.1 + rim * 0.9 * fl) * vVis;
        gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });

  const maskMesh = new THREE.Mesh(new THREE.BufferGeometry(), maskMat);
  maskMesh.renderOrder = -10; maskMesh.frustumCulled = false; maskMesh.name = 'shatterMask';
  const rimMesh = new THREE.Mesh(new THREE.BufferGeometry(), rimMat);
  rimMesh.renderOrder = 5; rimMesh.frustumCulled = false;
  const fragMesh = new THREE.Mesh(new THREE.BufferGeometry(), fragMat);
  fragMesh.renderOrder = 6; fragMesh.frustumCulled = false;
  root.add(maskMesh, rimMesh, fragMesh);

  /* ---- geometry (re)build: depends on ceiling height and fragmentation */
  function rebuild() {
    classify();
    const mPos = [], mCtr = [], mDrop = [];
    const rPos = [], rS = [], rU = [], rT = [], rIdx = [];
    const fPos = [], fCtr = [], fA = [], fB = [], fE = [], fPh = [], fIdx = [];
    const CP = [0, Yb, 0];

    const addRim = (a, b, n, tc, w) => {
      let ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
      const el = Math.hypot(ex, ey, ez) || 1; ex /= el; ey /= el; ez /= el;
      let px = n[1] * ez - n[2] * ey, py = n[2] * ex - n[0] * ez, pz = n[0] * ey - n[1] * ex;
      const pl = Math.hypot(px, py, pz) || 1; const h = (w * 0.5) / pl; px *= h; py *= h; pz *= h;
      const base = rPos.length / 3;
      rPos.push(a[0] + px, a[1] + py, a[2] + pz, a[0] - px, a[1] - py, a[2] - pz, b[0] + px, b[1] + py, b[2] + pz, b[0] - px, b[1] - py, b[2] - pz);
      rS.push(1, -1, 1, -1); rU.push(0, 0, 1, 1); rT.push(tc, tc, tc, tc);
      rIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    };
    const addStripMask = (a, b, n, td, w) => {
      let ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
      const el = Math.hypot(ex, ey, ez) || 1; ex /= el; ey /= el; ez /= el;
      let px = n[1] * ez - n[2] * ey, py = n[2] * ex - n[0] * ez, pz = n[0] * ey - n[1] * ex;
      const pl = Math.hypot(px, py, pz) || 1; const h = (w * 0.5) / pl; px *= h; py *= h; pz *= h;
      const v = [
        [a[0] + px, a[1] + py, a[2] + pz], [a[0] - px, a[1] - py, a[2] - pz],
        [b[0] + px, b[1] + py, b[2] + pz], [b[0] - px, b[1] - py, b[2] - pz]];
      const ctr = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      for (const k of [0, 1, 2, 1, 3, 2]) { mPos.push(v[k][0], v[k][1], v[k][2]); mCtr.push(ctr[0], ctr[1], ctr[2]); mDrop.push(td); }
    };

    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.valid) continue;
      const pts = c.dirs.map(S), m = pts.length;
      const ctr = [0, 0, 0];
      for (const p of pts) { ctr[0] += p[0]; ctr[1] += p[1]; ctr[2] += p[2]; }
      ctr[0] /= m; ctr[1] /= m; ctr[2] /= m;
      // Newell normal, oriented outward
      let nx = 0, ny = 0, nz = 0;
      for (let k = 0; k < m; k++) {
        const a = pts[k], b = pts[(k + 1) % m];
        nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
      }
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      if (nx * (ctr[0] - CP[0]) + ny * (ctr[1] - CP[1]) + nz * (ctr[2] - CP[2]) < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const n = [nx, ny, nz];

      if (c.missing) {
        for (let k = 0; k < m; k++) {
          const a = pts[k], b = pts[(k + 1) % m];
          mPos.push(ctr[0], ctr[1], ctr[2], a[0], a[1], a[2], b[0], b[1], b[2]);
          for (let q = 0; q < 3; q++) { mCtr.push(ctr[0], ctr[1], ctr[2]); mDrop.push(c.tDrop); }
          const lab = c.labels[k];
          if (lab === -2 || (lab >= 0 && !cells[lab].missing)) addRim(a, b, n, c.tCrack, 0.06);
        }
        if (c.frag) {
          const base = fPos.length / 3;
          const push = (p, e) => {
            fPos.push(p[0], p[1], p[2]); fCtr.push(ctr[0], ctr[1], ctr[2]);
            fA.push(c.axis[0], c.axis[1], c.axis[2], c.rate);
            // drift: outward (into the void) or slightly inward, plus tangential
            const amp = c.fOut ? 0.5 + 0.9 * c.fAmp : -(0.2 + 0.25 * c.fAmp);
            const tx = n[1] * c.axis[2] - n[2] * c.axis[1], ty = n[2] * c.axis[0] - n[0] * c.axis[2], tz = n[0] * c.axis[1] - n[1] * c.axis[0];
            fB.push(n[0] * amp + tx * c.fTan * 0.6, n[1] * amp + ty * c.fTan * 0.6, n[2] * amp + tz * c.fTan * 0.6, c.tDrop);
            fE.push(e); fPh.push(c.fPh);
          };
          push(ctr, 0.12);
          const inner = [], outer = [];
          for (let k = 0; k < m; k++) {
            const p = pts[k];
            const ox = ctr[0] + (p[0] - ctr[0]) * 0.93, oy = ctr[1] + (p[1] - ctr[1]) * 0.93, oz = ctr[2] + (p[2] - ctr[2]) * 0.93;
            outer.push([ox, oy, oz]);
            inner.push([ctr[0] + (ox - ctr[0]) * 0.86, ctr[1] + (oy - ctr[1]) * 0.86, ctr[2] + (oz - ctr[2]) * 0.86]);
          }
          for (let k = 0; k < m; k++) push(inner[k], 0.3);
          for (let k = 0; k < m; k++) push(outer[k], 1.0);
          for (let k = 0; k < m; k++) {
            const k1 = (k + 1) % m;
            fIdx.push(base, base + 1 + k, base + 1 + k1);
            fIdx.push(base + 1 + k, base + 1 + m + k, base + 1 + k1);
            fIdx.push(base + 1 + k1, base + 1 + m + k, base + 1 + m + k1);
          }
        }
      } else {
        // thin crack strips between intact cells (stronger low on the walls)
        const pc = (0.07 + 0.22 * (1 - smooth(0.1, 0.6, c.cy))) * level;
        for (let k = 0; k < m; k++) {
          const lab = c.labels[k];
          if (lab > i && cells[lab].valid && !cells[lab].missing && hashPair(i, lab) < pc) {
            const a = pts[k], b = pts[(k + 1) % m];
            const tc = Math.min(c.tCrack, cells[lab].tCrack);
            addStripMask(a, b, n, tc + 0.35, 0.035);
            addRim(a, b, n, tc, 0.06);
          }
        }
      }
    }

    const swap = (mesh, geo) => { mesh.geometry.dispose(); mesh.geometry = geo; };
    const f32 = (arr, sz) => new THREE.BufferAttribute(new Float32Array(arr), sz);
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', f32(mPos, 3)); g.setAttribute('aCtr', f32(mCtr, 3)); g.setAttribute('aDrop', f32(mDrop, 1));
    swap(maskMesh, g);
    g = new THREE.BufferGeometry();
    g.setAttribute('position', f32(rPos, 3)); g.setAttribute('aS', f32(rS, 1)); g.setAttribute('aU', f32(rU, 1)); g.setAttribute('aT', f32(rT, 1));
    g.setIndex(rIdx);
    swap(rimMesh, g);
    g = new THREE.BufferGeometry();
    g.setAttribute('position', f32(fPos, 3)); g.setAttribute('aCtr', f32(fCtr, 3)); g.setAttribute('aA', f32(fA, 4));
    g.setAttribute('aB', f32(fB, 4)); g.setAttribute('aE', f32(fE, 1)); g.setAttribute('aPh', f32(fPh, 1));
    g.setIndex(fIdx);
    swap(fragMesh, g);
  }

  /* ---------------------------------------------- space content (stencil == 1) */
  const space = new THREE.Group();
  space.position.y = Yb;
  root.add(space);

  const domeMat = stencilTest(new THREE.ShaderMaterial({
    uniforms: { uTime },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: NOISE_GLSL + /* glsl */`
      uniform float uTime; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(vec3(0.004, 0.006, 0.02), vec3(0.012, 0.018, 0.06), pow(1.0 - h, 2.0));
        vec3 p = d * 2.6 + vec3(uTime * 0.004, 0.0, uTime * 0.003);
        float n1 = fbm4(p);
        float n2 = fbm4(p * 1.7 + vec3(5.2, 1.3, 8.1) + n1 * 0.8);
        vec3 neb = mix(vec3(0.38, 0.08, 0.58), vec3(0.04, 0.55, 0.62), smoothstep(0.35, 0.7, n1));
        neb = mix(neb, vec3(0.98, 0.45, 0.12), smoothstep(0.55, 0.85, n2) * 0.85);
        float m = smoothstep(0.4, 0.8, n1 * 0.6 + n2 * 0.5);
        col += neb * m * 0.8;
        vec3 mn = normalize(vec3(0.8, 0.15, 0.58));
        float bd = dot(d, mn);
        float band = exp(-bd * bd * 16.0);
        float dust = fbm4(d * 7.0 + 3.0);
        col += vec3(0.78, 0.72, 0.98) * band * (0.2 + 0.9 * dust) * 0.5;
        col *= 1.0 - band * smoothstep(0.55, 0.78, fbm4(d * 4.0 + 11.0)) * 0.55;
        vec3 g = d * 120.0; vec3 id = floor(g); float hs = hash31(id);
        vec3 off = vec3(hash31(id + 1.0), hash31(id + 2.0), hash31(id + 3.0)) - 0.5;
        float dist = length(fract(g) - 0.5 - off * 0.6);
        float s = smoothstep(0.2, 0.0, dist) * step(0.975, hs);
        float tw = 0.55 + 0.45 * sin(uTime * (1.5 + hs * 6.0) + hs * 100.0);
        col += vec3(0.85, 0.9, 1.0) * s * tw * (0.6 + band);
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.BackSide, depthWrite: false, depthTest: false,
  }));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 20), domeMat);
  dome.renderOrder = -5; dome.frustumCulled = false;
  space.add(dome);

  // stars
  const STARS = 2500;
  {
    const pos = new Float32Array(STARS * 3), size = new Float32Array(STARS), ph = new Float32Array(STARS), col = new Float32Array(STARS * 3);
    const palette = [[1, 1, 1], [0.7, 0.82, 1], [1, 0.85, 0.65], [0.85, 0.75, 1]];
    for (let i = 0; i < STARS; i++) {
      const y = -0.05 + rand() * 1.05, phi = rand() * Math.PI * 2, rr = Math.sqrt(Math.max(0, 1 - y * y));
      pos[i * 3] = Math.cos(phi) * rr * 37; pos[i * 3 + 1] = y * 37; pos[i * 3 + 2] = Math.sin(phi) * rr * 37;
      size[i] = 1.1 + Math.pow(rand(), 3) * 3.4; ph[i] = rand() * 6.28;
      const c = palette[Math.floor(rand() * palette.length)];
      col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    const m = stencilTest(new THREE.ShaderMaterial({
      uniforms: { uTime, uPx: { value: 1.6 } },
      vertexShader: /* glsl */`
        attribute float aSize; attribute float aPh; attribute vec3 aCol;
        uniform float uTime, uPx; varying vec3 vC; varying float vA;
        void main(){
          float tw = 0.6 + 0.4 * sin(uTime * (0.8 + fract(aPh * 7.0) * 2.0) + aPh * 20.0);
          vC = aCol; vA = tw;
          gl_PointSize = aSize * uPx * (0.8 + 0.4 * tw);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vC; varying float vA;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.0, d); a *= a;
          gl_FragColor = vec4(vC, a * vA);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    const stars = new THREE.Points(g, m);
    stars.frustumCulled = false; stars.renderOrder = -3;
    space.add(stars);
  }

  // planets
  const polar = (azDeg, elDeg, d, out) => {
    const az = azDeg * Math.PI / 180, el = elDeg * Math.PI / 180;
    out.set(Math.cos(el) * Math.sin(az) * d, Math.sin(el) * d, -Math.cos(el) * Math.cos(az) * d);
  };
  const sun = new THREE.Vector3(0.6, 0.35, -0.5).normalize();
  const planets = [];
  function makePlanet(radius, type, cA, cB, cC, seed, bands, atmo) {
    const mat = stencilTest(new THREE.ShaderMaterial({
      uniforms: {
        uTime, uType: { value: type }, uSeed: { value: seed }, uBands: { value: bands }, uSun: { value: sun },
        cA: { value: new THREE.Color(cA) }, cB: { value: new THREE.Color(cB) }, cC: { value: new THREE.Color(cC) }, uAtmo: { value: new THREE.Color(atmo) },
      },
      vertexShader: /* glsl */`
        varying vec3 vL; varying vec3 vN; varying vec3 vW;
        void main(){
          vL = position; vN = normalize(mat3(modelMatrix) * normal);
          vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: NOISE_GLSL + /* glsl */`
        uniform float uTime, uType, uSeed, uBands; uniform vec3 uSun, cA, cB, cC, uAtmo;
        varying vec3 vL; varying vec3 vN; varying vec3 vW;
        void main(){
          vec3 p = normalize(vL); vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW);
          vec3 base;
          if (uType < 0.5) {
            float b = sin(p.y * uBands + fbm4(p * 3.0 + uSeed) * 4.0) * 0.5 + 0.5;
            base = mix(cA, cB, b);
            base = mix(base, cC, smoothstep(0.55, 0.9, fbm4(p * 6.0 + uSeed + uTime * 0.01)) * 0.5);
          } else if (uType < 1.5) {
            float n = fbm4(p * 2.5 + uSeed);
            float land = smoothstep(0.5, 0.56, n);
            vec3 ocean = mix(cA * 0.55, cA, smoothstep(0.2, 0.5, n));
            vec3 lnd = mix(cB, cC, smoothstep(0.55, 0.75, n));
            base = mix(ocean, lnd, land);
            base = mix(base, vec3(0.95), smoothstep(0.8, 0.95, abs(p.y) + n * 0.1));
            float cl = smoothstep(0.5, 0.75, fbm4(p * 4.0 + uSeed * 2.0 + vec3(uTime * 0.02, 0.0, 0.0)));
            base = mix(base, vec3(1.0), cl * 0.7);
          } else {
            float n = fbm4(p * 4.0 + uSeed);
            base = mix(cA, cB, n) * (0.7 + 0.5 * fbm4(p * 12.0));
          }
          float d = max(dot(N, uSun), 0.0);
          vec3 col = base * (0.06 + 0.94 * d);
          float fr = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          col += uAtmo * fr * (0.2 + 0.9 * d);
          gl_FragColor = vec4(col, 1.0);
        }`,
    }));
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 28, 18), mat);
    mesh.renderOrder = -4; mesh.frustumCulled = false;
    return mesh;
  }
  {
    const gasG = new THREE.Group(); polar(-40, 38, 24, gasG.position); gasG.rotation.z = 0.35;
    const gas = makePlanet(2.4, 0, 0xd9a066, 0x8a4f2a, 0xf0d8a8, 3.1, 14.0, 0x884422);
    gasG.add(gas);
    const ringMat = stencilTest(new THREE.ShaderMaterial({
      uniforms: { uIn: { value: 3.2 }, uOut: { value: 5.6 } },
      vertexShader: /* glsl */`
        varying vec2 vP;
        void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: NOISE_GLSL + /* glsl */`
        uniform float uIn, uOut; varying vec2 vP;
        void main(){
          float r = (length(vP) - uIn) / (uOut - uIn);
          float band = 0.5 + 0.5 * sin(r * 70.0) * sin(r * 23.0 + 1.0);
          band *= 0.6 + 0.4 * hash31(vec3(floor(r * 90.0), 1.0, 2.0));
          float a = smoothstep(0.0, 0.08, r) * (1.0 - smoothstep(0.92, 1.0, r)) * band * 0.9;
          a *= 1.0 - smoothstep(0.05, 0.0, abs(r - 0.62));
          vec3 c = mix(vec3(0.7, 0.58, 0.42), vec3(0.97, 0.88, 0.72), band);
          gl_FragColor = vec4(c, a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.2, 5.6, 72, 1), ringMat);
    ring.rotation.x = -Math.PI / 2 + 0.28; ring.renderOrder = -2; ring.frustumCulled = false;
    gasG.add(ring);
    space.add(gasG); planets.push({ mesh: gas, spin: 0.02 });

    const earth = makePlanet(1.1, 1, 0x1a58c8, 0x2f8a3c, 0x9a8a50, 7.7, 0, 0x4aa8ff);
    polar(130, 50, 15, earth.position); space.add(earth); planets.push({ mesh: earth, spin: 0.035 });

    const rock = makePlanet(0.7, 2, 0x7a3a2a, 0xc98a5a, 0xffffff, 2.2, 0, 0xff6a3a);
    polar(215, 28, 12, rock.position); space.add(rock); planets.push({ mesh: rock, spin: 0.05 });
  }

  // big hero planet: fixed in front (-Z) of the user, NOT inside the rotating `space` group
  const uBig = { value: 0 };
  const bigG = new THREE.Group();
  const bigPlanet = (() => {
    const mat = stencilTest(new THREE.ShaderMaterial({
      uniforms: { uTime, uBig, uSun: { value: new THREE.Vector3(0.75, 0.35, 0.6).normalize() } },
      vertexShader: /* glsl */`
        varying vec3 vL; varying vec3 vN; varying vec3 vW;
        void main(){
          vL = position; vN = normalize(mat3(modelMatrix) * normal);
          vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: NOISE_GLSL + /* glsl */`
        uniform float uTime, uBig; uniform vec3 uSun;
        varying vec3 vL; varying vec3 vN; varying vec3 vW;
        void main(){
          vec3 p = normalize(vL); vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW);
          float n = fbm4(p * 2.6 + 4.0);
          float land = smoothstep(0.50, 0.55, n);
          vec3 ocean = mix(vec3(0.03, 0.10, 0.30), vec3(0.08, 0.30, 0.55), smoothstep(0.2, 0.5, n));
          vec3 lnd = mix(vec3(0.55, 0.36, 0.20), vec3(0.88, 0.74, 0.50), smoothstep(0.55, 0.75, n));
          vec3 base = mix(ocean, lnd, land);
          float lat = p.y;
          float b = sin((lat + (n - 0.5) * 0.5) * 22.0 + uTime * 0.04) * 0.5 + 0.5;
          float cl = smoothstep(0.45, 0.85, b) * (0.35 + 0.65 * vnoise(p * 9.0 + vec3(uTime * 0.03, 0.0, 0.0)));
          base = mix(base, vec3(0.95, 0.92, 1.0), cl * 0.65);
          base = mix(base, vec3(0.95), smoothstep(0.86, 0.97, abs(lat)) * 0.8);
          float d = max(dot(N, uSun), 0.0);
          vec3 col = base * (0.05 + 0.95 * smoothstep(0.0, 0.7, d));
          float fr = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          col += vec3(0.30, 0.60, 1.0) * fr * (0.15 + 1.0 * d);
          gl_FragColor = vec4(col, uBig);
        }`,
      transparent: true, depthWrite: true,
    }));
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(BIG_R, 64, 40), mat);
    mesh.renderOrder = -4; mesh.frustumCulled = false;
    const halo = new THREE.Mesh(new THREE.SphereGeometry(BIG_R * 1.08, 48, 28), stencilTest(new THREE.ShaderMaterial({
      uniforms: { uBig },
      vertexShader: /* glsl */`
        varying vec3 vN; varying vec3 vW;
        void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform float uBig; varying vec3 vN; varying vec3 vW;
        void main(){
          float k = abs(dot(normalize(vN), normalize(cameraPosition - vW)));
          float a = pow(smoothstep(0.0, 0.38, k), 2.0) * 0.75 * uBig;
          gl_FragColor = vec4(vec3(0.35, 0.65, 1.0) * a, a);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide,
    })));
    halo.renderOrder = -3; halo.frustumCulled = false;
    const ring = new THREE.Mesh(new THREE.RingGeometry(BIG_R * 1.28, BIG_R * 1.6, 96, 1), stencilTest(new THREE.ShaderMaterial({
      uniforms: { uBig, uIn: { value: BIG_R * 1.28 }, uOut: { value: BIG_R * 1.6 } },
      vertexShader: /* glsl */`varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform float uBig, uIn, uOut; varying vec2 vP;
        void main(){
          float r = (length(vP) - uIn) / (uOut - uIn);
          float band = 0.5 + 0.5 * sin(r * 55.0) * sin(r * 17.0 + 1.0);
          float a = smoothstep(0.0, 0.1, r) * (1.0 - smoothstep(0.88, 1.0, r)) * (0.25 + 0.6 * band) * 0.8 * uBig;
          gl_FragColor = vec4(mix(vec3(0.55, 0.5, 0.6), vec3(0.95, 0.9, 0.85), band), a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    })));
    ring.rotation.x = -Math.PI / 2 + 0.5; ring.renderOrder = -2; ring.frustumCulled = false;
    bigG.add(mesh, halo, ring);
    bigG.rotation.z = 0.28;
    const el = BIG_EL * Math.PI / 180;
    bigG.position.set(0, EYE + Math.sin(el) * BIG_D, -Math.cos(el) * BIG_D);
    root.add(bigG);
    return mesh;
  })();

  // galaxy sprite
  let galaxy;
  {
    const S2 = 256;
    const c = document.createElement('canvas'); c.width = c.height = S2;
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, S2, S2);
    g.globalCompositeOperation = 'lighter';
    const grad = g.createRadialGradient(S2 / 2, S2 / 2, 0, S2 / 2, S2 / 2, S2 * 0.5);
    grad.addColorStop(0, 'rgba(255,235,200,0.95)'); grad.addColorStop(0.08, 'rgba(255,200,150,0.6)');
    grad.addColorStop(0.3, 'rgba(120,100,200,0.18)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad; g.fillRect(0, 0, S2, S2);
    for (let i = 0; i < 5200; i++) {
      const arm = i % 2, r = Math.pow(rand(), 0.7) * S2 * 0.46;
      const ang = arm * Math.PI + r * 0.032 + (rand() - 0.5) * (0.5 + r * 0.004);
      const x = S2 / 2 + Math.cos(ang) * r * (1 + (rand() - 0.5) * 0.12), y = S2 / 2 + Math.sin(ang) * r * (1 + (rand() - 0.5) * 0.12);
      const tt = r / (S2 * 0.46);
      g.fillStyle = `rgba(${Math.round(lerp(255, 110, tt))},${Math.round(lerp(220, 150, tt))},${Math.round(lerp(180, 255, tt))},${0.25 + rand() * 0.5})`;
      g.fillRect(x, y, rand() < 0.05 ? 2 : 1, rand() < 0.05 ? 2 : 1);
    }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    galaxy = new THREE.Sprite(stencilTest(new THREE.SpriteMaterial({
      map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    })));
    polar(20, 68, 30, galaxy.position); galaxy.scale.set(14, 14, 1);
    galaxy.renderOrder = -3; galaxy.frustumCulled = false;
    space.add(galaxy);
  }

  /* ---- falling dust / energy particles */
  const DUST = 300;
  const dustU = { uTime, uOpen: { value: 0 }, uH: { value: 1000 }, uCeil: { value: ceilH } };
  {
    const seed = new Float32Array(DUST * 4);
    for (let i = 0; i < DUST * 4; i++) seed[i] = rand();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const m = new THREE.ShaderMaterial({
      uniforms: dustU,
      vertexShader: /* glsl */`
        attribute vec4 aSeed; uniform float uTime, uOpen, uH, uCeil; varying float vA; varying vec3 vC;
        void main(){
          float sp = 0.15 + aSeed.w * 0.35;
          float t = fract(aSeed.z + uTime * sp * 0.4);
          float ang = aSeed.x * 6.2831; float r = sqrt(aSeed.y) * 2.0;
          vec3 p = vec3(cos(ang) * r + sin(uTime * 0.7 + aSeed.x * 30.0) * 0.12 * t,
                        uCeil - 0.05 - t * (uCeil - 0.2),
                        sin(ang) * r + cos(uTime * 0.6 + aSeed.y * 30.0) * 0.12 * t);
          vA = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.55, 1.0, t)) * uOpen;
          vC = mix(vec3(0.2, 0.9, 1.0), vec3(0.7, 0.4, 1.0), aSeed.w);
          if (aSeed.x > 0.9) vC = vec3(1.0, 0.95, 0.85);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((0.02 + aSeed.w * 0.03) * projectionMatrix[1][1] * uH * 0.5 / max(-mv.z, 0.1), 1.0, 14.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        varying float vA; varying vec3 vC;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(vC, smoothstep(1.0, 0.0, d) * vA);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const dust = new THREE.Points(g, m);
    dust.frustumCulled = false; dust.renderOrder = 7;
    root.add(dust);
  }

  /* ---- light spilling onto the floor */
  const glowU = { uTime, uOpen: { value: 0 } };
  const floorGlow = new THREE.Mesh(new THREE.CircleGeometry(1.0, 40), new THREE.ShaderMaterial({
    uniforms: glowU,
    vertexShader: /* glsl */`
      varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uOpen; varying vec2 vP;
      void main(){
        float r = length(vP);
        float a = pow(1.0 - clamp(r, 0.0, 1.0), 2.0) * 0.3 * uOpen * (0.85 + 0.15 * sin(uTime * 1.7));
        gl_FragColor = vec4(mix(vec3(0.25, 0.8, 1.0), vec3(0.6, 0.3, 1.0), r), a);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  floorGlow.rotation.x = -Math.PI / 2; floorGlow.position.y = 0.02;
  floorGlow.scale.set(0.0001, 0.0001, 1);
  floorGlow.frustumCulled = false; floorGlow.renderOrder = 3;
  root.add(floorGlow);

  /* ---------------------------------------------------------------- state */
  const _p = new THREE.Vector3();
  rebuild();

  const api = {
    group,
    setCeilingHeight(h) {
      if (!(h > 1.0) || !isFinite(h) || Math.abs(h - ceilH) < 0.01) return;
      ceilH = h; dustU.uCeil.value = h; rebuild();
    },
    setCenter(x, z) { centerAuto = false; root.position.x = x; root.position.z = z; },
    setFragmentation(l) { level = clamp(+l || 0, 0, 1); rebuild(); },
    open() {
      if (opened) return;
      opened = true; centerAuto = false; ot = 0; uOT.value = 0;
      group.visible = true;
    },
    get isOpen() { return opened; },
    // diagnostic: fraction of the big planet's disc (seen from the eye) revealed by missing cells
    revealStats() {
      let hit = 0, tot = 0;
      for (let a = 0; a < 24; a++) for (let rr = 1; rr <= 8; rr++) {
        const ang = (a / 24) * Math.PI * 2, rad = Math.sqrt((rr - 0.5) / 8) * BIG_ANG;
        const u = Math.cos(ang) * rad * Math.PI / 180, vv = (BIG_EL + Math.sin(ang) * rad) * Math.PI / 180;
        const dx = Math.sin(u) * Math.cos(vv), dy = Math.sin(vv), dz = -Math.cos(u) * Math.cos(vv);
        const ey = EYE - Yb; const B = ey * dy, C = ey * ey - R * R;
        let tt = -B + Math.sqrt(B * B - C);
        let px = dx * tt, py = EYE + dy * tt, pz = dz * tt, dir;
        if (py > ceilH) { tt = (ceilH - EYE) / dy; px = dx * tt; pz = dz * tt; const h2 = (px * px + pz * pz) / (R * R); dir = [px / R, Math.sqrt(Math.max(0, 1 - h2)), pz / R]; }
        else dir = [px / R, (py - Yb) / R, pz / R];
        let best = -2, bc = null;
        for (const c of cells) { if (!c.valid) continue; const dd = c.seed[0] * dir[0] + c.seed[1] * dir[1] + c.seed[2] * dir[2]; if (dd > best) { best = dd; bc = c; } }
        tot++; if (bc && bc.missing) hit++;
      }
      return hit / tot;
    },
    wallStats() {
      const r = { front: [0, 0], side: [0, 0], back: [0, 0], ceil: [0, 0] };
      for (const c of cells) {
        if (!c.valid) continue;
        const q = c.dirs.map(S); let sx = 0, sy = 0, sz = 0; for (const a of q) { sx += a[0]; sy += a[1]; sz += a[2]; }
        sx /= q.length; sy /= q.length; sz /= q.length;
        if (sy < 1.0 || sy > 2.0) { if (sy > 2.2) { r.ceil[0]++; if (c.missing) r.ceil[1]++; } continue; }
        const az = Math.abs(Math.atan2(sx, -sz) * 57.29578);
        const k = az < 50 ? 'front' : az < 130 ? 'side' : 'back';
        r[k][0]++; if (c.missing) r[k][1]++;
      }
      return r;
    },
    update(dt, time, camera) {
      dt = dt || 0;
      t += dt; uTime.value = t;

      // default center: horizontally above the user's start position (until open() or setCenter())
      if (centerAuto && camera) {
        const cam = (renderer && renderer.xr && renderer.xr.isPresenting) ? renderer.xr.getCamera() : camera;
        cam.getWorldPosition(_p);
        root.position.x = _p.x; root.position.z = _p.z;
      }
      if (wantAutoOpen) { wantAutoOpen = false; api.open(); }
      if (!opened) return;

      ot += dt; uOT.value = ot;
      const open = smooth(1.5, 4.5, ot);
      dustU.uOpen.value = open; glowU.uOpen.value = open;
      const gs = 2.0 * open + 0.0001; floorGlow.scale.set(gs, gs, 1);

      const rv = smooth(5.0, 8.0, ot);
      uBig.value = rv; bigG.scale.setScalar(0.94 + 0.06 * rv); bigPlanet.rotation.y += dt * 0.012;
      space.rotation.y = t * 0.012;
      dome.rotation.x = t * 0.003;
      galaxy.material.rotation = t * 0.02;
      for (let i = 0; i < planets.length; i++) planets[i].mesh.rotation.y += dt * planets[i].spin;
    },
  };
  return api;
}
