'use strict';
/*
 * PhoneKeep teacher sign-in scene.
 * Decoration only: a 20x4 dot-matrix LCD, status LEDs, a short buzzer beep and a pointer-following light.
 * It never touches the form values or the network; app.js calls checking() / failed() / granted().
 */
(() => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- HD44780-style 5x7 glyphs ---------- */
  const G = {
    ' ': '00000 00000 00000 00000 00000 00000 00000', '!': '00100 00100 00100 00100 00000 00000 00100',
    "'": '01100 00100 01000 00000 00000 00000 00000', '*': '00000 00100 10101 01110 10101 00100 00000',
    ',': '00000 00000 00000 00000 01100 00100 01000', '-': '00000 00000 00000 11111 00000 00000 00000',
    '.': '00000 00000 00000 00000 00000 01100 01100', '/': '00000 00001 00010 00100 01000 10000 00000',
    '0': '01110 10001 10011 10101 11001 10001 01110', '1': '00100 01100 00100 00100 00100 00100 01110',
    '2': '01110 10001 00001 00010 00100 01000 11111', '3': '11111 00010 00100 00010 00001 10001 01110',
    '4': '00010 00110 01010 10010 11111 00010 00010', '5': '11111 10000 11110 00001 00001 10001 01110',
    '6': '00110 01000 10000 11110 10001 10001 01110', '7': '11111 00001 00010 00100 01000 01000 01000',
    '8': '01110 10001 10001 01110 10001 10001 01110', '9': '01110 10001 10001 01111 00001 00010 01100',
    ':': '00000 01100 01100 00000 01100 01100 00000', '?': '01110 10001 00001 00010 00100 00000 00100',
    '_': '00000 00000 00000 00000 00000 00000 11111', '@': '01110 10001 00001 01101 10101 10101 01110',
    'A': '01110 10001 10001 10001 11111 10001 10001', 'B': '11110 10001 10001 11110 10001 10001 11110',
    'C': '01110 10001 10000 10000 10000 10001 01110', 'D': '11100 10010 10001 10001 10001 10010 11100',
    'E': '11111 10000 10000 11110 10000 10000 11111', 'F': '11111 10000 10000 11110 10000 10000 10000',
    'G': '01110 10001 10000 10111 10001 10001 01111', 'H': '10001 10001 10001 11111 10001 10001 10001',
    'I': '01110 00100 00100 00100 00100 00100 01110', 'J': '00111 00010 00010 00010 00010 10010 01100',
    'K': '10001 10010 10100 11000 10100 10010 10001', 'L': '10000 10000 10000 10000 10000 10000 11111',
    'M': '10001 11011 10101 10101 10001 10001 10001', 'N': '10001 10001 11001 10101 10011 10001 10001',
    'O': '01110 10001 10001 10001 10001 10001 01110', 'P': '11110 10001 10001 11110 10000 10000 10000',
    'Q': '01110 10001 10001 10001 10101 10010 01101', 'R': '11110 10001 10001 11110 10100 10010 10001',
    'S': '01111 10000 10000 01110 00001 00001 11110', 'T': '11111 00100 00100 00100 00100 00100 00100',
    'U': '10001 10001 10001 10001 10001 10001 01110', 'V': '10001 10001 10001 10001 10001 01010 00100',
    'W': '10001 10001 10001 10101 10101 10101 01010', 'X': '10001 10001 01010 00100 01010 10001 10001',
    'Y': '10001 10001 10001 01010 00100 00100 00100', 'Z': '11111 00001 00010 00100 01000 10000 11111',
    'a': '00000 00000 01110 00001 01111 10001 01111', 'b': '10000 10000 10110 11001 10001 10001 11110',
    'c': '00000 00000 01110 10000 10000 10001 01110', 'd': '00001 00001 01101 10011 10001 10001 01111',
    'e': '00000 00000 01110 10001 11111 10000 01110', 'f': '00110 01001 01000 11100 01000 01000 01000',
    'g': '00000 01111 10001 10001 01111 00001 01110', 'h': '10000 10000 10110 11001 10001 10001 10001',
    'i': '00100 00000 01100 00100 00100 00100 01110', 'j': '00010 00000 00110 00010 00010 10010 01100',
    'k': '10000 10000 10010 10100 11000 10100 10010', 'l': '01100 00100 00100 00100 00100 00100 01110',
    'm': '00000 00000 11010 10101 10101 10001 10001', 'n': '00000 00000 10110 11001 10001 10001 10001',
    'o': '00000 00000 01110 10001 10001 10001 01110', 'p': '00000 00000 11110 10001 11110 10000 10000',
    'q': '00000 00000 01101 10011 01111 00001 00001', 'r': '00000 00000 10110 11001 10000 10000 10000',
    's': '00000 00000 01110 10000 01110 00001 11110', 't': '01000 01000 11100 01000 01000 01001 00110',
    'u': '00000 00000 10001 10001 10001 10011 01101', 'v': '00000 00000 10001 10001 10001 01010 00100',
    'w': '00000 00000 10001 10001 10101 10101 01010', 'x': '00000 00000 10001 01010 00100 01010 10001',
    'y': '00000 00000 10001 10001 01111 00001 01110', 'z': '00000 00000 11111 00010 00100 01000 11111'
  };
  const FONT = {};
  for (const ch of Object.keys(G)) FONT[ch] = G[ch].split(' ').map(row => parseInt(row, 2));

  class DotLCD {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext('2d');
      this.cols = 20; this.rows = 4; this.lines = ['', '', '', ''];
      this.level = new Float32Array(this.cols * this.rows * 40);
      this.target = new Float32Array(this.level.length);
      this.frame = 0; this.last = 0;
      this.resize();
    }
    resize() {
      const ratio = Math.min(4, (window.devicePixelRatio || 1) * 2);
      const w = Math.max(1, Math.round(this.canvas.offsetWidth * ratio)), h = Math.max(1, Math.round(this.canvas.offsetHeight * ratio));
      if (w === this.canvas.width && h === this.canvas.height) return;
      this.canvas.width = w; this.canvas.height = h; this.draw();
    }
    index(r, c, x, y) { return ((r * this.cols + c) * 8 + y) * 5 + x; }
    setLines(lines) {
      for (let r = 0; r < this.rows; r++) {
        const text = String(lines[r] == null ? '' : lines[r]).slice(0, this.cols);
        this.lines[r] = text;
        for (let c = 0; c < this.cols; c++) {
          const glyph = FONT[text[c]] || FONT[' '];
          for (let y = 0; y < 8; y++) for (let x = 0; x < 5; x++) this.target[this.index(r, c, x, y)] = y < 7 ? (glyph[y] >> (4 - x)) & 1 : 0;
        }
      }
      if (reduce.matches) { this.level.set(this.target); this.draw(); return; }
      if (this.frame) return;
      this.last = performance.now();
      const tick = now => {
        const k = 1 - Math.exp(-Math.min(64, now - this.last) / 38);
        this.last = now;
        let moving = false;
        for (let i = 0; i < this.level.length; i++) {
          const d = this.target[i] - this.level[i];
          if (Math.abs(d) > 0.01) { this.level[i] += d * k; moving = true; } else this.level[i] = this.target[i];
        }
        this.draw();
        this.frame = moving ? requestAnimationFrame(tick) : 0;
      };
      this.frame = requestAnimationFrame(tick);
    }
    setLine(row, text) { const next = this.lines.slice(); next[row] = text; this.setLines(next); }
    draw() {
      const { ctx } = this, W = this.canvas.width, H = this.canvas.height;
      if (!W || !H) return;
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#c4d64c'); bg.addColorStop(0.55, '#b0ca3c'); bg.addColorStop(1, '#97b330');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      const glow = ctx.createRadialGradient(W * 0.5, H * 0.45, H * 0.1, W * 0.5, H * 0.5, W * 0.65);
      glow.addColorStop(0, 'rgba(255,255,200,0.16)'); glow.addColorStop(1, 'rgba(0,0,0,0.12)');
      ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
      const p = Math.min(W / (this.cols * 5 + (this.cols - 1) * 0.9 + 3), H / (this.rows * 8 + (this.rows - 1) * 1.6 + 3));
      const ox = (W - (this.cols * 5 + (this.cols - 1) * 0.9) * p) / 2, oy = (H - (this.rows * 8 + (this.rows - 1) * 1.6) * p) / 2;
      const dot = p * 0.84;
      for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
        const cx = ox + c * 5.9 * p, cy = oy + r * 9.6 * p;
        for (let y = 0; y < 8; y++) for (let x = 0; x < 5; x++) {
          ctx.fillStyle = `rgba(20,32,6,${0.07 + this.level[this.index(r, c, x, y)] * 0.83})`;
          ctx.fillRect(cx + x * p, cy + y * p, dot, dot);
        }
      }
    }
  }

  /* ---------- Philippine time, formatted like the reader ("%m/%d %I:%M:%S %p") ---------- */
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  const parts = () => { const o = {}; for (const p of fmt.formatToParts(new Date())) o[p.type] = p.value; return o; };
  const lcdTime = () => { const p = parts(); return `${p.month}/${p.day} ${p.hour}:${p.minute}:${p.second} ${(p.dayPeriod || '').toUpperCase()}`; };
  const clockTime = () => { const p = parts(); return `${p.hour}:${p.minute}:${p.second} ${(p.dayPeriod || '').toUpperCase()}`; };

  /* ---------- the reader's buzzer: 70 ms accepted, 180 ms rejected ---------- */
  let audio = null;
  function beep(ms) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      const t = audio.currentTime + 0.01, d = ms / 1000, o = audio.createOscillator(), g = audio.createGain();
      o.type = 'square'; o.frequency.value = 2300;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.035, t + 0.004);
      g.gain.setValueAtTime(0.035, t + d - 0.005); g.gain.linearRampToValueAtTime(0, t + d);
      o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + d + 0.03);
    } catch (error) { /* sound is optional */ }
  }

  /* ---------- first visit of the session: counter intro ---------- */
  function intro(root) {
    let seen = false;
    try { seen = sessionStorage.getItem('pk-intro') === '1'; sessionStorage.setItem('pk-intro', '1'); } catch (error) { seen = true; }
    if (seen || reduce.matches) { root.classList.add('pk-in'); return; }
    const veil = document.createElement('div');
    veil.className = 'pk-intro';
    veil.setAttribute('aria-hidden', 'true');
    veil.innerHTML = '<div class="pk-intro-top"><span>PhoneKeep</span><span>Calamba Institute · Calamba, Laguna</span></div><div class="pk-intro-word">Teacher access</div><div class="pk-intro-bottom"><span>Opening the classroom</span><b>000</b></div><i class="pk-intro-bar"></i>';
    document.body.appendChild(veil);
    const count = veil.querySelector('b'), bar = veil.querySelector('.pk-intro-bar');
    const start = performance.now(), dur = 1250;
    const step = now => {
      const t = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - t, 2.6);
      count.textContent = String(Math.round(e * 100)).padStart(3, '0');
      bar.style.transform = `scaleX(${e.toFixed(4)})`;
      if (t < 1) { requestAnimationFrame(step); return; }
      setTimeout(() => {
        veil.classList.add('pk-gone');
        root.classList.add('pk-in');
        setTimeout(() => veil.remove(), 1200);
      }, 180);
    };
    requestAnimationFrame(step);
    setTimeout(() => { if (veil.isConnected && !veil.classList.contains('pk-gone')) { veil.classList.add('pk-gone'); root.classList.add('pk-in'); setTimeout(() => veil.remove(), 1200); } }, 3500);
  }

  /* ---------- mount on the sign-in / first-time setup page ---------- */
  function mount({ setup = false } = {}) {
    const root = document.getElementById('pk-auth');
    const canvas = document.getElementById('pk-lcd');
    if (!root || !canvas) return null;
    const lcd = new DotLCD(canvas);
    const green = document.getElementById('pk-green'), red = document.getElementById('pk-red');
    const clock = document.getElementById('pk-clock');
    const form = document.getElementById('auth-form');
    const user = form && form.querySelector('[name="username"]');
    const pass = form && form.querySelector('[name="password"]');
    let busy = false, ledTimer = 0;

    const idle = () => {
      const who = user && user.value.trim() ? 'User: ' + user.value.trim() : (setup ? 'Create the teacher' : 'Please sign in');
      const key = pass && pass.value ? 'Password: ********' : (setup ? 'account' : '');
      lcd.setLines([setup ? 'First-time setup' : 'Teacher access', who, key, lcdTime()]);
    };
    const led = (which, ms = 2000) => {
      clearTimeout(ledTimer);
      green.classList.toggle('on', which === 'green');
      red.classList.toggle('on', which === 'red');
      if (which) ledTimer = setTimeout(() => { green.classList.remove('on'); red.classList.remove('on'); }, ms);
    };

    idle();
    if (user) user.addEventListener('input', () => { if (!busy) idle(); });
    if (pass) pass.addEventListener('input', () => { if (!busy) idle(); });

    const onResize = () => lcd.resize();
    window.addEventListener('resize', onResize);
    let timer = 0;
    const tickClock = () => {
      if (!root.isConnected) { clearInterval(timer); window.removeEventListener('resize', onResize); return; }
      if (clock) clock.textContent = clockTime();
      if (!busy) lcd.setLine(3, lcdTime());
    };
    timer = setInterval(tickClock, 1000);
    tickClock();

    if (window.matchMedia('(pointer: fine)').matches && !reduce.matches) {
      root.addEventListener('pointermove', e => {
        const r = root.getBoundingClientRect();
        root.style.setProperty('--mx', (e.clientX - r.left).toFixed(0) + 'px');
        root.style.setProperty('--my', (e.clientY - r.top).toFixed(0) + 'px');
      }, { passive: true });
    }

    intro(root);

    return {
      checking() { busy = true; led(''); lcd.setLines([setup ? 'Creating account' : 'Checking...', 'Please wait', '', lcdTime()]); },
      failed() {
        busy = false;
        lcd.setLines([setup ? 'Setup not finished' : 'Sign-in failed', 'See the message', 'below the form', lcdTime()]);
        led('red'); beep(180);
        clearTimeout(this.back); this.back = setTimeout(() => { if (!busy) idle(); }, 4000);
      },
      granted() { busy = true; lcd.setLines(['Access granted', 'Welcome, teacher', 'Opening dashboard', lcdTime()]); led('green'); beep(70); }
    };
  }

  window.PKScene = { mount };
})();
