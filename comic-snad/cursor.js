// A rainbow Comic Mono "v" pointer, angled like an arrow; it becomes an "x" while pressed.
const cursor = document.getElementById('cursor');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

const ANGLE = 135; // rotates the v's point to face up-left
// distance (in em) from the glyph box center down to the v's point
const TIP = 0.27;

let x = -100;
let y = -100;
let pressed = false;
let pop = 0;

function place() {
  const size = cursor.offsetWidth;
  let dx = 0;
  let dy = 0;
  if (!pressed) {
    // keep the tip of the rotated v on the actual pointer position
    const rad = (ANGLE * Math.PI) / 180;
    const d = TIP * size;
    dx = d * Math.sin(rad);
    dy = -d * Math.cos(rad);
  }
  const angle = pressed ? 0 : ANGLE;
  const scale = 1 + pop * 0.35;
  cursor.style.transform =
    `translate(${x - size / 2 + dx}px, ${y - size / 2 + dy}px) rotate(${angle}deg) scale(${scale})`;
}

function setPressed(value) {
  pressed = value;
  cursor.textContent = pressed ? 'x' : 'v';
  if (pressed) {
    pop = 1;
    requestAnimationFrame(settlePop);
  }
  place();
}

function settlePop() {
  pop *= 0.82;
  if (pop < 0.01) pop = 0;
  place();
  if (pop) requestAnimationFrame(settlePop);
}

function init() {
  document.documentElement.classList.add('custom-cursor');
  cursor.textContent = 'v';

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    x = e.clientX;
    y = e.clientY;
    cursor.classList.add('visible');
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
