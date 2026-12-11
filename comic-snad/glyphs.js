// Rainbow glyphs: when a ripple sweeps over the bot, tiny Comic Mono
// characters light up on its surface in the ripple's color.
import * as THREE from 'three';
import { hasRipples, sampleRipples } from './ripples.js';

const CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()+=<>?/\\|{}[]~;:';
export const GLYPH_CELL = 20;

const randomGlyph = () => CHARS[Math.floor(Math.random() * CHARS.length)];

// Cells are points on a form's surface (in the form's local space) paired
// with where they live on the layer's canvas.
export function createGlyphLayer(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(GLYPH_CELL * 0.95)}px "Comic Sans Mono", monospace`;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  });

  const cells = [];
  const world = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const toCamera = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  let dirty = false;

  function clear() {
    if (!dirty) return;
    ctx.clearRect(0, 0, width, height);
    texture.needsUpdate = true;
    dirty = false;
  }

  function update(root, camera, rect) {
    if (!hasRipples()) return clear();

    const now = performance.now();
    ctx.clearRect(0, 0, width, height);
    texture.needsUpdate = true;
    dirty = true;
    root.getWorldQuaternion(quat);

    for (const cell of cells) {
      world.copy(cell.local).applyMatrix4(root.matrixWorld);
      normal.copy(cell.normal).applyQuaternion(quat);
      if (toCamera.subVectors(camera.position, world).dot(normal) <= 0) continue;

      world.project(camera);
      const hit = sampleRipples(
        rect.left + ((world.x + 1) / 2) * rect.width,
        rect.top + ((1 - world.y) / 2) * rect.height,
        now,
      );
      if (!hit) continue;

      if (Math.random() < 0.06) cell.char = randomGlyph();
      const [r, g, b] = hit.color;
      ctx.fillStyle = `rgba(${r},${g},${b},${Math.min(1, hit.intensity * 2.2)})`;
      if (cell.stretch === 1) {
        ctx.fillText(cell.char, cell.x, cell.y);
      } else {
        ctx.save();
        ctx.translate(cell.x, cell.y);
        ctx.scale(cell.stretch, 1);
        ctx.fillText(cell.char, 0, 0);
        ctx.restore();
      }
    }
  }

  return {
    material,
    addCell(x, y, local, cellNormal, stretch = 1) {
      cells.push({ x, y, local, normal: cellNormal, stretch, char: randomGlyph() });
    },
    clear,
    update,
  };
}
