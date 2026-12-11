import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createFace, FACES, OTHER_FACES, state, setFace, blink, rand, damp, easeOutBack } from './face.js';
import { GLYPH_CELL } from './glyphs.js';
import { createGlobe, createDisc, createCalculator } from './forms.js';

const SHUFFLE_TIME = 1.7;
const SHUFFLE_TURNS = 5;
const SURPRISE_CHANCE = 0.1; // odds a poke sets off the form's little surprise

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeInOutCubicSlope = (t) => (t < 0.5 ? 12 * t * t : 3 * Math.pow(-2 * t + 2, 2));
const clamp01 = (t) => Math.min(1, Math.max(0, t));

// ---------------------------------------------------------------------------
// Whoosh lines: elliptical streaks that whip around the bot while it spins.
// Drawn on a 2D canvas behind the WebGL one.
// ---------------------------------------------------------------------------
function createWhoosh(container) {
  const canvas = document.createElement('canvas');
  canvas.className = 'whoosh';
  container.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const streaks = Array.from({ length: 9 }, () => ({
    height: rand(-0.75, 0.75),
    spread: rand(0.22, 0.5),
    length: rand(0.9, 1.8),
    phase: rand(0, Math.PI * 2),
    width: rand(1.5, 3.5),
  }));
  let angle = 0;
  let drawn = false;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio, 2);
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  // center/radius are in container css px
  function draw(intensity, speed, dt, center, radius) {
    if (intensity <= 0.01) {
      if (drawn) ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawn = false;
      return;
    }
    if (!drawn) {
      // a fresh handful of sparkles each transition
      const count = 3 + Math.floor(Math.random() * 3);
      const picks = [...streaks].sort(() => Math.random() - 0.5).slice(0, count);
      for (const s of streaks) s.sparkle = picks.includes(s) ? { at: rand(0.05, 0.5), size: rand(16, 24) } : null;
    }
    drawn = true;
    angle += speed * dt;

    const scale = canvas.width / canvas.clientWidth;
    const offX = (canvas.clientWidth - container.clientWidth) / 2;
    const offY = (canvas.clientHeight - container.clientHeight) / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(center.x + offX, center.y + offY);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#fff';

    for (const s of streaks) {
      const cy = s.height * radius;
      const rx = radius * (Math.sqrt(1 - s.height * s.height) + s.spread);
      const ry = rx * 0.22;
      const start = angle + s.phase;
      const pieces = 8;
      for (let k = 0; k < pieces; k++) {
        const a0 = start - (s.length * k) / pieces;
        const a1 = start - (s.length * (k + 1)) / pieces;
        ctx.globalAlpha = intensity * (1 - k / pieces) * 0.9;
        ctx.lineWidth = s.width * (1 - k / (pieces * 1.5));
        ctx.beginPath();
        ctx.ellipse(0, cy, rx, ry, 0, a1, a0);
        ctx.stroke();
      }
      if (s.sparkle) {
        const a = start - s.length * s.sparkle.at;
        ctx.globalAlpha = Math.min(1, intensity * 1.5);
        ctx.font = `${s.sparkle.size}px serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✨', rx * Math.cos(a), cy + ry * Math.sin(a));
      }
    }
    ctx.restore();
  }

  return { draw };
}

// ---------------------------------------------------------------------------
// three.js scene
// ---------------------------------------------------------------------------
async function main() {
  const container = document.getElementById('bot');
  const shuffleButton = document.getElementById('shuffle');

  const face = await createFace();
  try {
    await document.fonts.load(`bold ${GLYPH_CELL}px "Comic Sans Mono"`);
  } catch {}

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);
  const whoosh = createWhoosh(container);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  camera.position.set(0, 0.2, 4.7);
  camera.lookAt(0, 0.08, 0);

  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-2.5, 3.5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 1.2);
  rim.position.set(3, 1, -3);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 0.35));

  // hop pivot sits at the bottom of the bot so squash keeps it grounded
  const pivot = new THREE.Group();
  pivot.position.y = -1;
  scene.add(pivot);
  const ball = new THREE.Group();
  ball.position.y = 1;
  pivot.add(ball);
  const spinner = new THREE.Group();
  ball.add(spinner);

  const forms = [createGlobe(face.texture), createDisc(face.texture), createCalculator(face.texture)];
  for (const form of forms) {
    form.group.visible = false;
    spinner.add(form.group);
  }
  let current = 0;
  forms[current].group.visible = true;

  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  const sc = shadowCanvas.getContext('2d');
  const grad = sc.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  sc.fillStyle = grad;
  sc.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 2.4),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.01;
  scene.add(shadow);

  function resize() {
    const { width, height } = container.getBoundingClientRect();
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  // look toward the pointer
  const pointer = { x: 0, y: 0 };
  window.addEventListener('pointermove', (e) => {
    const r = container.getBoundingClientRect();
    pointer.x = THREE.MathUtils.clamp((e.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2), -1, 1);
    pointer.y = THREE.MathUtils.clamp((e.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2), -1, 1);
  });

  const clock = new THREE.Clock();
  let shuffle = null;

  function startShuffle() {
    if (shuffle || forms[current].busy?.()) return;
    const from = forms[current];
    const toIndex = (current + 1) % forms.length;
    const to = forms[toIndex];
    from.glyphs.clear();
    to.group.visible = true;
    to.group.scale.setScalar(0);
    shuffle = { from, to, toIndex, start: clock.getElapsedTime() };
    shuffleButton.disabled = true;
  }
  shuffleButton.addEventListener('click', startShuffle);

  // poke the bot to change its face
  const raycaster = new THREE.Raycaster();
  container.addEventListener('pointerdown', (e) => {
    if (shuffle) return;
    const r = container.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const form = forms[current];
    if (form.busy?.()) return;
    if (raycaster.intersectObject(form.group, true).length) {
      const now = clock.getElapsedTime();
      if (form.surprise && Math.random() < SURPRISE_CHANCE) {
        form.surprise(now);
        return;
      }
      const choices = OTHER_FACES.filter((f) => f !== state.face);
      setFace(choices[Math.floor(Math.random() * choices.length)], now);
      state.revertAt = now + rand(1.8, 2.6);
      blink(now);
      form.poke?.(now);
    }
  });

  window.comicSnad = {
    faces: Object.keys(FACES),
    setFace: (name) => FACES[name] && setFace(name, clock.getElapsedTime()),
    blink: () => blink(clock.getElapsedTime()),
    shuffle: startShuffle,
    surprise: () => forms[current].surprise?.(clock.getElapsedTime()),
  };

  let last = 0;
  let hopPhase = 0;
  const rot = { x: 0, y: 0 };
  const center = new THREE.Vector3();
  const edge = new THREE.Vector3();

  renderer.setAnimationLoop(() => {
    const now = clock.getElapsedTime();
    const dt = Math.min(0.05, now - last);
    last = now;

    face.update(now, dt);

    // shuffle: spin up, swap forms at full speed, spin down facing front
    let whooshIntensity = 0;
    let spinSpeed = 0;
    if (shuffle) {
      const t = clamp01((now - shuffle.start) / SHUFFLE_TIME);
      spinner.rotation.y = easeInOutCubic(t) * SHUFFLE_TURNS * Math.PI * 2;
      spinSpeed = (easeInOutCubicSlope(t) * SHUFFLE_TURNS * Math.PI * 2) / SHUFFLE_TIME;
      whooshIntensity = clamp01(easeInOutCubicSlope(t) / 1.5) ** 0.7;

      const out = 1 - easeInOutCubic(clamp01((t - 0.28) / 0.22));
      shuffle.from.group.scale.set(out, out * (0.6 + 0.4 * out), out);
      const grow = t < 0.5 ? 0 : easeOutBack(clamp01((t - 0.5) / 0.35));
      shuffle.to.group.scale.setScalar(Math.max(0, grow));

      if (t >= 1) {
        spinner.rotation.y = 0;
        shuffle.from.group.visible = false;
        shuffle.from.group.scale.setScalar(1);
        shuffle.to.group.scale.setScalar(1);
        current = shuffle.toIndex;
        shuffle = null;
        state.hopKick = 1;
        shuffleButton.disabled = false;
        forms[current].onEnter?.(now);
      }
    }

    // bounce: a soft hop with squash on landing
    hopPhase += dt * (1.7 + state.hopKick * 0.8);
    const hop = Math.abs(Math.sin(hopPhase));
    const height = (0.045 + state.hopKick * 0.06) * Math.pow(hop, 0.8);
    const squash = Math.max(0, 1 - hop * 5) * (0.02 + state.hopKick * 0.015);
    pivot.position.y = -1 + height;
    pivot.scale.set(1 + squash * 0.6, 1 - squash, 1 + squash * 0.6);

    const shadowScale = 1 - height * 1.8;
    shadow.scale.set(shadowScale, shadowScale, 1);
    shadow.material.opacity = 0.35 + shadowScale * 0.4;

    // look at pointer + idle sway
    const targetY = pointer.x * 0.45 + Math.sin(now * 0.7) * 0.12;
    const targetX = pointer.y * 0.3 + Math.sin(now * 0.9 + 1) * 0.05;
    rot.x = damp(rot.x, targetX, 4, dt);
    rot.y = damp(rot.y, targetY, 4, dt);
    ball.rotation.set(rot.x, rot.y, Math.sin(now * 1.1) * 0.05);

    for (const form of forms) {
      if (form.group.visible) form.update?.(now, dt, rot);
    }

    scene.updateMatrixWorld();
    const rect = renderer.domElement.getBoundingClientRect();
    if (!shuffle) forms[current].glyphs.update(forms[current].group, camera, rect);

    ball.getWorldPosition(center).project(camera);
    edge.set(1, 0, 0).applyMatrix4(ball.matrixWorld).project(camera);
    const cx = ((center.x + 1) / 2) * rect.width;
    const cy = ((1 - center.y) / 2) * rect.height;
    whoosh.draw(whooshIntensity, spinSpeed, dt, { x: cx, y: cy }, Math.abs(((edge.x - center.x) / 2) * rect.width));

    renderer.render(scene, camera);
  });
}

main();
