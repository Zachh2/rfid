'use strict';
// Torchlight: a soft pool of light follows the pointer (drives --mx / --my in style.css).
// Pure decoration. Skipped for touch screens and for people who ask for reduced motion.
(() => {
  const root = document.documentElement;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const touch = window.matchMedia('(pointer: coarse)');
  if (reduce.matches || touch.matches) return;

  let x = window.innerWidth * 0.72, y = window.innerHeight * 0.1; // start where the CSS default sits
  let tx = x, ty = y, frame = 0;

  function tick() {
    x += (tx - x) * 0.12;
    y += (ty - y) * 0.12;
    root.style.setProperty('--mx', x.toFixed(1) + 'px');
    root.style.setProperty('--my', y.toFixed(1) + 'px');
    frame = (Math.abs(tx - x) > 0.5 || Math.abs(ty - y) > 0.5) ? requestAnimationFrame(tick) : 0;
  }

  window.addEventListener('pointermove', event => {
    tx = event.clientX; ty = event.clientY;
    if (!frame) frame = requestAnimationFrame(tick);
  }, { passive: true });
})();
