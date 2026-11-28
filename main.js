import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Sim, C } from './sim.js';

const $ = (id) => document.getElementById(id);
const settings = Object.assign({ time: 180, diff: 1, cam: 0, snd: 1 }, JSON.parse(localStorage.getItem('golazo') || '{}'));
const saveSettings = () => localStorage.setItem('golazo', JSON.stringify(settings));
const isTouch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const qs = new URLSearchParams(location.search);
const DEBUG = qs.has('debug');

// ---------------- renderer / scene ----------------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 400);
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// sky
{
  const c = document.createElement('canvas'); c.width = 8; c.height = 256; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#0b1d4a'); gr.addColorStop(0.55, '#3b6ea8'); gr.addColorStop(1, '#f0b27a');
  g.fillStyle = gr; g.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
  scene.fog = new THREE.Fog(0x8aa6c8, 90, 260);
}
scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x35502e, 0.95));
const sun = new THREE.DirectionalLight(0xfff1d6, 2.1);
sun.position.set(-20, 55, 30); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -44, right: 44, top: 32, bottom: -32, near: 10, far: 130 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun);

const mk = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };

// pitch textures
function pitchTexture() {
  const S = 20, w = C.L * S, h = C.W * S;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const stripes = 14;
  for (let i = 0; i < stripes; i++) { g.fillStyle = i % 2 ? '#2f8a3a' : '#379a43'; g.fillRect((i * w) / stripes, 0, w / stripes + 1, h); }
  // grass noise
  for (let i = 0; i < 26000; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,40,0' : '180,255,140'},${Math.random() * 0.06})`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 3, 6 + Math.random() * 10); }
  g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineWidth = 0.14 * S; g.lineCap = 'round';
  const X = (x) => (x + C.L / 2) * S, Z = (z) => (z + C.W / 2) * S;
  g.strokeRect(X(-C.L / 2 + 0.3), Z(-C.W / 2 + 0.3), (C.L - 0.6) * S, (C.W - 0.6) * S);
  g.beginPath(); g.moveTo(X(0), Z(-C.W / 2 + 0.3)); g.lineTo(X(0), Z(C.W / 2 - 0.3)); g.stroke();
  g.beginPath(); g.arc(X(0), Z(0), 6 * S, 0, 7); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(X(0), Z(0), 0.3 * S, 0, 7); g.fill();
  for (const s of [-1, 1]) {
    const bx = s * C.L / 2;
    const bw = 11, bh = 26;
    g.strokeRect(s < 0 ? X(-C.L / 2 + 0.3) : X(C.L / 2 - bw), Z(-bh / 2), (bw - 0.3) * S, bh * S);
    const sw = 4.5, sh = 14;
    g.strokeRect(s < 0 ? X(-C.L / 2 + 0.3) : X(C.L / 2 - sw), Z(-sh / 2), (sw - 0.3) * S, sh * S);
    g.beginPath(); g.arc(X(bx - s * 8), Z(0), 0.28 * S, 0, 7); g.fill();
    g.beginPath(); g.arc(X(bx - s * 8), Z(0), 5 * S, s < 0 ? -0.93 : Math.PI - 0.93, s < 0 ? 0.93 : Math.PI + 0.93); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const pitch = mk(new THREE.PlaneGeometry(C.L, C.W), new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.95 }));
pitch.rotation.x = -Math.PI / 2; pitch.receiveShadow = true; scene.add(pitch);
const outer = mk(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x1f5a2a, roughness: 1 }), 0, -0.02, 0);
outer.rotation.x = -Math.PI / 2; outer.receiveShadow = true; scene.add(outer);
const track = mk(new THREE.PlaneGeometry(C.L + 12, C.W + 12), new THREE.MeshStandardMaterial({ color: 0x8a3f2a, roughness: 1 }), 0, -0.01, 0);
track.rotation.x = -Math.PI / 2; scene.add(track);

// ad boards
function adTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 64; const g = c.getContext('2d');
  const names = ['GOLAZO', 'TYVORX', 'STREET FC', 'PLAY', 'GOAL!', 'KICKOFF'], cols = ['#e5322d', '#1f5fff', '#ffc300', '#12a05a', '#fff', '#8e44ad'];
  const w = 1024 / 6;
  names.forEach((n, i) => { g.fillStyle = cols[i]; g.fillRect(i * w, 0, w, 64); g.fillStyle = cols[i] === '#fff' || cols[i] === '#ffc300' ? '#111' : '#fff'; g.font = 'italic 900 36px Arial'; g.textAlign = 'center'; g.fillText(n, i * w + w / 2, 45); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; return t;
}
const adTex = adTexture();
function board(len, x, z, rotY) {
  const t = adTex.clone(); t.needsUpdate = true; t.repeat.set(len / 12, 1);
  const m = mk(new THREE.BoxGeometry(len, 0.9, 0.2), [0, 1, 2, 3, 4, 5].map((i) => (i === 4 ? new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }) : new THREE.MeshStandardMaterial({ color: 0x1b2433 }))), x, 0.45, z);
  m.rotation.y = rotY; m.castShadow = true; scene.add(m); return m;
}
board(C.L + 0.4, 0, C.W / 2 + 0.1, 0); board(C.L + 0.4, 0, -C.W / 2 - 0.1, Math.PI);
const endLen = (C.W - C.GW) / 2;
for (const s of [-1, 1]) for (const k of [-1, 1]) board(endLen, s * (C.L / 2 + 0.1), k * (C.GW / 2 + endLen / 2), s > 0 ? -Math.PI / 2 : Math.PI / 2);

// goals
const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.2 });
function netTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 2; for (let i = 0; i <= 128; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
const netT = netTexture();
function netPlane(w, h, rep) { const t = netT.clone(); t.needsUpdate = true; t.repeat.set(w / rep, h / rep); return new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }); }
const nets = [];
for (const s of [-1, 1]) {
  const g = new THREE.Group(); g.position.x = s * C.L / 2; scene.add(g);
  const pr = 0.08;
  for (const z of [-1, 1]) { const p = mk(new THREE.CylinderGeometry(pr, pr, C.GH, 12), white, 0, C.GH / 2, z * C.GW / 2); p.castShadow = true; g.add(p); }
  const bar = mk(new THREE.CylinderGeometry(pr, pr, C.GW, 12), white, 0, C.GH, 0); bar.rotation.x = Math.PI / 2; bar.castShadow = true; g.add(bar);
  const back = mk(new THREE.PlaneGeometry(C.GW, C.GH), netPlane(C.GW, C.GH, 0.5), s * C.GD, C.GH / 2, 0); back.rotation.y = Math.PI / 2; g.add(back);
  const roof = mk(new THREE.PlaneGeometry(C.GD, C.GW), netPlane(C.GD, C.GW, 0.5), s * C.GD / 2, C.GH, 0); roof.rotation.x = -Math.PI / 2; g.add(roof);
  for (const z of [-1, 1]) { const sd = mk(new THREE.PlaneGeometry(C.GD, C.GH), netPlane(C.GD, C.GH, 0.5), s * C.GD / 2, C.GH / 2, z * C.GW / 2); g.add(sd); }
  nets.push(g);
}

// stands + crowd
const crowdMats = [];
{
  const concrete = new THREE.MeshStandardMaterial({ color: 0x4b5566, roughness: 1 });
  const rows = 8, rowH = 0.8, rowD = 1.0;
  const colors = [0xe5322d, 0x1f5fff, 0xffffff, 0xffc300, 0x222222, 0x12a05a, 0xff7a00].map((c) => new THREE.Color(c));
  const personGeo = new THREE.BoxGeometry(0.45, 0.9, 0.35);
  const heads = new THREE.SphereGeometry(0.17, 6, 5);
  const mkStand = (len, px, pz, rotY) => {
    const g = new THREE.Group(); g.position.set(px, 0, pz); g.rotation.y = rotY; scene.add(g);
    for (let r = 0; r < rows; r++) g.add(mk(new THREE.BoxGeometry(len, rowH * (r + 1), rowD), concrete, 0, (rowH * (r + 1)) / 2, -r * rowD - rowD / 2));
    const n = Math.floor(len / 0.9) * rows;
    const body = new THREE.InstancedMesh(personGeo, new THREE.MeshStandardMaterial({ roughness: 0.9 }), n);
    const head = new THREE.InstancedMesh(heads, new THREE.MeshStandardMaterial({ color: 0xd9a47a, roughness: 0.9 }), n);
    let i = 0; const m4 = new THREE.Matrix4();
    for (let r = 0; r < rows; r++) for (let k = 0; k < Math.floor(len / 0.9); k++) {
      const x = -len / 2 + 0.45 + k * 0.9 + (Math.random() - 0.5) * 0.15, y = rowH * (r + 1) + 0.45, z = -r * rowD - rowD / 2;
      m4.makeTranslation(x, y, z); body.setMatrixAt(i, m4); body.setColorAt(i, colors[(Math.random() * colors.length) | 0]);
      m4.makeTranslation(x, y + 0.62, z); head.setMatrixAt(i, m4); i++;
    }
    g.add(body, head);
    const roof = mk(new THREE.BoxGeometry(len, 0.2, rowD * rows + 2), new THREE.MeshStandardMaterial({ color: 0x2b3547 }), 0, rowH * rows + 5.5, -rowD * rows / 2 + 0.5);
    g.add(roof);
    for (const sx of [-1, 1]) g.add(mk(new THREE.BoxGeometry(0.3, 5.8, 0.3), concrete, sx * (len / 2 - 0.2), rowH * rows + 2.6, -rowD * rows + 0.3));
  };
  mkStand(C.L + 16, 0, -C.W / 2 - 3.5, Math.PI);
  mkStand(C.W + 8, C.L / 2 + 6, 0, -Math.PI / 2);
  mkStand(C.W + 8, -C.L / 2 - 6, 0, Math.PI / 2);
  // floodlights
  const pole = new THREE.MeshStandardMaterial({ color: 0x888e99 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (C.L / 2 + 14), z = sz * (C.W / 2 + 12);
    scene.add(mk(new THREE.CylinderGeometry(0.4, 0.6, 26, 8), pole, x, 13, z));
    const lamp = mk(new THREE.BoxGeometry(5, 2.4, 0.6), new THREE.MeshStandardMaterial({ color: 0xfff7d6, emissive: 0xfff2b0, emissiveIntensity: 2.2 }), x, 26.5, z); lamp.lookAt(0, 0, 0); scene.add(lamp);
  }
}


// distant city skyline
{
  const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#2a3347'; g.fillRect(0, 0, 64, 128);
  for (let y = 4; y < 124; y += 8) for (let x = 4; x < 60; x += 8) { g.fillStyle = Math.random() < 0.45 ? '#ffd98a' : '#3a4560'; g.fillRect(x, y, 4, 5); }
  const base = new THREE.CanvasTexture(c); base.colorSpace = THREE.SRGBColorSpace; base.wrapS = base.wrapT = THREE.RepeatWrapping;
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * Math.PI * 2, r = 135 + Math.random() * 70, w = 6 + Math.random() * 12, h = 14 + Math.random() * 55, d = 6 + Math.random() * 12;
    const t = base.clone(); t.needsUpdate = true; t.repeat.set(w / 8, h / 16);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color().setHSL(0.6, 0.15, 0.5 + Math.random() * 0.3) }));
    m.position.set(Math.cos(a) * r, h / 2 - 1, Math.sin(a) * r); m.rotation.y = Math.random() * 3; scene.add(m);
  }
  // trees
  const trunk = new THREE.CylinderGeometry(0.3, 0.4, 2.2, 6), crown = new THREE.ConeGeometry(2.1, 6, 8);
  const tm = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: 0x5b3a22 }), 60), cm = new THREE.InstancedMesh(crown, new THREE.MeshStandardMaterial({ color: 0x1f6b35, roughness: 1 }), 60);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 60; i++) { const a = (i / 60) * Math.PI * 2, r = 80 + Math.random() * 20; const x = Math.cos(a) * r * 1.25, z = Math.sin(a) * r * 0.9; m4.makeTranslation(x, 1.1, z); tm.setMatrixAt(i, m4); m4.makeTranslation(x, 5, z); cm.setMatrixAt(i, m4); }
  scene.add(tm, cm);
}

// ---------------- ball ----------------
const ballGroup = new THREE.Group(); scene.add(ballGroup);
{
  const geo = new THREE.IcosahedronGeometry(C.BR, 1).toNonIndexed();
  const n = geo.attributes.position.count / 3, col = new Float32Array(n * 9);
  // pentagon-ish dark patches: darken faces near the 12 icosahedron vertices
  const verts = []; const phi = (1 + Math.sqrt(5)) / 2;
  for (const a of [-1, 1]) for (const b of [-phi, phi]) { verts.push([0, a, b], [a, b, 0], [b, 0, a]); }
  const pos = geo.attributes.position;
  for (let f = 0; f < n; f++) {
    const cx = (pos.getX(f * 3) + pos.getX(f * 3 + 1) + pos.getX(f * 3 + 2)) / 3, cy = (pos.getY(f * 3) + pos.getY(f * 3 + 1) + pos.getY(f * 3 + 2)) / 3, cz = (pos.getZ(f * 3) + pos.getZ(f * 3 + 1) + pos.getZ(f * 3 + 2)) / 3;
    const l = Math.hypot(cx, cy, cz); let best = -1;
    for (const v of verts) { const vl = Math.hypot(...v); best = Math.max(best, (cx * v[0] + cy * v[1] + cz * v[2]) / (l * vl)); }
    const dark = best > 0.9 ? 0.06 : 0.97;
    for (let k = 0; k < 3; k++) { col[f * 9 + k * 3] = dark; col[f * 9 + k * 3 + 1] = dark; col[f * 9 + k * 3 + 2] = dark; }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  const ball = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, flatShading: true }));
  ball.castShadow = true; ballGroup.add(ball); ballGroup.userData.mesh = ball;
}
const ballQ = new THREE.Quaternion();

// controlled-player marker
const ring = mk(new THREE.RingGeometry(0.62, 0.78, 40), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }), 0, 0.03, 0);
ring.rotation.x = -Math.PI / 2; scene.add(ring);
const arrow = mk(new THREE.ConeGeometry(0.22, 0.45, 4), new THREE.MeshBasicMaterial({ color: 0xffd23f }), 0, 2.5, 0); arrow.rotation.x = Math.PI; scene.add(arrow);

// ---------------- players ----------------
let gltf = null, sim = null, models = [];
const KIT = [{ body: 0x1f5fff, gk: 0xffc300 }, { body: 0xe5322d, gk: 0x20c997 }];
function buildPlayers() {
  for (const m of models) scene.remove(m.root);
  models = [];
  for (const p of sim.players) {
    const root = new THREE.Group(); scene.add(root);
    const inner = SkeletonUtils.clone(gltf.scene);
    const kit = kitFor(p);
    inner.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.frustumCulled = false;
        o.material = o.material.clone();
        const n = (o.material.name || '').toLowerCase();
        if (n.includes('joints')) { o.material.color.set(kit.shorts); o.material.roughness = 0.8; }
        else applyKit(o.material, kit);
      }
    });
    inner.scale.setScalar(MODEL_SCALE); root.add(inner);
    const mixer = new THREE.AnimationMixer(inner);
    const act = {};
    for (const c of gltf.animations) { const a = mixer.clipAction(c); act[c.name] = a; a.play(); a.weight = 0; }
    act.idle.weight = 1;
    const bones = {}; inner.traverse((o) => { if (o.isBone) bones[o.name.replace('mixamorig:', '')] = o; });
    models.push({ p, root, inner, mixer, act, bones, ph: Math.random() * 3, tilt: 0 });
  }
}

const SKINS = [0xf1c8a0, 0xd9a07a, 0xb97a52, 0x8a5636, 0x5e3a24];
const HAIRS = [0x1a1410, 0x2b1d12, 0x4a3320, 0x0d0d0d, 0x8a6a3a];
function kitFor(p) {
  const T = [
    { jersey: 0x1c5cff, trim: 0xffffff, shorts: 0xf4f6fa, socks: 0x1c5cff, gkJ: 0xffc300, gkS: 0x1a1f2b },
    { jersey: 0xe5322d, trim: 0xffffff, shorts: 0x20242e, socks: 0xe5322d, gkJ: 0x20c997, gkS: 0x1a1f2b },
  ][p.team];
  const gk = p.role === 'GK';
  return { jersey: gk ? T.gkJ : T.jersey, trim: T.trim, shorts: gk ? T.gkS : T.shorts, socks: gk ? T.gkJ : T.socks, skin: SKINS[(p.id * 7 + 3) % SKINS.length], hair: HAIRS[(p.id * 3 + 1) % HAIRS.length] };
}
function applyKit(mat, kit) {
  mat.roughness = 0.62; mat.metalness = 0.0; mat.color.set(0xffffff);
  mat.onBeforeCompile = (sh) => {
    const u = (c) => ({ value: new THREE.Color(c) });
    sh.uniforms.uJ = u(kit.jersey); sh.uniforms.uT = u(kit.trim); sh.uniforms.uSh = u(kit.shorts); sh.uniforms.uSo = u(kit.socks); sh.uniforms.uSk = u(kit.skin); sh.uniforms.uHa = u(kit.hair);
    sh.vertexShader = 'varying vec3 vLP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vLP = position;');
    sh.fragmentShader = 'varying vec3 vLP; uniform vec3 uJ,uT,uSh,uSo,uSk,uHa;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        float y = vLP.y, ax = abs(vLP.x);
        vec3 c = uJ;
        if (y > 1.52) { c = y > 1.68 || (y > 1.6 && vLP.z < -0.02) ? uHa : uSk; }
        else if (y > 1.43 && ax < 0.12) { c = (y > 1.47) ? uSk : uT; }
        else if (ax > 0.2 && y > 1.0 && y < 1.5) {
          if (ax > 0.52) c = uSk; else if (ax > 0.46) c = uT; else c = uJ;
        } else if (y > 0.98) { c = (y < 1.03) ? uT : uJ; }
        else if (y > 0.64) { c = uSh; if (y < 0.67) c = uT; }
        else if (y > 0.11) { c = uSo; if (y > 0.5 && y < 0.55) c = uT; }
        else { c = vec3(0.07); }
        diffuseColor.rgb = c;
      }`);
  };
  mat.customProgramCacheKey = () => 'kit';
  mat.needsUpdate = true;
}
let MODEL_SCALE = 1;
const KS = -1; // kick swing sign (verified visually)
function animatePlayer(m, dt) {
  const p = m.p;
  const sp = Math.hypot(p.vx, p.vz);
  const celebrating = sim.phase === 'goal' && !rp.on;
  let wi = 0, ww = 0, wr = 0, wa = 0, ws = 0;
  if (celebrating) { if (p.team === sim.lastScorer) wa = 1; else ws = 1; }
  else if (sp < 0.35) wi = 1;
  else if (sp < 2.6) { ww = 1; if (sp < 0.9) { wi = 1 - (sp - 0.35) / 0.55; ww = 1 - wi; } }
  else { wr = 1; if (sp < 3.6) { ww = 1 - (sp - 2.6); wr = 1 - ww; } }
  const A = m.act, k = Math.min(1, dt * 10);
  const lerp = (a, t) => (a.weight += (t - a.weight) * k);
  lerp(A.idle, wi); lerp(A.walk, ww); lerp(A.run, wr); lerp(A.agree, wa); lerp(A.sad_pose, ws);
  A.walk.timeScale = Math.max(0.5, sp / 1.65); A.run.timeScale = Math.min(1.7, Math.max(0.7, sp / 5.0));
  m.mixer.update(dt);
  // root transform
  m.root.position.set(p.x, 0, p.z);
  const targetYaw = Math.atan2(p.fx, p.fz);
  m.root.rotation.y = targetYaw;
  // lean into acceleration / slide tilt
  m.inner.rotation.set(0, 0, 0); m.inner.position.set(0, 0, 0);
  const tilt = p.tilt || 0;
  if (p.act && p.act.type === 'slide') { m.inner.rotation.x = -1.25 * tilt; m.inner.position.y = 0.55 * tilt; m.inner.position.z = -0.1; }
  else if (p.act && p.act.type === 'dive') { m.inner.rotation.z = -p.act.dir * 1.35 * tilt * (p.fz >= 0 ? 1 : -1) * (p.team === 0 ? -1 : -1) * -1; m.inner.position.y = 0.7 * tilt; }
  else { const lean = Math.min(0.3, sp * 0.032); m.inner.rotation.x = lean; m.inner.rotation.z = THREE.MathUtils.clamp(-(p.turnRate || 0) * 0.045 * Math.min(1, sp / 5), -0.35, 0.35); }
  // procedural kick / touch overlay on right leg, left arm counter-swing
  const rl = m.bones.RightUpLeg, rk = m.bones.RightLeg, sine = m.bones.Spine;
  let kick = 0, back = 0;
  if (p.act && p.act.type === 'kick') {
    const t = p.act.t;
    if (t < 0.1) back = t / 0.1; else if (t < 0.2) { back = 1 - (t - 0.1) / 0.1 * 1.0; kick = (t - 0.1) / 0.1; back = 1 - kick; } else if (t < 0.42) { kick = 1 - (t - 0.2) / 0.22; }
  } else if (p.act && (p.act.type === 'tackle')) { const t = p.act.t; kick = Math.sin(Math.min(1, t / 0.3) * Math.PI) * 0.9; }
  else if (p.anim.touch > 0) { kick = Math.sin((1 - p.anim.touch) * Math.PI) * 0.35; }
  if (rl) { rl.rotation.x += KS * (kick * 1.15 - back * 0.7); }
  if (rk) { rk.rotation.x += -KS * (back * 1.0) - KS * 0 + (kick > 0 ? 0 : 0); }
  if (sine && (kick || back)) sine.rotation.x += -0.15 * kick + 0.1 * back;
  // GK hold: nothing special
}

// ---------------- audio ----------------
let ac = null, crowdGain = null, noiseBuf = null, master = null;
function initAudio() {
  if (ac || !settings.snd) return;
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = 0.7; master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 650; bp.Q.value = 0.5;
    crowdGain = ac.createGain(); crowdGain.gain.value = 0.05; src.connect(bp); bp.connect(crowdGain); crowdGain.connect(master); src.start();
  } catch (e) { ac = null; }
}
function noise(dur, freq, vol, type = 'lowpass') {
  if (!ac || !settings.snd) return; const s = ac.createBufferSource(); s.buffer = noiseBuf; const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; const g = ac.createGain(); const t = ac.currentTime;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random()); s.stop(t + dur);
}
function tone(freq, dur, vol, type = 'sine', slide = 0) {
  if (!ac || !settings.snd) return; const o = ac.createOscillator(); o.type = type; const g = ac.createGain(); const t = ac.currentTime;
  o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g); g.connect(master); o.start(t); o.stop(t + dur);
}
function whistle(long) {
  if (!ac || !settings.snd) return; const o = ac.createOscillator(), l = ac.createOscillator(), lg = ac.createGain(), g = ac.createGain(); const t = ac.currentTime;
  o.type = 'sine'; o.frequency.value = 2900; l.frequency.value = 38; lg.gain.value = 60; l.connect(lg); lg.connect(o.frequency);
  const d = long ? 1.1 : 0.45; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.03); g.gain.setValueAtTime(0.18, t + d - 0.05); g.gain.exponentialRampToValueAtTime(0.001, t + d);
  o.connect(g); g.connect(master); o.start(t); l.start(t); o.stop(t + d); l.stop(t + d);
}
let excite = 0;
function handleEvent(e) {
  switch (e.type) {
    case 'kick': { const v = Math.min(1, e.speed / 30); noise(0.09, 900 + v * 1400, 0.25 + v * 0.35); tone(110 + v * 40, 0.1, 0.35 * (0.4 + v), 'sine', -50); if (e.kind === 'shoot') excite = Math.max(excite, 0.45); break; }
    case 'shot': stats.shots[e.team]++; break;
    case 'touch': noise(0.04, 600, 0.07); break;
    case 'trap': noise(0.05, 500, 0.1); break;
    case 'bounce': tone(120, 0.12, Math.min(0.3, e.v * 0.03), 'sine', -40); break;
    case 'board': noise(0.08, 300, Math.min(0.25, e.v * 0.04)); break;
    case 'post': tone(820, 0.5, 0.25, 'triangle'); tone(1230, 0.4, 0.12, 'triangle'); noise(0.1, 3000, 0.2, 'highpass'); excite = 1; shake = 0.4; break;
    case 'swish': noise(0.18, 1500, 0.07, 'bandpass'); break;
    case 'tackle': noise(0.12, 500, 0.3); tone(90, 0.15, 0.3, 'sine', -30); excite = Math.max(excite, 0.6); break;
    case 'save': noise(0.1, 1000, 0.3); excite = Math.max(excite, 0.8); break;
    case 'whistle': whistle(false); break;
    case 'end': whistle(true); break;
    case 'goal': whistle(true); excite = 2.5; onGoal(e); break;
  }
}
let shake = 0;

// ---------------- UI ----------------
const stats = { shots: [0, 0] };
let bannerT = 0;
function showBanner(txt, ms = 2200) { const b = $('banner'); b.textContent = txt; b.classList.add('show'); clearTimeout(bannerT); bannerT = setTimeout(() => b.classList.remove('show'), ms); }
const confetti = (() => {
  const N = 400, g = new THREE.BufferGeometry(), pos = new Float32Array(N * 3), col = new Float32Array(N * 3), vel = [];
  const cs = [0xffd23f, 0xffffff, 0x4d86ff, 0xff5a54, 0x3ddc84];
  for (let i = 0; i < N; i++) { const c = new THREE.Color(cs[i % 5]); col.set([c.r, c.g, c.b], i * 3); pos[i * 3 + 1] = -50; vel.push([0, 0, 0]); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.28, vertexColors: true })); pts.frustumCulled = false; scene.add(pts);
  return { pts, pos, vel, N, t: 0,
    burst(x, z) { this.t = 4; for (let i = 0; i < N; i++) { pos[i*3]=x+(Math.random()-0.5)*4; pos[i*3+1]=2+Math.random()*3; pos[i*3+2]=z+(Math.random()-0.5)*4; vel[i]=[(Math.random()-0.5)*9,5+Math.random()*7,(Math.random()-0.5)*9]; } },
    update(dt) { if (this.t <= 0) return; this.t -= dt; for (let i = 0; i < N; i++) { const v = vel[i]; v[1] -= 9 * dt; pos[i*3]+=v[0]*dt; pos[i*3+1]=Math.max(0.05,pos[i*3+1]+v[1]*dt); pos[i*3+2]+=v[2]*dt; if (pos[i*3+1]<=0.05){v[0]*=0.9;v[2]*=0.9;v[1]=0;} } g.attributes.position.needsUpdate = true; if (this.t <= 0) { for (let i = 0; i < N; i++) pos[i*3+1] = -50; g.attributes.position.needsUpdate = true; } } };
})();
function onGoal(e) { const w = sim.ball.last; confetti.burst(w ? w.x : sim.ball.x, w ? w.z : 0); showBanner(e.team === 0 ? 'GOAL!' : 'GOAL... THEY SCORE', 2800); }
function fmt(t) { t = Math.ceil(t); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }
function updateHUD() {
  $('s0').textContent = sim.score[0]; $('s1').textContent = sim.score[1]; $('clock').textContent = fmt(sim.time);
  const pw = $('power'); if (sim.input.shootHeld) { pw.classList.add('on'); $('powerfill').style.width = Math.min(100, (sim.input.charge / 0.85) * 100) + '%'; } else pw.classList.remove('on');
  // radar
  const r = $('radar'), g = r.getContext('2d'), w = r.width, h = r.height;
  g.clearRect(0, 0, w, h); g.strokeStyle = '#ffffff55'; g.lineWidth = 1; g.strokeRect(4, 4, w - 8, h - 8); g.beginPath(); g.moveTo(w / 2, 4); g.lineTo(w / 2, h - 4); g.stroke();
  const X = (x) => 4 + ((x + C.L / 2) / C.L) * (w - 8), Z = (z) => 4 + ((z + C.W / 2) / C.W) * (h - 8);
  for (const p of sim.players) { g.fillStyle = p.team === 0 ? '#4d86ff' : '#ff5a54'; g.beginPath(); g.arc(X(p.x), Z(p.z), p === sim.ctrl ? 5 : 3.2, 0, 7); g.fill(); if (p === sim.ctrl) { g.strokeStyle = '#ffd23f'; g.lineWidth = 2; g.stroke(); } }
  g.fillStyle = '#fff'; g.beginPath(); g.arc(X(sim.ball.x), Z(sim.ball.z), 3, 0, 7); g.fill();
}
function segInit(id, key, cast) {
  const el = $(id);
  const set = () => el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', cast(b.dataset.v) === settings[key]));
  el.querySelectorAll('button').forEach((b) => (b.onclick = () => { settings[key] = cast(b.dataset.v); saveSettings(); set(); if (key === 'snd' && settings.snd) initAudio(); }));
  set();
}
segInit('optTime', 'time', Number); segInit('optDiff', 'diff', Number); segInit('optCam', 'cam', Number); segInit('optSnd', 'snd', Number);

// ---------------- game flow ----------------
let mode = 'loading'; // menu | play | pause | end
function show(id, on) { $(id).classList.toggle('hidden', !on); }
function startMatch() {
  initAudio(); if (ac && ac.state === 'suspended') ac.resume();
  sim = new Sim({ difficulty: settings.diff, seconds: settings.time, humanTeam: 0 });
  stats.shots = [0, 0];
  buildPlayers(); camX = 0;
  show('menu', false); show('end', false); show('pause', false); show('hud', true); show('touch', isTouch);
  mode = 'play'; $('hint').textContent = isTouch ? '' : 'WASD move · Shift sprint · Space shoot · E pass · Q lob · X tackle · Tab switch';
  showBanner('KICK OFF', 1400);
}
function toMenu() { mode = 'menu'; show('menu', true); show('hud', false); show('touch', false); show('end', false); show('pause', false); }
function pause(on) { if (mode !== 'play' && mode !== 'pause') return; mode = on ? 'pause' : 'play'; show('pause', on); }
function endMatch() {
  mode = 'end'; const [a, b] = sim.score;
  $('endTitle').textContent = a > b ? 'YOU WIN!' : a < b ? 'YOU LOSE' : 'DRAW';
  $('endScore').textContent = `${a} - ${b}`;
  const tp = sim.poss[0] + sim.poss[1] || 1;
  $('endStats').innerHTML = `<tr><td>Shots</td><td>${stats.shots[0]} - ${stats.shots[1]}</td></tr><tr><td>Possession</td><td>${Math.round((sim.poss[0] / tp) * 100)}% - ${Math.round((sim.poss[1] / tp) * 100)}%</td></tr>`;
  setTimeout(() => { if (mode === 'end') show('end', true); }, 1200);
}
$('bPlay').onclick = startMatch; $('bAgain').onclick = startMatch;
$('bCtl').onclick = () => $('ctlPanel').classList.toggle('hidden');
$('bResume').onclick = () => pause(false); $('bRestart').onclick = startMatch; $('bQuit').onclick = toMenu; $('bMenu').onclick = toMenu;
$('bPause').onclick = () => pause(true);
$('bMute').onclick = () => { settings.snd = settings.snd ? 0 : 1; saveSettings(); if (settings.snd) initAudio(); if (master) master.gain.value = settings.snd ? 0.7 : 0; };
$('bCam').onclick = () => { settings.cam = 1 - settings.cam; saveSettings(); };

// ---------------- input ----------------
const keys = new Set();
function readKeys() {
  let mx = 0, mz = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1; if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz -= 1; if (keys.has('KeyS') || keys.has('ArrowDown')) mz += 1;
  const l = Math.hypot(mx, mz); if (l > 0) { mx /= l; mz /= l; }
  return [mx, mz];
}
addEventListener('keydown', (e) => {
  if (e.repeat) return; if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  keys.add(e.code); initAudio();
  if (mode === 'menu' && (e.code === 'Enter')) startMatch();
  if (mode === 'end' && e.code === 'Enter') startMatch();
  if (e.code === 'KeyP' || e.code === 'Escape') { if (mode === 'play') pause(true); else if (mode === 'pause') pause(false); }
  if (mode !== 'play') return;
  if (e.code === 'Space') sim.shootDown(); if (e.code === 'KeyE') sim.pass(); if (e.code === 'KeyQ') sim.lob();
  if (e.code === 'KeyX' || e.code === 'KeyC') sim.tackle(); if (e.code === 'Tab' || e.code === 'KeyR') sim.switchPlayer();
  if (e.code === 'KeyV') settings.cam = 1 - settings.cam; if (e.code === 'KeyM') $('bMute').onclick();
});
addEventListener('keyup', (e) => { keys.delete(e.code); if (mode === 'play' && e.code === 'Space') sim.shootUp(); });
addEventListener('blur', () => { keys.clear(); if (mode === 'play' && !DEBUG) pause(true); });
// touch
const touchState = { mx: 0, mz: 0, sprint: false };
{
  const st = $('stick'), kn = $('knob'); let id = null, cx = 0, cy = 0;
  const mv = (t) => { let dx = t.clientX - cx, dy = t.clientY - cy; const l = Math.hypot(dx, dy), R = 55; if (l > R) { dx = (dx / l) * R; dy = (dy / l) * R; } kn.style.transform = `translate(${dx}px,${dy}px)`; touchState.mx = dx / R; touchState.mz = dy / R; };
  st.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; id = t.identifier; const r = st.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; mv(t); initAudio(); }, { passive: false });
  st.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === id) mv(t); }, { passive: false });
  const end = (e) => { for (const t of e.changedTouches) if (t.identifier === id) { id = null; kn.style.transform = ''; touchState.mx = touchState.mz = 0; } };
  st.addEventListener('touchend', end); st.addEventListener('touchcancel', end);
  document.querySelectorAll('#tb button').forEach((b) => {
    const a = b.dataset.a;
    b.addEventListener('touchstart', (e) => { e.preventDefault(); b.classList.add('dn'); if (mode !== 'play') return; if (a === 'shoot') sim.shootDown(); else if (a === 'pass') sim.pass(); else if (a === 'lob') sim.lob(); else if (a === 'tackle') sim.tackle(); else if (a === 'switch') sim.switchPlayer(); else if (a === 'sprint') touchState.sprint = true; }, { passive: false });
    const up = (e) => { e.preventDefault(); b.classList.remove('dn'); if (mode !== 'play') return; if (a === 'shoot') sim.shootUp(); if (a === 'sprint') touchState.sprint = false; };
    b.addEventListener('touchend', up, { passive: false }); b.addEventListener('touchcancel', up, { passive: false });
  });
}

// ---------------- camera ----------------
let camX = 0, camZ = 0, camH = 24, camD = 34;
const camTarget = new THREE.Vector3();
function updateCamera(dt) {
  const b = sim.ball, c = sim.ctrl;
  let tx, tz, h, d;
  if (settings.cam === 0) {
    tx = THREE.MathUtils.clamp(b.x * 0.92 + (b.vx || 0) * 0.45, -26, 26); tz = b.z * 0.2;
    const sp = Math.hypot(b.vx, b.vz);
    h = 17 + Math.min(3, sp * 0.1); d = 25 + Math.min(4, sp * 0.12);
  } else {
    const f = c || { x: 0, z: 0, vx: 0, vz: 0 };
    tx = THREE.MathUtils.clamp(f.x * 0.5 + b.x * 0.5 + f.vx * 0.5, -28, 28); tz = (f.z * 0.3 + b.z * 0.2);
    h = 12; d = 17;
  }
  if (rp.on) { tx = sim.ball.x; tz = sim.ball.z * 0.5; h = 9; d = 16; }
  else if (sim.phase === 'goal') {
    const w = sim.ball.last && sim.ball.last.team === sim.lastScorer ? sim.ball.last : null;
    tx = w ? w.x : sim.ball.x; tz = w ? w.z * 0.6 : 0; h = 7; d = 12;
  }
  const k = 1 - Math.exp(-dt * (sim.phase === 'goal' ? 2.2 : 3.2));
  camX += (tx - camX) * k; camZ += (tz - camZ) * k; camH += (h - camH) * k; camD += (d - camD) * k;
  camera.position.set(camX, camH, camZ + camD);
  if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake * 0.5; camera.position.y += (Math.random() - 0.5) * shake * 0.5; shake -= dt * 1.5; }
  camTarget.set(camX, 0.5, camZ * 0.9 - 1.5);
  camera.lookAt(camTarget);
  // keep the shadow frustum around the action
  sun.position.set(camX - 20, 55, 30); sun.target.position.set(camX, 0, 0); sun.target.updateMatrixWorld();
}

// ---------------- main loop ----------------
const sm = { x: 0, z: 0 };
const rec = []; let recT = 0; const rp = { on: false, done: false, t: 0, stash: null };
const snapP = (p) => { const o = Object.assign({}, p); if (p.act) o.act = Object.assign({}, p.act); if (p.anim) o.anim = Object.assign({}, p.anim); return o; };
function recordFrame(dt) { recT += dt; rec.push({ t: recT, ball: Object.assign({}, sim.ball), ps: sim.players.map(snapP) }); while (rec.length && recT - rec[0].t > 4.2) rec.shift(); }
function startReplay() { rp.on = true; rp.done = true; rp.t = rec.length ? rec[0].t : 0; rp.stash = { ball: Object.assign({}, sim.ball), ps: sim.players.map(snapP) }; $('banner').textContent = 'REPLAY'; $('banner').classList.add('show'); }
function applySnap(sn) { Object.assign(sim.ball, sn.ball); sim.players.forEach((p, i) => Object.assign(p, sn.ps[i])); }
function stepReplay(dt) {
  rp.t += dt * 0.65;
  if (!rec.length || rp.t >= rec[rec.length - 1].t) { applySnap(rp.stash); rp.on = false; $('banner').classList.remove('show'); return; }
  let i = rec.findIndex((r) => r.t >= rp.t); if (i < 0) i = rec.length - 1; applySnap(rec[i]);
}
let last = performance.now(), fpsT = 0, fpsN = 0;
function frame(now, man) {
  if (!man) requestAnimationFrame(frame);
  if (window.__manual && !man) return;
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (sim && (mode === 'play' || mode === 'end' || mode === 'menu' || mode === 'pause')) {
    if (mode === 'play') {
      let [mx, mz] = readKeys();
      if (isTouch && (touchState.mx || touchState.mz)) { mx = touchState.mx; mz = touchState.mz; }
      sm.x += (mx - sm.x) * Math.min(1, dt * 11); sm.z += (mz - sm.z) * Math.min(1, dt * 11); if (Math.abs(sm.x) < 0.02 && mx === 0) sm.x = 0; if (Math.abs(sm.z) < 0.02 && mz === 0) sm.z = 0; mx = sm.x; mz = sm.z;
      sim.setInput(mx, mz, keys.has('ShiftLeft') || keys.has('ShiftRight') || touchState.sprint);
      if (sim.phase === 'ready') rec.length = 0;
      if (sim.phase === 'play' && !rp.on) { rp.done = false; recordFrame(dt); }
      if (sim.phase === 'goal' && !rp.done && !rp.on && sim.phaseT < 1.8 && rec.length > 30) startReplay();
      if (rp.on) stepReplay(dt); else sim.step(dt);
      for (const e of sim.events) handleEvent(e); sim.events.length = 0;
      if (sim.phase === 'end' && mode === 'play') endMatch();
      updateHUD();
    } else if (mode === 'menu') { sim.step(dt * 0.0); }
    // render sync
    const b = sim.ball;
    ballGroup.position.set(b.x, b.y, b.z);
    const sp = Math.hypot(b.vx, b.vz, b.vy);
    if (sp > 0.05 && mode !== 'pause') {
      const ax = new THREE.Vector3(b.vz, 0, -b.vx).normalize(); // roll axis
      if (b.wy) ax.add(new THREE.Vector3(0, Math.sign(b.wy), 0).multiplyScalar(0.5)).normalize();
      ballQ.setFromAxisAngle(ax, (Math.hypot(b.vx, b.vz) * dt) / C.BR + Math.abs(b.wy) * dt * 0.3);
      ballGroup.userData.mesh.quaternion.premultiply(ballQ);
    }
    const pdt = mode === 'pause' ? 0 : dt;
    for (const m of models) animatePlayer(m, pdt);
    if (sim.ctrl) {
      ring.visible = arrow.visible = true;
      ring.position.set(sim.ctrl.x, 0.03, sim.ctrl.z);
      arrow.position.set(sim.ctrl.x, 2.55 + Math.sin(now / 160) * 0.12, sim.ctrl.z); arrow.rotation.y = now / 400;
    } else ring.visible = arrow.visible = false;
    confetti.update(dt);
  updateCamera(dt);
    if (crowdGain) { excite = Math.max(0, excite - dt * 0.35); const nearGoal = Math.max(0, 1 - (C.L / 2 - Math.abs(sim.ball.x)) / 18); crowdGain.gain.value += (0.04 + 0.05 * nearGoal + 0.14 * Math.min(1, excite) - crowdGain.gain.value) * 0.05; }
  }
  if (!(man && window.__skip)) renderer.render(scene, camera);
  fpsN++; fpsT += dt; if (fpsT > 1) { if (DEBUG) window.__fps = fpsN / fpsT; fpsN = 0; fpsT = 0; }
}

// ---------------- boot ----------------
new GLTFLoader().load('https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/Xbot.glb', (g) => {
  gltf = g;
  const box = new THREE.Box3().setFromObject(g.scene); const hgt = box.max.y - box.min.y; MODEL_SCALE = 1.78 / hgt;
  $('lbar').style.width = '100%';
  sim = new Sim({ difficulty: settings.diff, seconds: settings.time, humanTeam: 0 });
  buildPlayers();
  $('loading').classList.add('hidden');
  if (qs.has('autostart')) startMatch(); else toMenu();
  window.__game = { frame, advance(sec){ const n=Math.round(sec*60); for(let i=0;i<n;i++){ sim.step(1/60); for(const e of sim.events){ if(e.type==='goal'||e.type==='shot') handleEvent(e);} sim.events.length=0;} }, get sim() { return sim; }, startMatch, THREE, camera, renderer, models: () => models, setCam: (v) => (settings.cam = v), keys };
  requestAnimationFrame(frame);
}, (e) => { if (e.total) $('lbar').style.width = (e.loaded / e.total) * 90 + '%'; }, (err) => { $('ltxt').textContent = 'Failed to load: ' + err; });
