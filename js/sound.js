// Звуки. Не файлы: рассчитываются один раз и дальше лежат в памяти, поэтому играют без задержки и без интернета.
// Только удары по дереву, без нот. Удар считается как в жизни: короткий толчок через сукно под фигурой раскачивает доску,
// а она глухо отзывается на нескольких частотах и сразу затихает.
// felt – длина толчка в секундах (чем длиннее, тем глуше), size – высота отзыва доски, ring – как долго она звучит, click – доля сухого щелчка
export const SOUND_THEMES = {
  'Дерево': { felt: .0012, size: 1, ring: 1, click: .16 },
  'Мягкая': { felt: .0021, size: .92, ring: .85, click: .05 },
  'Тяжёлая': { felt: .0014, size: .74, ring: 1.35, click: .12 },
};
export const SOUNDS = {
  move: 'Ход', capture: 'Взятие', check: 'Шах', mate: 'Мат', castle: 'Рокировка', promote: 'Превращение', draw: 'Ничья',
  select: 'Выбор фигуры', illegal: 'Нельзя', nav: 'Листание ходов',
};
const EVENTS = ['check', 'mate', 'promote', 'draw', 'illegal'];  // остальные – громкость ходов
const RATE = 44100;

// Отзыв доски: частота, время затухания, сила. Частоты не кратны друг другу, поэтому ноты не слышно
const BOARD = [[131, .030, .32], [197, .026, .6], [289, .022, .95], [412, .018, 1.15], [563, .014, 1], [787, .010, .72], [1130, .0068, .42], [1710, .0042, .2]];
const VARIANTS = 4;  // каждый удар чуть отличается от прошлого

function dice(seed) { let s = seed * 7919 + 13; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// Один удар: t – когда, gain – сила, size – высота (меньше – тяжелее), soft – насколько мягче обычного
function hit(b, t, theme, rnd, gain, { size = 1, soft = 1, click = 1 } = {}) {
  const near = (v, k) => v * (1 + (rnd() - .5) * 2 * k);
  const start = Math.floor(near(t, .04) * RATE), felt = Math.max(24, Math.floor(near(theme.felt * soft, .1) * RATE)), n = Math.floor(.24 * RATE);
  const push = new Float32Array(felt);
  for (let i = 0; i < felt; i++) push[i] = Math.sin(Math.PI * i / felt) ** 2 * (1 + (rnd() - .5) * .5) / felt;
  gain = near(gain, .07);
  for (const [freq, fade, amp] of BOARD) {
    const w = 2 * Math.PI * near(freq * size * theme.size, .035) / RATE, r = Math.exp(-1 / (near(fade, .12) * theme.ring * RATE));
    const c1 = 2 * r * Math.cos(w), c2 = -r * r, k = near(amp, .15) * gain * Math.sin(w) * .62;
    let y1 = 0, y2 = 0;
    for (let i = 0; i < n && start + i < b.length; i++) {
      const y = c1 * y1 + c2 * y2 + (i < felt ? push[i] : 0);
      y2 = y1; y1 = y;
      b[start + i] += y * k;
    }
  }
  // сухой шорох касания: шум без высоких частот, длится около 5 мс
  let a = 0, low = 0;
  for (let i = 0; i < .03 * RATE && start + i < b.length; i++) {
    a += (rnd() * 2 - 1 - a) * .22; low += (a - low) * .3;
    b[start + i] += low * theme.click * click * gain * 4 * Math.min(1, i / 30) * Math.exp(-i / (.0045 * RATE));
  }
}
// Фигура опускается не идеально ровно: сразу после удара доску касается второй край
const put = (b, t, theme, rnd, gain, o = {}) => { hit(b, t, theme, rnd, gain, o); hit(b, t + .013 + rnd() * .009, theme, rnd, gain * .22, { ...o, size: (o.size || 1) * 1.25, soft: 1.3 }); };

const RECIPES = {
  move: [.3, (b, t, r) => put(b, 0, t, r, .85)],
  capture: [.38, (b, t, r) => { hit(b, 0, t, r, .5, { size: 1.75, soft: .8, click: 1.8 }); put(b, .055, t, r, 1, { size: .9 }); }],
  castle: [.46, (b, t, r) => { put(b, 0, t, r, .85, { size: .92 }); put(b, .15, t, r, .75, { size: 1.08 }); }],
  check: [.42, (b, t, r) => { put(b, 0, t, r, .95, { size: 1.05, soft: .85 }); put(b, .105, t, r, .8, { size: 1.18, soft: .85 }); }],
  mate: [.95, (b, t, r) => { put(b, 0, t, r, 1, { size: .8 }); [[.27, .75], [.40, .5], [.49, .33], [.555, .2], [.60, .12]].forEach(([s, g]) => hit(b, s, t, r, g, { size: 1.12, soft: 1.1 })); }],  // король падает на доску
  promote: [.5, (b, t, r) => { put(b, 0, t, r, .65, { size: 1.2 }); put(b, .13, t, r, .95, { size: .85 }); }],
  draw: [.6, (b, t, r) => { put(b, 0, t, r, .6, { soft: 1.4 }); put(b, .23, t, r, .6, { soft: 1.4 }); }],
  select: [.14, (b, t, r) => hit(b, 0, t, r, .26, { size: 1.5, soft: 1.2, click: .6 })],
  illegal: [.32, (b, t, r) => { hit(b, 0, t, r, .6, { size: .7, soft: 2, click: .2 }); hit(b, .1, t, r, .5, { size: .66, soft: 2, click: .2 }); }],
  nav: [.16, (b, t, r) => hit(b, 0, t, r, .42, { size: 1.15, soft: 1.1, click: .7 })],
};
export function renderSound(name, themeName, variant = 0) {
  const [dur, draw] = RECIPES[name], dry = new Float32Array(Math.ceil((dur + .05) * RATE));
  draw(dry, SOUND_THEMES[themeName] || SOUND_THEMES['Дерево'], dice(variant * 31 + name.length * 101 + name.charCodeAt(0)));
  // стол и комната: несколько тихих глухих отражений
  const b = dry.slice();
  for (const [delay, gain] of [[.0071, .16], [.0127, .11], [.0213, .07], [.0341, .04]]) {
    const d = Math.floor(delay * RATE);
    let low = 0;
    for (let i = d; i < b.length; i++) { low += (dry[i - d] - low) * .12; b[i] += low * gain; }
  }
  const tail = Math.floor(.03 * RATE);
  for (let i = 0; i < b.length; i++) b[i] = Math.tanh(b[i]) * Math.min(1, (b.length - 1 - i) / tail);
  return b;
}

// Какой звук у хода: важное событие важнее обычного
export function soundOf(move, after) {
  if (after.isCheckmate()) return 'mate';
  if (after.isDraw()) return 'draw';
  if (after.isCheck()) return 'check';
  if (move.promotion) return 'promote';
  if (/[kq]/.test(move.flags)) return 'castle';
  return move.captured ? 'capture' : 'move';
}

export const sound = {
  settings: null, ctx: null, cache: new Map(), playing: null, at: 0, turn: 0,
  init(settings) {
    this.settings = settings;
    // браузер разрешает звук только после касания; готовим его заранее, чтобы первый ход не опоздал
    const wake = () => {
      if (!settings.sound) return;
      this.wake();
      Object.keys(RECIPES).forEach((name, i) => setTimeout(() => { for (let v = 0; v < VARIANTS; v++) this.buffer(name, v); }, 40 * i));  // по одному, чтобы касание не подвисало
    };
    for (const type of ['pointerdown', 'touchend', 'keydown']) addEventListener(type, wake, { capture: true, passive: true });
  },
  wake() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    this.ctx ||= new Ctx({ latencyHint: 'interactive' });
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});  // iPhone останавливает звук после звонка
    return this.ctx;
  },
  buffer(name, variant) {
    const theme = this.settings.soundTheme, key = `${theme}/${name}/${variant}`;
    if (!this.cache.has(key)) {
      const data = renderSound(name, theme, variant), b = this.ctx.createBuffer(1, data.length, RATE);
      b.copyToChannel ? b.copyToChannel(data, 0) : b.getChannelData(0).set(data);
      this.cache.set(key, b);
    }
    return this.cache.get(key);
  },
  volume(name) { const s = this.settings; return (s.volume / 100) ** 1.5 * (EVENTS.includes(name) ? s.volEvents : s.volMoves) / 100; },
  // level – доля громкости; одновременно звучит только один звук
  play(name, level = 1) {
    if (!this.settings?.sound || !RECIPES[name]) return false;
    const gain = this.volume(name) * level, now = performance.now();
    if (gain <= 0 || (name === 'nav' && now - this.at < 45) || !this.wake()) return false;
    this.at = now;
    const c = this.ctx, src = c.createBufferSource(), g = c.createGain();
    if (this.playing) {
      const p = this.playing.g.gain;
      p.cancelScheduledValues(c.currentTime);
      p.setTargetAtTime(0, c.currentTime, .008);
      try { this.playing.src.stop(c.currentTime + .05); } catch { /* уже закончился */ }
    }
    this.turn = (this.turn + 1 + Math.floor(Math.random() * (VARIANTS - 1))) % VARIANTS;  // тот же вариант два раза подряд не звучит
    src.buffer = this.buffer(name, this.turn);
    g.gain.value = gain;
    src.connect(g).connect(c.destination);
    const me = this.playing = { src, g, name };
    src.onended = () => { g.disconnect(); if (this.playing === me) this.playing = null; };
    src.start();
    return true;
  },
};
