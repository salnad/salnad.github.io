// The shapes the bot can take: a low-poly globe, a CD, and a graphing calculator.
// Each form is roughly radius 1 around its group's origin and returns
// { group, glyphs, update?(now, dt, tilt), onEnter?(now), poke?(now) }.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { FW, FH, damp, setFace, startDizzy, blink, state } from './face.js';
import { createGlyphLayer, GLYPH_CELL } from './glyphs.js';

const faceMaterial = (texture) =>
  new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -16,
  });

// ---------------------------------------------------------------------------
// Low-poly globe: a faceted white sphere with black globe-icon lines.
// ---------------------------------------------------------------------------
const GLOBE_W = 12; // facets around
const GLOBE_H = 6; // facets top to bottom
const GLOBE_LINE = 0.024;
const FACE_PHI = 1.5; // how much of the globe the face spans
const GLYPH_PHI = Math.PI * 1.4;

function globeVertex(i, j) {
  const phi = (i / GLOBE_W) * Math.PI * 2;
  const theta = (j / GLOBE_H) * Math.PI;
  return new THREE.Vector3(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
}

// The plane of every facet, so decals can be pressed flat onto the facets.
const globeFacets = [];
for (let j = 0; j < GLOBE_H; j++) {
  const row = [];
  for (let i = 0; i < GLOBE_W; i++) {
    const a = globeVertex(i, j);
    const b = globeVertex(i + 1, j);
    const c = globeVertex(i, j + 1);
    const d = globeVertex(i + 1, j + 1);
    const [p, q, r] = j === GLOBE_H - 1 ? [a, b, c] : [a, c, d];
    const n = new THREE.Vector3().subVectors(q, p).cross(new THREE.Vector3().subVectors(r, p)).normalize();
    const mid = new THREE.Vector3().add(a).add(b).add(c).add(d);
    if (n.dot(mid) < 0) n.negate();
    row.push({ n, d: n.dot(p) });
  }
  globeFacets.push(row);
}

function globeFacet(dir) {
  let phi = Math.atan2(dir.z, -dir.x);
  if (phi < 0) phi += Math.PI * 2;
  const theta = Math.acos(THREE.MathUtils.clamp(dir.y, -1, 1));
  const i = Math.min(GLOBE_W - 1, Math.floor((phi / (Math.PI * 2)) * GLOBE_W));
  const j = Math.min(GLOBE_H - 1, Math.floor((theta / Math.PI) * GLOBE_H));
  return globeFacets[j][i];
}

// Push a point (by direction from the center) onto the faceted surface.
function onGlobe(point, lift) {
  const dir = point.clone().normalize();
  const facet = globeFacet(dir);
  return dir.multiplyScalar(facet.d / facet.n.dot(dir) + lift);
}

function pressOntoGlobe(geometry, lift) {
  const pos = geometry.attributes.position;
  const v = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) {
    v.fromBufferAttribute(pos, k);
    pos.setXYZ(k, ...onGlobe(v, lift).toArray());
  }
  geometry.computeVertexNormals();
  return geometry;
}

function tubeBetween(a, b, radius) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const geo = new THREE.CylinderGeometry(radius, radius, dir.length(), 8, 1, true);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
    new THREE.Vector3(1, 1, 1),
  );
  return geo.applyMatrix4(m);
}

export function createGlobe(faceTexture) {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.SphereGeometry(1, GLOBE_W, GLOBE_H),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, flatShading: true }),
  );
  group.add(body);

  // Meridians every 60° (none down the front, where the face is) and two
  // parallels at ±30°, all running along facet edges.
  const parts = [];
  const joints = new Set();
  const addLine = (i0, j0, i1, j1) => {
    parts.push(tubeBetween(globeVertex(i0, j0), globeVertex(i1, j1), GLOBE_LINE));
    joints.add(`${i0 % GLOBE_W},${j0}`);
    joints.add(`${i1 % GLOBE_W},${j1}`);
  };
  for (let i = 0; i < GLOBE_W; i += 2) {
    for (let j = 0; j < GLOBE_H; j++) addLine(i, j, i, j + 1);
  }
  for (const j of [2, 4]) {
    for (let i = 0; i < GLOBE_W; i++) addLine(i, j, i + 1, j);
  }
  for (const key of joints) {
    const [i, j] = key.split(',').map(Number);
    const p = globeVertex(i, j);
    parts.push(new THREE.SphereGeometry(GLOBE_LINE, 8, 6).translate(p.x, p.y, p.z));
  }
  const lines = new THREE.Mesh(
    mergeGeometries(parts.map((g) => g.toNonIndexed())),
    new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.6 }),
  );
  group.add(lines);

  const faceTheta = (FACE_PHI * FH) / FW;
  const face = new THREE.Mesh(
    pressOntoGlobe(
      new THREE.SphereGeometry(1, 64, 48, Math.PI / 2 - FACE_PHI / 2, FACE_PHI, Math.PI / 2 - faceTheta / 2, faceTheta),
      0.003,
    ),
    faceMaterial(faceTexture),
  );
  face.renderOrder = 2;
  group.add(face);

  // glyphs on an equirectangular canvas wrapped around the front
  const gw = 2048;
  const gh = Math.round((gw * Math.PI) / GLYPH_PHI);
  const glyphs = createGlyphLayer(gw, gh);
  const phiStart = Math.PI / 2 - GLYPH_PHI / 2;
  const glyphMesh = new THREE.Mesh(
    pressOntoGlobe(new THREE.SphereGeometry(1, 96, 64, phiStart, GLYPH_PHI, 0, Math.PI), 0.002),
    glyphs.material,
  );
  glyphMesh.renderOrder = 1;
  group.add(glyphMesh);

  const rows = Math.floor(gh / GLYPH_CELL);
  for (let row = 0; row < rows; row++) {
    const theta = ((row + 0.5) / rows) * Math.PI;
    const stretch = Math.min(4, 1 / Math.max(Math.sin(theta), 1e-3));
    const cols = Math.floor(gw / (GLYPH_CELL * stretch));
    for (let col = 0; col < cols; col++) {
      const x = (col + 0.5) * (gw / cols);
      const phi = phiStart + (x / gw) * GLYPH_PHI;
      const dir = new THREE.Vector3(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
      glyphs.addCell(x, (row + 0.5) * (gh / rows), onGlobe(dir, 0.002), globeFacet(dir).n, stretch);
    }
  }

  return { name: 'globe', group, glyphs };
}

// ---------------------------------------------------------------------------
// CD: a thin disc with a center hole. Its front face sits at z = DISC_FRONT.
// ---------------------------------------------------------------------------
const DISC_R = 1;
const HOLE_R = 0.1;
const HUB_R = 0.24;
const DISC_DEPTH = 0.06;
const DISC_BEVEL = 0.025;
const DISC_FRONT = DISC_DEPTH / 2 + DISC_BEVEL;
const DISC_FACE_WIDTH = 1.3;
const DISC_FACE_Y = 0.52; // face sits above the hub

function circlePoints(radius, segments) {
  const points = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    points.push(new THREE.Vector2(Math.cos(a) * radius, Math.sin(a) * radius));
  }
  return points;
}

// Silver with faint data tracks and two rainbow streaks, like light on a CD.
function makeDiscTexture() {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d');
  const mid = size / 2;

  c.fillStyle = '#d9dbe0';
  c.fillRect(0, 0, size, size);

  const streak = c.createConicGradient(0, mid, mid);
  const rainbow = ['#ff6b6b', '#ffb36b', '#fff36b', '#7dff8a', '#6bc8ff', '#8f7dff', '#e07dff'];
  const addStreak = (start, width) => {
    streak.addColorStop(start, 'rgba(217,219,224,0)');
    rainbow.forEach((col, i) => streak.addColorStop(start + ((i + 1) / (rainbow.length + 1)) * width, col));
    streak.addColorStop(start + width, 'rgba(217,219,224,0)');
  };
  addStreak(0.06, 0.16);
  addStreak(0.56, 0.16);
  c.globalAlpha = 0.55;
  c.fillStyle = streak;
  c.fillRect(0, 0, size, size);
  c.globalAlpha = 1;

  c.lineWidth = 1;
  for (let r = HUB_R * mid; r < mid; r += 3) {
    c.strokeStyle = `rgba(255,255,255,${0.04 + Math.random() * 0.06})`;
    c.beginPath();
    c.arc(mid, mid, r, 0, Math.PI * 2);
    c.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.center.set(0.5, 0.5);
  texture.anisotropy = 8;
  return texture;
}

export function createDisc(faceTexture) {
  const group = new THREE.Group();

  const shape = new THREE.Shape(circlePoints(DISC_R - DISC_BEVEL, 160));
  shape.holes.push(new THREE.Path(circlePoints(HOLE_R + DISC_BEVEL, 64).reverse()));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: DISC_DEPTH,
    bevelEnabled: true,
    bevelThickness: DISC_BEVEL,
    bevelSize: DISC_BEVEL,
    bevelSegments: 6,
    curveSegments: 128,
  });
  geometry.translate(0, 0, -DISC_DEPTH / 2);
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) / DISC_R + 1) / 2, (pos.getY(i) / DISC_R + 1) / 2);
  }
  const discTexture = makeDiscTexture();
  group.add(
    new THREE.Mesh(
      geometry,
      new THREE.MeshPhysicalMaterial({
        map: discTexture,
        metalness: 0.35,
        roughness: 0.18,
        iridescence: 0.7,
        iridescenceIOR: 1.6,
        iridescenceThicknessRange: [250, 800],
        clearcoat: 1,
        clearcoatRoughness: 0.06,
      }),
    ),
  );

  // the clear plastic hub around the hole, with its little stacking ring
  const hub = new THREE.Mesh(
    new THREE.RingGeometry(HOLE_R + 0.005, HUB_R, 96, 1),
    new THREE.MeshPhysicalMaterial({
      color: 0xaab0b8,
      metalness: 0.1,
      roughness: 0.2,
      clearcoat: 1,
      transparent: true,
      opacity: 0.55,
    }),
  );
  hub.position.z = DISC_FRONT + 0.001;
  group.add(hub);
  const stackRing = new THREE.Mesh(
    new THREE.RingGeometry(HUB_R * 0.72, HUB_R * 0.76, 96, 1),
    new THREE.MeshBasicMaterial({ color: 0xb8bcc4 }),
  );
  stackRing.position.z = DISC_FRONT + 0.0015;
  group.add(stackRing);

  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(DISC_FACE_WIDTH, (DISC_FACE_WIDTH * FH) / FW),
    faceMaterial(faceTexture),
  );
  face.position.set(0, DISC_FACE_Y, DISC_FRONT + 0.004);
  face.renderOrder = 2;
  // the face spins around the hole when the disc spins out
  const faceSpin = new THREE.Group();
  faceSpin.add(face);
  group.add(faceSpin);

  // RingGeometry's UVs map the full -R..R square onto the glyph canvas
  const size = 1024;
  const glyphs = createGlyphLayer(size, size);
  const glyphMesh = new THREE.Mesh(new THREE.RingGeometry(HOLE_R, DISC_R, 128, 1), glyphs.material);
  glyphMesh.position.z = DISC_FRONT + 0.002;
  glyphMesh.renderOrder = 1;
  group.add(glyphMesh);

  const front = new THREE.Vector3(0, 0, 1);
  const count = Math.floor(size / GLYPH_CELL);
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      const x = (col + 0.5) * GLYPH_CELL;
      const y = (row + 0.5) * GLYPH_CELL;
      const lx = ((x / size) * 2 - 1) * DISC_R;
      const ly = (1 - (y / size) * 2) * DISC_R;
      const r = Math.hypot(lx, ly);
      if (r < HOLE_R + 0.03 || r > DISC_R - 0.03) continue;
      glyphs.addCell(x, y, new THREE.Vector3(lx, ly, DISC_FRONT + 0.002), front);
    }
  }

  // the surprise: spin up slowly, then really fast. halfway through, the face
  // switches to the dizzy "@" eyes, so it coasts to a stop already spinning them
  let spinOut = null;

  function surprise(now) {
    spinOut = { start: now, swapped: false };
    setFace('surprised', now);
    state.revertAt = null;
  }

  function update(now, dt, tilt) {
    let spin = 0;
    if (spinOut) {
      const t = (now - spinOut.start) / SPIN_OUT_TIME;
      if (!spinOut.swapped && t >= 0.5) {
        spinOut.swapped = true;
        blink(now);
        startDizzy(now, SPIN_OUT_TIME * (1 - t) + DIZZY_TIME);
      }
      if (t >= 1) spinOut = null;
      else spin = spinOutCurve(t) * SPIN_OUT_TURNS * Math.PI * 2;
    }
    faceSpin.rotation.z = -spin;
    discTexture.rotation = tilt.y * 2.5 - tilt.x * 2 + now * 0.08 + spin;
  }

  return { name: 'cd', group, glyphs, update, surprise, busy: () => spinOut !== null };
}

const SPIN_OUT_TIME = 3.2;
const SPIN_OUT_TURNS = 7;
const DIZZY_TIME = 3;
// Cubic wind-up until SPIN_OUT_PEAK, then an ease-out with a matching speed,
// so it creeps, whips around, and coasts to a stop on a whole turn.
const SPIN_OUT_PEAK = 0.65;
const SPIN_OUT_SPLIT = (2 * SPIN_OUT_PEAK) / (3 - SPIN_OUT_PEAK);
function spinOutCurve(t) {
  if (t < SPIN_OUT_PEAK) return SPIN_OUT_SPLIT * (t / SPIN_OUT_PEAK) ** 3;
  const u = (t - SPIN_OUT_PEAK) / (1 - SPIN_OUT_PEAK);
  return SPIN_OUT_SPLIT + (1 - SPIN_OUT_SPLIT) * (1 - (1 - u) ** 2);
}

// ---------------------------------------------------------------------------
// Graphing calculator: a black-and-white TI-84 with the face on its screen.
// ---------------------------------------------------------------------------
const CALC_W = 1.08;
const CALC_H = 1.72;
const CALC_D = 0.16;
const FRONT = CALC_D / 2;
const SCREEN = { w: 0.76, h: 0.4, y: 0.54 };
const KEY_TOP_ROW = 0.13;
const KEY_PITCH_Y = 0.094;
const KEY_PITCH_X = 0.18;
const KEY_W = 0.142;
const KEY_DEPTH = 0.03;
const PRESS_TIME = 0.14;

// [label, column, row, white?]; rows 1-2 leave columns 3-4 for the arrow pad
const KEYS = [
  ...['y=', 'window', 'zoom', 'trace', 'graph'].map((l, c) => [l, c, 0, true]),
  ['2nd', 0, 1, true], ['mode', 1, 1], ['del', 2, 1],
  ['alpha', 0, 2], ['x,t,θ,n', 1, 2], ['stat', 2, 2],
  ...['math', 'apps', 'prgm', 'vars', 'clear'].map((l, c) => [l, c, 3]),
  ...['x⁻¹', 'sin', 'cos', 'tan', '^'].map((l, c) => [l, c, 4]),
  ...['x²', ',', '(', ')', '÷'].map((l, c) => [l, c, 5]),
  ['log', 0, 6], ['7', 1, 6, true], ['8', 2, 6, true], ['9', 3, 6, true], ['×', 4, 6],
  ['ln', 0, 7], ['4', 1, 7, true], ['5', 2, 7, true], ['6', 3, 7, true], ['−', 4, 7],
  ['sto→', 0, 8], ['1', 1, 8, true], ['2', 2, 8, true], ['3', 3, 8, true], ['+', 4, 8],
  ['on', 0, 9], ['0', 1, 9, true], ['.', 2, 9, true], ['(−)', 3, 9, true], ['enter', 4, 9, true],
];
const ARROWS = [
  ['▲', 0, 1],
  ['▼', 0, -1],
  ['◀', -1, 0],
  ['▶', 1, 0],
];
const LABEL_FONT = "'Comic Sans MS', 'Comic Neue', cursive";

function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return new THREE.ShapeGeometry(s, 6);
}

// All key labels share one canvas; each key's label plane maps to its own cell.
function createLabelAtlas(labels) {
  const cellW = 128;
  const cellH = 64;
  const cols = 8;
  const rows = Math.ceil(labels.length / cols);
  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    labels.forEach(({ text, dark }, i) => {
      const size = text.length > 4 ? 26 : text.length > 2 ? 32 : 42;
      ctx.font = `bold ${size}px ${LABEL_FONT}`;
      ctx.fillStyle = dark ? '#111' : '#f4f4f0';
      ctx.fillText(text, (i % cols + 0.5) * cellW, (Math.floor(i / cols) + 0.5) * cellH + 2, cellW - 12);
    });
    texture.needsUpdate = true;
  }
  draw();
  document.fonts?.load(`bold 32px ${LABEL_FONT}`).then(draw, () => {});

  // uv rectangle of label i
  const uvFor = (i) => ({
    u0: (i % cols) / cols,
    u1: (i % cols + 1) / cols,
    v0: 1 - (Math.floor(i / cols) + 1) / rows,
    v1: 1 - Math.floor(i / cols) / rows,
  });
  return { texture, uvFor, aspect: cellW / cellH };
}

function labelGeometry(width, height, { u0, u1, v0, v1 }) {
  const plane = new THREE.PlaneGeometry(width, height);
  const uv = plane.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  }
  return plane;
}

export function createCalculator(faceTexture) {
  const group = new THREE.Group();
  group.position.y = 0.04;
  group.rotation.set(0.1, -0.28, 0, 'YXZ');
  group.scale.setScalar(1.04);
  // body is what flips upside down for the surprise
  const body = new THREE.Group();
  group.add(body);

  const black = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.55, metalness: 0 });
  body.add(new THREE.Mesh(new RoundedBoxGeometry(CALC_W, CALC_H, CALC_D, 4, 0.07), black));

  // screen: a dark bezel, a pale lcd, and a little printed name under it
  const bezel = new THREE.Mesh(
    roundedRect(SCREEN.w + 0.14, SCREEN.h + 0.2, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.7 }),
  );
  bezel.position.set(0, SCREEN.y - 0.04, FRONT + 0.001);
  body.add(bezel);

  const lcd = new THREE.Mesh(
    roundedRect(SCREEN.w, SCREEN.h, 0.02),
    new THREE.MeshStandardMaterial({ color: 0xdcddd6, roughness: 0.9, emissive: 0x6d6e69 }),
  );
  lcd.position.set(0, SCREEN.y, FRONT + 0.002);
  body.add(lcd);

  // The face's ink spans about 420 x 400 px of the face canvas, a little below
  // its middle; size it to fit the screen with a margin and re-center it.
  const inkWidth = SCREEN.w * 0.38;
  const faceWidth = (inkWidth * FW) / 420;
  const faceMat = faceMaterial(faceTexture);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(faceWidth, (faceWidth * FH) / FW), faceMat);
  face.position.set(0, SCREEN.y + (faceWidth / FW) * 12, FRONT + 0.004);
  face.renderOrder = 2;
  body.add(face);

  // digits typed during the surprise replace the face on the screen
  const display = createScreenText(SCREEN.w, SCREEN.h);
  display.mesh.position.set(0, SCREEN.y, FRONT + 0.004);
  body.add(display.mesh);

  // keys
  const labels = [
    { text: 'comic.snad', dark: false },
    ...KEYS.map(([text, , , white]) => ({ text, dark: !!white })),
    ...ARROWS.map(([text]) => ({ text, dark: false })),
  ];
  const atlas = createLabelAtlas(labels);
  const labelMaterial = new THREE.MeshBasicMaterial({
    map: atlas.texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });

  const brand = new THREE.Mesh(labelGeometry(0.3, 0.3 / atlas.aspect, atlas.uvFor(0)), labelMaterial);
  brand.position.set(0, SCREEN.y - SCREEN.h / 2 - 0.065, FRONT + 0.003);
  body.add(brand);

  const whiteKey = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6 });
  const darkKey = new THREE.MeshStandardMaterial({ color: 0x2e2e2e, roughness: 0.6 });
  const keyGeometry = new RoundedBoxGeometry(KEY_W, 0.062, KEY_DEPTH, 2, 0.012);
  const fnKeyGeometry = new RoundedBoxGeometry(KEY_W, 0.044, KEY_DEPTH, 2, 0.012);
  const arrowGeometry = new RoundedBoxGeometry(0.08, 0.05, KEY_DEPTH, 2, 0.012);
  const keys = [];

  function addKey(geometry, material, x, y, labelIndex, width, height) {
    const key = new THREE.Group();
    key.position.set(x, y, FRONT + KEY_DEPTH / 2);
    key.add(new THREE.Mesh(geometry, material));
    const label = new THREE.Mesh(
      labelGeometry(width * 0.92, (width * 0.92) / atlas.aspect, atlas.uvFor(labelIndex)),
      labelMaterial,
    );
    label.position.z = KEY_DEPTH / 2 + 0.001;
    label.scale.y = Math.min(1, (height * 0.95) / ((width * 0.92) / atlas.aspect));
    key.add(label);
    body.add(key);
    keys.push({ key, press: 0 });
  }

  KEYS.forEach(([, col, row, white], i) => {
    const x = (col - 2) * KEY_PITCH_X;
    const y = KEY_TOP_ROW - row * KEY_PITCH_Y;
    const fn = row === 0;
    addKey(fn ? fnKeyGeometry : keyGeometry, white ? whiteKey : darkKey, x, y, i + 1, KEY_W, fn ? 0.044 : 0.062);
  });

  const padX = 1.5 * KEY_PITCH_X;
  const padY = KEY_TOP_ROW - 1.5 * KEY_PITCH_Y;
  ARROWS.forEach(([, dx, dy], i) => {
    addKey(arrowGeometry, darkKey, padX + dx * 0.092, padY + dy * 0.052, 1 + KEYS.length + i, 0.08, 0.05);
  });

  // glyphs: one canvas over the whole front
  const cols = 20;
  const rows = Math.round((cols * CALC_H) / CALC_W);
  const glyphs = createGlyphLayer(cols * GLYPH_CELL, rows * GLYPH_CELL);
  const glyphPlane = new THREE.Mesh(new THREE.PlaneGeometry(CALC_W, CALC_H), glyphs.material);
  glyphPlane.position.z = FRONT + KEY_DEPTH + 0.004;
  glyphPlane.renderOrder = 3;
  body.add(glyphPlane);
  const zAxis = new THREE.Vector3(0, 0, 1);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const local = new THREE.Vector3(
        ((col + 0.5) / cols - 0.5) * CALC_W,
        (0.5 - (row + 0.5) / rows) * CALC_H,
        glyphPlane.position.z,
      );
      glyphs.addCell((col + 0.5) * GLYPH_CELL, (row + 0.5) * GLYPH_CELL, local, zAxis);
    }
  }

  // poking it types a quick little sequence
  let queue = [];
  let wait = 0;

  function type() {
    const count = 4 + Math.floor(Math.random() * 4);
    queue = Array.from({ length: count }, () => keys[Math.floor(Math.random() * keys.length)]);
    queue.push(keys[KEYS.findIndex(([label]) => label === 'enter')]);
    wait = 0.05;
  }

  // the surprise: type 01134, flip upside down so it reads "hELLO", flip back, grin
  const keyFor = (label) => keys[KEYS.findIndex(([l]) => l === label)];
  let hello = null;

  function surprise(now) {
    queue = [];
    hello = { start: now, typed: 0 };
    display.show('');
    state.revertAt = null;
  }

  function updateHello(now) {
    const t = now - hello.start;
    const typed = Math.min(HELLO.length, Math.max(0, Math.floor((t - 0.35) / HELLO_KEY_GAP) + 1));
    while (hello.typed < typed) {
      keyFor(HELLO[hello.typed]).press = 1;
      hello.typed++;
      display.show(HELLO.slice(0, hello.typed));
    }

    const flipAt = 0.35 + HELLO.length * HELLO_KEY_GAP + 0.4;
    const backAt = flipAt + HELLO_FLIP_TIME + HELLO_HOLD;
    const doneAt = backAt + HELLO_FLIP_TIME;
    const flip = (from) => easeInOutCubic(Math.min(1, Math.max(0, (t - from) / HELLO_FLIP_TIME)));
    body.rotation.z = (flip(flipAt) + flip(backAt)) * Math.PI;

    if (t >= doneAt) {
      hello = null;
      body.rotation.z = 0;
      display.show(null);
      setFace('smiley', now);
      state.revertAt = now + 2.4;
    }
  }

  function update(now, dt) {
    if (hello) updateHello(now);
    faceMat.opacity = damp(faceMat.opacity, hello ? 0 : 1, hello ? 16 : 8, dt);

    if (queue.length) {
      wait -= dt;
      if (wait <= 0) {
        queue.shift().press = 1;
        wait = 0.09 + Math.random() * 0.05;
      }
    }
    for (const k of keys) {
      if (!k.press) continue;
      k.press = Math.max(0, k.press - dt / PRESS_TIME);
      k.key.position.z = FRONT + KEY_DEPTH / 2 - Math.sin(k.press * Math.PI) * KEY_DEPTH * 0.6;
    }
  }

  // the shuffle animates the returned group's scale, so the pose lives on group
  const root = new THREE.Group();
  root.add(group);
  return {
    name: 'calculator',
    group: root,
    glyphs: { ...glyphs, update: (_root, camera, rect) => glyphs.update(body, camera, rect) },
    update,
    onEnter: type,
    poke: type,
    surprise,
    busy: () => hello !== null,
  };
}

const HELLO = '0.7734';
const HELLO_KEY_GAP = 0.3;
const HELLO_FLIP_TIME = 0.8;
const HELLO_HOLD = 1.4;
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// 7-segment lcd digits, like a calculator readout. a b c d e f g, top to middle.
const SEGMENTS = {
  0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg',
  5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
};
const SEG_ON = '#1a1a1a';
const SEG_OFF = '#c5c6bf';

function segmentPath(ctx, x, y, length, thick, vertical) {
  const t = thick / 2;
  ctx.beginPath();
  if (vertical) {
    ctx.moveTo(x + t, y);
    ctx.lineTo(x + thick, y + t);
    ctx.lineTo(x + thick, y + length - t);
    ctx.lineTo(x + t, y + length);
    ctx.lineTo(x, y + length - t);
    ctx.lineTo(x, y + t);
  } else {
    ctx.moveTo(x + t, y);
    ctx.lineTo(x + length - t, y);
    ctx.lineTo(x + length, y + t);
    ctx.lineTo(x + length - t, y + thick);
    ctx.lineTo(x + t, y + thick);
    ctx.lineTo(x, y + t);
  }
  ctx.closePath();
}

function drawDigit(ctx, digit, x, y, w, h) {
  const thick = h * 0.1;
  const gap = h * 0.028;
  const horiz = w - thick * 2 - gap * 2;
  const vert = (h - thick * 3 - gap * 4) / 2;
  const on = SEGMENTS[digit] || '';
  const bars = {
    a: [x + thick + gap, y, horiz, thick, false],
    b: [x + w - thick, y + thick + gap, vert, thick, true],
    c: [x + w - thick, y + thick * 2 + vert + gap * 3, vert, thick, true],
    d: [x + thick + gap, y + h - thick, horiz, thick, false],
    e: [x, y + thick * 2 + vert + gap * 3, vert, thick, true],
    f: [x, y + thick + gap, vert, thick, true],
    g: [x + thick + gap, y + thick + vert + gap * 2, horiz, thick, false],
  };
  for (const [name, box] of Object.entries(bars)) {
    ctx.fillStyle = on.includes(name) ? SEG_ON : SEG_OFF;
    segmentPath(ctx, ...box);
    ctx.fill();
  }
}

// Calculator readout; show(null) hides it. Upside down, 0.7734 reads "hELLO".
function createScreenText(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.round((512 * height) / width);
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  mesh.renderOrder = 2;
  mesh.visible = false;

  function show(text) {
    mesh.visible = text !== null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (text) {
      // sized for the five digits in 0.7734, so a digit stays the same width
      const slots = HELLO.replace(/\./g, '').length;
      const gapRatio = 0.22;
      const digitW = (canvas.width * 0.8) / (slots + (slots - 1) * gapRatio);
      const digitH = Math.min(canvas.height * 0.58, digitW / 0.5);
      const gap = digitW * gapRatio;
      const total = slots * digitW + (slots - 1) * gap;
      const y = (canvas.height - digitH) / 2;
      let x = (canvas.width - total) / 2;
      for (const ch of text) {
        if (ch === '.') {
          const r = digitH * 0.065;
          ctx.fillStyle = SEG_ON;
          ctx.beginPath();
          ctx.arc(x - gap * 0.5, y + digitH - r, r, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        drawDigit(ctx, ch, x, y, digitW, digitH);
        x += digitW + gap;
      }
    }
    texture.needsUpdate = true;
  }

  return { mesh, show };
}
