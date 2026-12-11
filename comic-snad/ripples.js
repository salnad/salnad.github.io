// Pixelated rainbow ripples that spread out from wherever you click.

const CELL = 7; // css px per "pixel"
const LIFE = 2.8; // seconds
const MAX_RIPPLES = 12;
const MAX_BRIGHTNESS = 0.85;
const LEVELS = 4;

const RAINBOW = [
  [255, 0, 0],
  [255, 128, 0],
  [255, 225, 0],
  [0, 210, 70],
  [0, 120, 255],
  [80, 0, 200],
  [170, 0, 255],
];
const BANDS = RAINBOW.length;

// 4x4 ordered-dither thresholds
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

const canvas = document.getElementById('ripples');
const ctx = canvas.getContext('2d');

let w = 0;
let h = 0;
let image;
let pixels;
let ripples = [];
let running = false;

function resize() {
  w = Math.ceil(window.innerWidth / CELL);
  h = Math.ceil(window.innerHeight / CELL);
  canvas.width = w;
  canvas.height = h;
  image = ctx.createImageData(w, h);
  pixels = new Uint32Array(image.data.buffer);
  render(performance.now());
}

function addRipple(clientX, clientY) {
  ripples.push({ x: clientX / CELL, y: clientY / CELL, born: performance.now() });
  if (ripples.length > MAX_RIPPLES) ripples.shift();
  if (!running) {
    running = true;
    requestAnimationFrame(frame);
  }
}

function rippleShape() {
  return {
    speed: Math.max(w, h) * 0.5,
    band: Math.max(3, Math.round(Math.min(w, h) / 26)),
  };
}

export function hasRipples() {
  return ripples.length > 0;
}

// Rainbow color + strength of the strongest ripple at a viewport point, or null.
export function sampleRipples(clientX, clientY, now) {
  const { speed, band } = rippleShape();
  const px = clientX / CELL;
  const py = clientY / CELL;
  let best = 0;
  let color = null;
  for (const r of ripples) {
    const age = (now - r.born) / 1000;
    if (age >= LIFE) continue;
    const k = (age * speed - Math.hypot(px - r.x, py - r.y)) / band;
    if (k < 0 || k >= BANDS) continue;
    const intensity = Math.pow(1 - age / LIFE, 1.3) * Math.min(1, k * 1.5) * Math.min(1, (BANDS - k) / 2.5);
    if (intensity > best) {
      best = intensity;
      color = RAINBOW[Math.floor(k)];
    }
  }
  return color ? { color, intensity: best } : null;
}

function render(now) {
  const data = image.data;
  pixels.fill(0xff000000);

  const { speed, band } = rippleShape();

  ripples = ripples.filter((r) => (now - r.born) / 1000 < LIFE);

  for (const r of ripples) {
    const age = (now - r.born) / 1000;
    const fade = MAX_BRIGHTNESS * Math.pow(1 - age / LIFE, 1.3);
    const radius = age * speed;

    const x0 = Math.max(0, Math.floor(r.x - radius));
    const x1 = Math.min(w - 1, Math.ceil(r.x + radius));
    const y0 = Math.max(0, Math.floor(r.y - radius));
    const y1 = Math.min(h - 1, Math.ceil(r.y + radius));

    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - r.y;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - r.x;
        const k = (radius - Math.sqrt(dx * dx + dy * dy)) / band;
        if (k < 0 || k >= BANDS) continue;

        const threshold = BAYER[((y & 3) << 2) | (x & 3)];
        const idx = Math.min(BANDS - 1, Math.max(0, Math.floor(k + threshold - 0.5)));
        let intensity = fade * Math.min(1, k * 1.5) * Math.min(1, (BANDS - k) / 2.5);
        intensity = Math.floor(intensity * LEVELS + threshold) / LEVELS;
        if (intensity <= 0) continue;

        const c = RAINBOW[idx];
        const i = (y * w + x) * 4;
        data[i] = Math.min(255, data[i] + c[0] * intensity);
        data[i + 1] = Math.min(255, data[i + 1] + c[1] * intensity);
        data[i + 2] = Math.min(255, data[i + 2] + c[2] * intensity);
      }
    }
  }

  ctx.putImageData(image, 0, 0);
}

function frame(now) {
  render(now);
  if (ripples.length) {
    requestAnimationFrame(frame);
  } else {
    running = false;
  }
}

window.addEventListener('resize', resize);
window.addEventListener('pointerdown', (e) => {
  if (e.target.closest('a, button')) return;
  addRipple(e.clientX, e.clientY);
});

resize();
// a little hello on load
setTimeout(() => {
  const bot = document.getElementById('bot').getBoundingClientRect();
  addRipple(bot.left + bot.width / 2, bot.top + bot.height / 2);
}, 350);
