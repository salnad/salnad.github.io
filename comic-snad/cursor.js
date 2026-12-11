// A white Comic Mono "v" pointer, angled like an arrow; it becomes an "x" while
// pressed, and a red comic sans "!" when it gets close to the 'art' link.
const cursor = document.getElementById('cursor');
const artLink = document.getElementById('art-link');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

const ANGLE = 135; // rotates the v's point to face up-left
// distance (in em) from the glyph box center down to the v's point
const TIP = 0.27;
const NEAR = 40; // px from the link's box that counts as "close"

let x = -100;
let y = -100;
let pressed = false;
let near = false;
let pop = 0;

function place() {
  const size = cursor.offsetWidth;
  let dx = 0;
  let dy = 0;
  const pointing = !pressed && !near;
  if (pointing) {
    // keep the tip of the rotated v on the actual pointer position
    const rad = (ANGLE * Math.PI) / 180;
    const d = TIP * size;
    dx = d * Math.sin(rad);
    dy = -d * Math.cos(rad);
  }
  const angle = pointing ? ANGLE : 0;
  const scale = 1 + pop * 0.35;
  cursor.style.transform =
    `translate(${x - size / 2 + dx}px, ${y - size / 2 + dy}px) rotate(${angle}deg) scale(${scale})`;
}

function render() {
  cursor.textContent = near ? '!' : pressed ? 'x' : 'v';
  cursor.classList.toggle('alert', near);
  place();
}

function kick() {
  const settling = pop > 0;
  pop = 1;
  if (!settling) requestAnimationFrame(settlePop);
}

function setPressed(value) {
  pressed = value;
  if (pressed) kick();
  render();
}

function setNear(value) {
  if (value === near) return;
  near = value;
  if (near) kick();
  render();
}

function settlePop() {
  pop *= 0.82;
  if (pop < 0.01) pop = 0;
  place();
  if (pop) requestAnimationFrame(settlePop);
}

function isNearLink() {
  if (!artLink) return false;
  const r = artLink.getBoundingClientRect();
  const dx = Math.max(r.left - x, 0, x - r.right);
  const dy = Math.max(r.top - y, 0, y - r.bottom);
  return Math.hypot(dx, dy) < NEAR;
}

function init() {
  document.documentElement.classList.add('custom-cursor');
  render();

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    x = e.clientX;
    y = e.clientY;
    cursor.classList.add('visible');
    setNear(isNearLink());
    place();
  });
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') setPressed(true);
  });
  window.addEventListener('pointerup', () => setPressed(false));
  window.addEventListener('blur', () => setPressed(false));
  document.documentElement.addEventListener('pointerleave', () => cursor.classList.remove('visible'));
}

if (finePointer.matches) init();
