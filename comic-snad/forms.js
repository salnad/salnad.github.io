// The shapes the bot can take: a low-poly globe, a CD, and a Rubik's cube.
// Each form is roughly radius 1 around its group's origin and returns
// { group, glyphs, update?(now, dt, tilt), onEnter?(now), poke?(now) }.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FW, FH, damp } from './face.js';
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
  group.add(face);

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

  function update(now, dt, tilt) {
    discTexture.rotation = tilt.y * 2.5 - tilt.x * 2 + now * 0.08;
  }

  return { name: 'cd', group, glyphs, update };
}

// ---------------------------------------------------------------------------
// Rubik's cube: 26 cubies that can scramble and then solve themselves.
// ---------------------------------------------------------------------------
const CUBIE = 0.46;
const SPACING = 0.48;
const CUBE_HALF = SPACING * 1.5;
const MOVE_TIME = 0.065;
const SCRAMBLE_MOVES = 10;
// matched to the comic.snad title letters
const STICKER_COLORS = {
  px: 0xf53d3d, // red, like the "c"
  nx: 0xf5aa3d, // orange, like the "o"
  py: 0x583df5, // indigo, like the "n"
  ny: 0x66f53d, // green, like the "i"
  pz: 0xf7f7f2, // white (front, where the face is)
  nz: 0xf1c231, // gold, like the "m"
};
const AXES = ['x', 'y', 'z'];

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function snapCubie(cubie) {
  cubie.position.set(
    Math.round(cubie.position.x / SPACING) * SPACING,
    Math.round(cubie.position.y / SPACING) * SPACING,
    Math.round(cubie.position.z / SPACING) * SPACING,
  );
  const m = new THREE.Matrix4().makeRotationFromQuaternion(cubie.quaternion);
  m.elements = m.elements.map((e) => Math.round(e));
  cubie.quaternion.setFromRotationMatrix(m);
}

export function createCube(faceTexture) {
  // the shuffle animates root's scale, so the cube's own pose lives on group
  const root = new THREE.Group();
  const group = new THREE.Group();
  root.add(group);
  // a three-quarter view so it reads as a chunky block; centered, since its
  // bottom corner would dip out of frame if it sat on the floor
  group.position.y = 0.06;
  group.rotation.set(0.32, -0.42, 0, 'YXZ');
  group.scale.setScalar(0.86);

  const plastic = new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 1, metalness: 0, flatShading: true });
  const boxGeometry = new THREE.BoxGeometry(CUBIE, CUBIE, CUBIE);
  const stickerGeometry = new THREE.PlaneGeometry(CUBIE * 0.84, CUBIE * 0.84);
  const stickerMaterials = Object.fromEntries(
    Object.entries(STICKER_COLORS).map(([k, color]) => [
      k,
      new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, flatShading: true, envMapIntensity: 0.4 }),
    ]),
  );
  const faceNormals = {
    px: new THREE.Vector3(1, 0, 0),
    nx: new THREE.Vector3(-1, 0, 0),
    py: new THREE.Vector3(0, 1, 0),
    ny: new THREE.Vector3(0, -1, 0),
    pz: new THREE.Vector3(0, 0, 1),
    nz: new THREE.Vector3(0, 0, -1),
  };
  const zAxis = new THREE.Vector3(0, 0, 1);

  const cubies = [];
  for (const x of [-1, 0, 1]) {
    for (const y of [-1, 0, 1]) {
      for (const z of [-1, 0, 1]) {
        if (!x && !y && !z) continue;
        const cubie = new THREE.Group();
        cubie.position.set(x * SPACING, y * SPACING, z * SPACING);
        cubie.add(new THREE.Mesh(boxGeometry, plastic));
        const coord = { x, y, z };
        for (const [key, n] of Object.entries(faceNormals)) {
          const axis = AXES[Math.abs(n.x) ? 0 : Math.abs(n.y) ? 1 : 2];
          if (coord[axis] !== n[axis]) continue;
          const sticker = new THREE.Mesh(stickerGeometry, stickerMaterials[key]);
          sticker.quaternion.setFromUnitVectors(zAxis, n);
          sticker.position.copy(n).multiplyScalar(CUBIE / 2 + 0.002);
          cubie.add(sticker);
        }
        group.add(cubie);
        cubies.push(cubie);
      }
    }
  }

  // The face's ink spans about 420 x 400 px of the face canvas, a little below
  // its middle; scale it to ~70% of the center sticker and re-center it.
  const inkWidth = CUBIE * 0.84 * 0.7;
  const faceWidth = (inkWidth * FW) / 420;
  const faceMat = faceMaterial(faceTexture);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(faceWidth, (faceWidth * FH) / FW), faceMat);
  face.position.y = (faceWidth / FW) * 12;
  face.position.z = CUBE_HALF - SPACING / 2 + CUBIE / 2 + 0.006;
  face.renderOrder = 2;
  group.add(face);

  // glyphs: one 512px tile per side, packed 3x2 on a single canvas
  const tile = 512;
  const glyphs = createGlyphLayer(tile * 3, tile * 2);
  const side = CUBE_HALF * 2;
  const surface = CUBE_HALF - SPACING / 2 + CUBIE / 2 + 0.01;
  const per = Math.floor(tile / GLYPH_CELL);
  Object.values(faceNormals).forEach((n, k) => {
    const tx = k % 3;
    const ty = Math.floor(k / 3);
    const plane = new THREE.PlaneGeometry(side, side);
    const uv = plane.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (tx + uv.getX(i)) / 3, (1 - ty + uv.getY(i)) / 2);
    }
    const mesh = new THREE.Mesh(plane, glyphs.material);
    mesh.quaternion.setFromUnitVectors(zAxis, n);
    mesh.position.copy(n).multiplyScalar(surface);
    mesh.renderOrder = 1;
    mesh.updateMatrix();
    group.add(mesh);

    for (let row = 0; row < per; row++) {
      for (let col = 0; col < per; col++) {
        const local = new THREE.Vector3(
          ((col + 0.5) / per - 0.5) * side,
          (0.5 - (row + 0.5) / per) * side,
          0,
        ).applyMatrix4(mesh.matrix);
        glyphs.addCell(tx * tile + (col + 0.5) * GLYPH_CELL, ty * tile + (row + 0.5) * GLYPH_CELL, local, n);
      }
    }
  });

  // scrambling
  const pivot = new THREE.Group();
  group.add(pivot);
  let queue = [];
  let move = null;

  // Reparent in the cube's local space instead of using attach(): the shuffle
  // scales the cube to zero (and non-uniformly), which breaks world-matrix
  // inverses and scatters the cubies.
  function startMove(m) {
    pivot.rotation.set(0, 0, 0);
    for (const c of cubies) {
      if (Math.round(c.position[m.axis] / SPACING) === m.layer) pivot.add(c);
    }
    move = { ...m, t: 0 };
  }

  function endMove() {
    for (const c of [...pivot.children]) {
      c.position.applyQuaternion(pivot.quaternion);
      c.quaternion.premultiply(pivot.quaternion);
      group.add(c);
      snapCubie(c);
    }
    pivot.rotation.set(0, 0, 0);
    move = null;
  }

  function scramble() {
    if (queue.length || move) return;
    const moves = [];
    let last = null;
    while (moves.length < SCRAMBLE_MOVES) {
      const m = {
        axis: AXES[Math.floor(Math.random() * 3)],
        layer: Math.floor(Math.random() * 3) - 1,
        dir: Math.random() < 0.5 ? 1 : -1,
      };
      if (last && m.axis === last.axis && m.layer === last.layer) continue;
      moves.push(m);
      last = m;
    }
    const undo = moves.map((m) => ({ ...m, dir: -m.dir })).reverse();
    queue = [{ wait: 0.1 }, ...moves, { wait: 0.35 }, ...undo];
  }

  function update(now, dt) {
    if (!move && queue.length) {
      const next = queue[0];
      if (next.wait !== undefined) {
        next.wait -= dt;
        if (next.wait <= 0) queue.shift();
      } else {
        startMove(queue.shift());
      }
    }
    if (move) {
      move.t = Math.min(1, move.t + dt / MOVE_TIME);
      pivot.rotation[move.axis] = easeInOut(move.t) * move.dir * (Math.PI / 2);
      if (move.t >= 1) endMove();
    }
    const busy = queue.length > 0 || move !== null;
    faceMat.opacity = damp(faceMat.opacity, busy ? 0 : 1, 12, dt);
  }

  return {
    name: 'cube',
    group: root,
    glyphs: { ...glyphs, update: (_root, camera, rect) => glyphs.update(group, camera, rect) },
    update,
    onEnter: scramble,
    poke: scramble,
  };
}
