// Title letters: each a solid color from red to pink. A passing ripple washes
// a rainbow gradient through them, then they settle back.
import { sampleRipples } from './ripples.js';

const HUE_END = 320;
const GOLD = [241, 194, 49];
const COLOR_OVERRIDES = { 2: GOLD }; // the "m" is gold instead of yellow-green
const ATTACK = 22;
const SETTLE = 3.5;

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const rgb = (c) => `rgb(${c.map(Math.round).join(',')})`;

const title = document.querySelector('.title');
const text = title.textContent.trim();
title.textContent = '';
title.setAttribute('aria-label', text);

const letters = [...text].map((ch, i, all) => {
  const span = document.createElement('span');
  span.textContent = ch;
  span.setAttribute('aria-hidden', 'true');
  title.append(span);
  const base = COLOR_OVERRIDES[i] ?? hslToRgb((i / (all.length - 1)) * HUE_END, 0.9, 0.6);
  return { span, base, left: [...base], right: [...base], lift: 0 };
});

function sideTarget(letter, x, y, now) {
  const hit = sampleRipples(x, y, now);
  if (!hit) return { color: letter.base, strength: 0 };
  const strength = Math.min(1, hit.intensity * 3);
  return { color: mix(letter.base, hit.color, strength), strength };
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  for (const letter of letters) {
    const r = letter.span.getBoundingClientRect();
    const y = r.top + r.height / 2;
    const left = sideTarget(letter, r.left + r.width * 0.15, y, now);
    const right = sideTarget(letter, r.left + r.width * 0.85, y, now);

    const strength = Math.max(left.strength, right.strength);
    const rate = strength > letter.lift ? ATTACK : SETTLE;
    const t = 1 - Math.exp(-rate * dt);
    letter.left = mix(letter.left, left.color, t);
    letter.right = mix(letter.right, right.color, t);
    letter.lift += (strength - letter.lift) * t;

    letter.span.style.backgroundImage = `linear-gradient(90deg, ${rgb(letter.left)}, ${rgb(letter.right)})`;
    letter.span.style.transform = `translateY(${(-letter.lift * 0.08).toFixed(3)}em) scale(${(1 + letter.lift * 0.06).toFixed(3)})`;
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
