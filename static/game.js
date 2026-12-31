import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt/meshopt_decoder.module.js';
import { deviceQuaternion, headingOf, toGame } from './orientation.js';
import { camera as cam, toggleCamera, recenterCamera } from './camera.js';

// XR world is y-up; orientation.js expects z-up "earth" axes
const XR_TO_EARTH = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d1017);
scene.fog = new THREE.Fog(0x0d1017, 6, 18);

// fixed camera
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 50);
camera.position.set(0, 0.8, 2.3);
camera.lookAt(0, 0.15, -0.3);

scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x202028, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.position.set(2, 4, 3);
sun.castShadow = true;
scene.add(sun);

const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 64),
  new THREE.MeshStandardMaterial({ color: 0x1b2130, roughness: 1 }));
floor.rotation.x = -Math.PI / 2;
floor.position.y = -1.3;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(24, 48, 0x2f3a55, 0x252e44);
grid.position.y = -1.299;
scene.add(grid);

// hand = grip point. Its position is what later adds up/down/forward/back.
const HOME = new THREE.Vector3(0, -0.1, 0);
const hand = new THREE.Group();
hand.position.copy(HOME);
scene.add(hand);

// ---- placeholder sword (grip at origin, blade along +Y) ----
function placeholderSword() {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0xd8dee9, metalness: 0.7, roughness: 0.3 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd4a63a, metalness: 0.6, roughness: 0.4 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x4a2e1f, roughness: 0.9 });
  const add = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; g.add(m); return m; };
  add(new THREE.BoxGeometry(0.09, 0.9, 0.022), metal, 0.56);
  add(new THREE.ConeGeometry(0.0636, 0.14, 4).rotateY(Math.PI / 4).scale(1, 1, 0.245), metal, 1.08);
  add(new THREE.BoxGeometry(0.34, 0.045, 0.06), gold, 0.09);
  add(new THREE.CylinderGeometry(0.032, 0.032, 0.2, 16), leather, -0.03);
  add(new THREE.SphereGeometry(0.047, 16, 12), gold, -0.15);
  return g;
}

let sword = placeholderSword();
const shadows = o => o.traverse(c => { if (c.isMesh) c.castShadow = true; });
shadows(sword);
hand.add(sword);

// ---- optional Meshy model: static/models/sword.glb ----
const store = {
  get(k) { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
};
let flip = store.get('flip'), roll = store.get('roll');
let modelRoot = null;

// Puts any sword model in the expected pose: longest side -> Y, thinnest -> Z,
// length 1.3, grip point at the origin.
function fitModel(obj) {
  const box = new THREE.Box3().setFromObject(obj, true);
  const size = box.getSize(new THREE.Vector3()).toArray();
  const center = box.getCenter(new THREE.Vector3());
  const order = [0, 1, 2].sort((i, j) => size[j] - size[i]);   // long, mid, thin
  const axis = i => new THREE.Vector3().setComponent(i, 1);
  const y = axis(order[0]), z = axis(order[2]);
  const x = new THREE.Vector3().crossVectors(y, z);
  const basis = new THREE.Matrix4().makeBasis(x, y, z).invert();

  obj.position.sub(center);
  const aligned = new THREE.Group();
  aligned.quaternion.setFromRotationMatrix(basis);
  aligned.add(obj);

  const turned = new THREE.Group();     // user corrections (F and R keys)
  turned.rotation.set(flip ? Math.PI : 0, 0, 0);
  turned.add(aligned);
  const rolled = new THREE.Group();
  rolled.rotation.y = roll * Math.PI / 2;
  rolled.add(turned);

  const length = 1.3;
  rolled.scale.setScalar(length / size[order[0]]);
  rolled.position.y = length * (0.5 - 0.13);     // grip is 13% from the handle end
  const wrapper = new THREE.Group();
  wrapper.add(rolled);
  return wrapper;
}

function showModel() {
  if (!modelRoot) return;
  hand.remove(sword);
  sword = fitModel(modelRoot.clone(true));
  shadows(sword);
  hand.add(sword);
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

// drag a .glb file onto the page to use it as the sword
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (!file) return;
  const label = document.getElementById('model');
  try {
    const gltf = await loader.parseAsync(await file.arrayBuffer(), '');
    modelRoot = gltf.scene;
    showModel();
    label.textContent = 'مدل: ' + file.name;
  } catch (err) {
    console.error(err);
    label.textContent = 'این فایل باز نشد؛ فایل GLB بدون فشرده‌سازی Draco بده';
  }
});

loader.load('/static/models/sword.glb',
  gltf => { modelRoot = gltf.scene; showModel(); document.getElementById('model').textContent = 'مدل: sword.glb'; },
  undefined,
  () => { /* no model yet: keep the placeholder */ });

// ---- phone input ----
const raw = new THREE.Quaternion();
const target = toGame(deviceQuaternion(0, 0, 0), 0);
let heading = 0, needCalibration = true, armMotion = false, thrustOn = true;
// short push from the accelerometer; a spring always brings the sword back
const acc = new THREE.Vector3(), push = new THREE.Vector3(), speed = new THREE.Vector3();
let accTime = 0;
const status = t => document.getElementById('status').textContent = t;

// real position from the phone's AR tracking
let tracking = false, gain = 2;                     // gain: game units per real metre
const now3 = new THREE.Vector3(), zero = new THREE.Vector3(), offset = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function calibrate() {
  heading = headingOf(raw);
  toGame(raw, heading, target);
  zero.copy(now3);                                  // current hand position = centre
  recenterCamera();
}

function showXYZ(t) { document.getElementById('xyz').textContent = t; }

function connect() {
  const ws = new WebSocket(`wss://${location.host}/ws?role=game`);
  ws.onopen = () => status('منتظر گوشی…');
  ws.onclose = () => { status('سرور قطع است…'); setTimeout(connect, 1000); };
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'phone') {
      status(m.connected ? 'گوشی وصل شد' : 'گوشی قطع شد');
      if (m.connected) needCalibration = true;
      else tracking = false;
    } else if (m.type === 'pose' && m.q?.length === 4 && m.p?.length === 3 &&
               [...m.q, ...m.p].every(Number.isFinite)) {
      status('گوشی وصل شد · ردگیری x y z');
      raw.fromArray(m.q).premultiply(XR_TO_EARTH);
      now3.fromArray(m.p);
      if (!tracking || needCalibration) { calibrate(); tracking = true; needCalibration = false; }
      toGame(raw, heading, target);
      offset.copy(now3).sub(zero).applyAxisAngle(UP, -heading).multiplyScalar(gain);
      offset.x = THREE.MathUtils.clamp(offset.x, -1.8, 1.8);
      offset.y = THREE.MathUtils.clamp(offset.y, -1.0, 1.2);
      offset.z = THREE.MathUtils.clamp(offset.z, -2.0, 1.0);
      document.getElementById('xyz').textContent =
        `AR x ${offset.x.toFixed(2)}  y ${offset.y.toFixed(2)}  z ${offset.z.toFixed(2)}`;
    } else if (m.type === 'ori' && [m.a, m.b, m.g].every(Number.isFinite)) {
      if (tracking) { tracking = false; needCalibration = true; }
      if (!cam.on) showXYZ('x y z: برای حرکت، دکمه‌ی V (وب‌کم) را بزن');
      status('گوشی وصل شد');
      deviceQuaternion(m.a, m.b, m.g, raw);
      if (needCalibration) { calibrate(); needCalibration = false; }
      toGame(raw, heading, target);
      if (Array.isArray(m.acc) && m.acc.length === 3 && m.acc.every(Number.isFinite)) {
        acc.fromArray(m.acc).applyQuaternion(target);   // phone axes -> game axes
        accTime = performance.now();
      }
    } else if (m.type === 'calibrate') {
      calibrate();
    }
  };
}
connect();

addEventListener('keydown', e => {
  if (e.code === 'KeyC') calibrate();
  if (e.code === 'KeyV') toggleCamera(showXYZ);
  if (e.code === 'Equal' || e.code === 'NumpadAdd') gain = Math.min(gain + 0.5, 5);
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') gain = Math.max(gain - 0.5, 0.5);
  if (e.code === 'KeyF') { flip ^= 1; store.set('flip', flip); showModel(); }
  if (e.code === 'KeyR') { roll = (roll + 1) % 4; store.set('roll', roll); showModel(); }
  if (e.code === 'KeyM') armMotion = !armMotion;
  if (e.code === 'KeyP') thrustOn = !thrustOn;
});

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const base = HOME.clone(), wanted = new THREE.Vector3(), blade = new THREE.Vector3();
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  hand.quaternion.slerp(target, 1 - Math.exp(-30 * dt));     // light smoothing
  // "arm motion" (M): the hand follows where the blade points. Not real position.
  wanted.copy(HOME);
  if (armMotion) {
    blade.set(0, 1, 0).applyQuaternion(hand.quaternion);
    wanted.addScaledVector(blade, 0.45);
  }
  base.lerp(wanted, 1 - Math.exp(-15 * dt));

  // ignore sensor noise (< 1.2) and data that stopped arriving
  const live = thrustOn && performance.now() - accTime < 150 && acc.length() > 1.2;
  for (let left = dt; left > 0; left -= 0.01) {
    const h = Math.min(left, 0.01);
    speed.addScaledVector(push, -60 * h).multiplyScalar(Math.exp(-14 * h));
    if (live) speed.addScaledVector(acc, 3 * h);       // 3 = sensitivity
    push.addScaledVector(speed, h).clampLength(0, 0.7);
  }
  if (cam.on && cam.seen && !tracking) {            // webcam position
    push.set(0, 0, 0); speed.set(0, 0, 0); base.copy(HOME);
    wanted.copy(cam.offset).multiplyScalar(gain / 2).add(HOME);
    hand.position.lerp(wanted, 1 - Math.exp(-20 * dt));
  } else if (tracking) {                            // real position replaces the tricks
    push.set(0, 0, 0); speed.set(0, 0, 0); base.copy(HOME);
    wanted.copy(HOME).add(offset);
    hand.position.lerp(wanted, 1 - Math.exp(-25 * dt));
  } else {
    hand.position.copy(base).add(push);
  }
  renderer.render(scene, camera);
});
