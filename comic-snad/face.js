import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Faces. Mouth glyphs are Comic Sans characters; `rot` is degrees clockwise,
// `brows` raise the dots of the left/right "i" (in face-canvas px at S = 300).
// ---------------------------------------------------------------------------
export const FACES = {
  normal:     { mouth: ')', rot: 90,  size: 0.8,  dy: 0,  brows: [0, 0],   squint: 1 },
  serious:    { mouth: '-', rot: 0,   size: 1.15, dy: 26, brows: [-8, -8], squint: 0.9 },
  silly:      { mouth: 'p', rot: 90,  size: 0.85, dy: 2,  brows: [20, 4],  squint: 1 },
  smiley:     { mouth: 'D', rot: 90,  size: 0.7,  dy: 0,  brows: [14, 14], squint: 0.82 },
  surprised:  { mouth: 'o', rot: 0,   size: 0.9,  dy: 6,  brows: [34, 34], squint: 1 },
  shouting:   { mouth: 'O', rot: -10, size: 0.85, dy: 0,  brows: [26, 26], squint: 0.78, shake: true },
  interested: { mouth: 'w', rot: 0,   size: 0.9,  dy: 4,  brows: [16, 16], squint: 1 },
  smirk:      { mouth: 'r', rot: 90,  size: 0.8,  dy: 4,  brows: [28, 0],  squint: 0.92 },
  // only reached through startDizzy(); its eyes are spinning "@"s
  dizzy:      { mouth: '~', rot: 0,   size: 0.9,  dy: 34, brows: [0, 0],   squint: 1 },
};
export const OTHER_FACES = Object.keys(FACES).filter((f) => f !== 'normal' && f !== 'dizzy');

const INK = '#0b0b0b';
export const FW = 1024; // face canvas
export const FH = 768;
const S = 340; // glyph font size
const EYE_X = 180;
const EYE_BASE = 420;
const MOUTH_GAP = -6;

// ---------------------------------------------------------------------------
// Fonts + glyph sprites
// ---------------------------------------------------------------------------
function hasFont(name) {
  const c = document.createElement('canvas').getContext('2d');
  const sample = 'iDwOpr)-';
  c.font = 'bold 72px monospace';
  const fallback = c.measureText(sample).width;
  c.font = `bold 72px "${name}", monospace`;
  return c.measureText(sample).width !== fallback;
}

async function pickFaceFont() {
  if (hasFont('Comic Sans MS')) return '"Comic Sans MS"';
  try {
    await document.fonts.load(`700 ${S}px "Comic Neue"`);
  } catch {}
  return '"Comic Neue", "Comic Sans MS", cursive';
}

function makeSprite(char, family) {
  const size = S * 2;
  const baseline = Math.round(S * 1.35);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d');
  c.font = `bold ${S}px ${family}`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillStyle = INK;
  c.fillText(char, size / 2, baseline);

  const alpha = c.getImageData(0, 0, size, size).data;
  const rowHasInk = new Array(size).fill(false);
  let left = size, right = -1, top = size, bottom = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (alpha[(y * size + x) * 4 + 3] > 24) {
        rowHasInk[y] = true;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  const pad = 4;
  left = Math.max(0, left - pad);
  top = Math.max(0, top - pad);
  right = Math.min(size - 1, right + pad);
  bottom = Math.min(size - 1, bottom + pad);
  const w = right - left + 1;
  const h = bottom - top + 1;

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  out.getContext('2d').drawImage(canvas, left, top, w, h, 0, 0, w, h);

  // For "i": find where the dot ends and the stem begins.
  let split = null;
  let stemTop = null;
  const firstInk = rowHasInk.indexOf(true);
  for (let y = firstInk; y < size; y++) {
    if (split === null && !rowHasInk[y]) split = y;
    if (split !== null && rowHasInk[y]) {
      stemTop = y;
      break;
    }
  }

  return {
    canvas: out,
    w,
    h,
    split: split === null ? null : split - top,
    stemTop: stemTop === null ? null : stemTop - top,
  };
}

// ---------------------------------------------------------------------------
// Animation state
// ---------------------------------------------------------------------------
export const easeOutBack = (t) => {
  const c1 = 2.2;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
export const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
export const rand = (a, b) => a + Math.random() * (b - a);

export const state = {
  face: 'normal',
  browL: 0,
  browR: 0,
  squint: 1,
  shake: 0,
  mouthFrom: FACES.normal,
  mouthTo: FACES.normal,
  mouthT: 1,
  blinkStart: -1,
  blinkDur: 0.24,
  nextBlink: 1.5,
  revertAt: null,
  hopKick: 0,
  dizzy: 0,
  dizzySpin: 0,
};

export function setFace(name, now) {
  if (name === state.face) return;
  const prev = FACES[state.face];
  const next = FACES[name];
  state.face = name;
  if (prev.mouth !== next.mouth || prev.rot !== next.rot) {
    state.mouthFrom = state.mouthT < 0.5 ? state.mouthFrom : state.mouthTo;
    state.mouthTo = next;
    state.mouthT = 0;
  } else {
    state.mouthTo = next;
  }
  state.hopKick = 1;
}

export function startDizzy(now, duration) {
  setFace('dizzy', now);
  state.revertAt = now + duration;
}

export function blink(now) {
  state.blinkStart = now;
  state.blinkDur = rand(0.2, 0.28);
}

function updateSchedule(now) {
  if (state.revertAt !== null && now >= state.revertAt) {
    state.revertAt = null;
    setFace('normal', now);
  }
  if (now >= state.nextBlink) {
    blink(now);
    // sometimes a double blink
    state.nextBlink = Math.random() < 0.2 ? now + state.blinkDur + 0.08 : now + rand(2, 5);
  }
}

function blinkAmount(now) {
  if (state.blinkStart < 0) return 0;
  const p = (now - state.blinkStart) / state.blinkDur;
  if (p >= 1) return 0;
  return Math.sin(Math.PI * p);
}

// ---------------------------------------------------------------------------
// Face drawing
// ---------------------------------------------------------------------------
function drawEye(ctx, eye, cx, brow, openness, blinkT) {
  const stemH = eye.h - eye.stemTop;
  const stemCenter = EYE_BASE - stemH / 2;
  const minOpen = (eye.w * 0.95) / stemH; // squashed down to roughly a dot -> ":"
  const open = Math.max(minOpen, openness);
  const drawnH = stemH * open;

  ctx.drawImage(
    eye.canvas,
    0, eye.stemTop, eye.w, stemH,
    cx - eye.w / 2, stemCenter - drawnH / 2, eye.w, drawnH,
  );

  const dotH = eye.split;
  const dotY = EYE_BASE - eye.h - brow * (S / 300) + blinkT * 10;
  ctx.drawImage(eye.canvas, 0, 0, eye.w, dotH, cx - eye.w / 2, dotY, eye.w, dotH);
}

// an "@" in place of an "i" (eyeH is the full height of the "i")
function drawSpinningEye(ctx, sprite, cx, eyeH, angle) {
  const scale = (eyeH * 0.62) / sprite.h;
  ctx.save();
  ctx.translate(cx, EYE_BASE - eyeH / 2);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.drawImage(sprite.canvas, -sprite.w / 2, -sprite.h / 2);
  ctx.restore();
}

function drawMouth(ctx, sprites, spec, sx, sy, wobble) {
  const sprite = sprites[spec.mouth];
  const rad = (spec.rot * Math.PI) / 180;
  const sideways = Math.abs(Math.sin(rad)) > 0.5;
  const dispH = (sideways ? sprite.w : sprite.h) * spec.size;
  const top = EYE_BASE + MOUTH_GAP + spec.dy;
  const cx = FW / 2;
  const cy = top + dispH / 2;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(sx * (1 + wobble), sy * (1 - wobble));
  ctx.rotate(rad);
  ctx.scale(spec.size, spec.size);
  ctx.drawImage(sprite.canvas, -sprite.w / 2, -sprite.h / 2);
  ctx.restore();
}

function drawFace(ctx, sprites, now) {
  ctx.clearRect(0, 0, FW, FH);
  const b = blinkAmount(now);
  const face = FACES[state.face];

  const shakeX = state.shake * Math.sin(now * 70) * 12;
  const shakeY = state.shake * Math.cos(now * 55) * 8;
  ctx.save();
  ctx.translate(shakeX, shakeY);

  const openness = state.squint * (1 - b);
  // one face or the other: they trade places as dizziness crosses halfway,
  // instead of both showing at once
  if (state.dizzy >= 0.5) {
    drawSpinningEye(ctx, sprites['@'], FW / 2 - EYE_X, sprites.i.h, state.dizzySpin);
    drawSpinningEye(ctx, sprites['@'], FW / 2 + EYE_X, sprites.i.h, -state.dizzySpin + 0.8);
  } else {
    drawEye(ctx, sprites.i, FW / 2 - EYE_X, state.browL, openness, b);
    drawEye(ctx, sprites.i, FW / 2 + EYE_X, state.browR, openness, b);
  }

  const wobble = face.shake ? Math.sin(now * 32) * 0.05 * state.shake : 0;
  const t = state.mouthT;
  if (t < 0.5) {
    const sy = 1 - (t / 0.5) ** 2;
    drawMouth(ctx, sprites, state.mouthFrom, 1 + (1 - sy) * 0.15, sy, wobble);
  } else {
    const sy = easeOutBack((t - 0.5) / 0.5);
    drawMouth(ctx, sprites, state.mouthTo, 1, Math.max(0, sy), wobble);
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// The face texture, shared by every form the bot takes.
// ---------------------------------------------------------------------------
export async function createFace() {
  const family = await pickFaceFont();
  const sprites = {};
  for (const ch of new Set(['i', '@', ...Object.values(FACES).map((f) => f.mouth)])) {
    sprites[ch] = makeSprite(ch, family);
  }
  if (sprites.i.split === null || sprites.i.stemTop === null) {
    // Font rendered an "i" without a separated dot; fake the split.
    sprites.i.split = Math.round(sprites.i.h * 0.22);
    sprites.i.stemTop = Math.round(sprites.i.h * 0.3);
  }

  const canvas = document.createElement('canvas');
  canvas.width = FW;
  canvas.height = FH;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  function update(now, dt) {
    updateSchedule(now);
    const face = FACES[state.face];
    state.browL = damp(state.browL, face.brows[0], 14, dt);
    state.browR = damp(state.browR, face.brows[1], 14, dt);
    state.squint = damp(state.squint, face.squint, 12, dt);
    state.shake = damp(state.shake, face.shake ? 1 : 0, 10, dt);
    state.mouthT = Math.min(1, state.mouthT + dt / 0.32);
    state.hopKick = damp(state.hopKick, 0, 3, dt);
    // holds at full while dizzy, then drops; the eyes swap as it crosses halfway
    state.dizzy = state.face === 'dizzy' ? Math.min(1, state.dizzy + dt * 8) : damp(state.dizzy, 0, 8, dt);
    state.dizzySpin += dt * 4 * state.dizzy;

    drawFace(ctx, sprites, now);
    texture.needsUpdate = true;
  }

  return { texture, update };
}
