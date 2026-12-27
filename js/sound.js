// Звуки. Не файлы: каждый рассчитывается один раз и дальше лежит в памяти, поэтому играет без задержки и без интернета.
export const SOUND_THEMES = {
  'Дерево': { tones: [[1, 1], [2.76, .45], [5.4, .18]], pitch: 1, noise: .5, ring: .75 },
  'Мягкая': { tones: [[1, 1], [2, .18]], pitch: 1.12, noise: .14, ring: 1.1 },
  'Стекло': { tones: [[1, 1], [2.32, .5], [4.25, .3], [6.63, .12]], pitch: 2.1, noise: .2, ring: 1.5 },
};
export const SOUNDS = {
  move: 'Ход', capture: 'Взятие', check: 'Шах', mate: 'Мат', castle: 'Рокировка', promote: 'Превращение', draw: 'Ничья',
  select: 'Выбор фигуры', illegal: 'Нельзя', nav: 'Листание ходов',
};
const EVENTS = ['check', 'mate', 'promote', 'draw', 'illegal'];  // остальные – громкость ходов
const RATE = 44100;

// Удар фигуры о доску: короткий шорох и быстро гаснущие призвуки
function knock(b, t, theme, freq, gain, hard = 1) {
  const s = Math.floor(t * RATE), n = Math.floor(.22 * theme.ring * RATE);
  let low = 0, seed = 7;
  for (let i = 0; i < n && s + i < b.length; i++) {
    const x = i / RATE;
    let v = 0;
    theme.tones.forEach(([k, a], j) => { v += a * Math.sin(2 * Math.PI * freq * theme.pitch * k * x) * Math.exp(-x * (26 + 22 * j) / theme.ring); });
    seed = (seed * 16807) % 2147483647;
    low += (seed / 1073741823.5 - 1 - low) * .32 * hard;
    v = v * .5 + low * theme.noise * hard * Math.exp(-x * 170);
    b[s + i] += v * gain * Math.min(1, x / .0012);
  }
}
// Певучая нота
function tone(b, t, theme, freq, dur, gain) {
  const s = Math.floor(t * RATE), n = Math.floor(dur * RATE);
  for (let i = 0; i < n && s + i < b.length; i++) {
    const x = i / RATE;
    let v = 0;
    theme.tones.forEach(([, a], j) => { v += a * .8 ** j * Math.sin(2 * Math.PI * freq * (j + 1) * x) * Math.exp(-x * (3.2 + 2.5 * j) / dur); });
    b[s + i] += v * gain * Math.min(1, x / .006) * Math.min(1, (dur - x) / .03);
  }
}
const RECIPES = {
  move: [.3, (b, t) => knock(b, 0, t, 210, .85)],
  capture: [.36, (b, t) => { knock(b, 0, t, 330, .75, 1.6); knock(b, .045, t, 165, .95, 1.4); }],
  castle: [.55, (b, t) => { knock(b, 0, t, 175, .8); tone(b, .05, t, 262, .2, .1); knock(b, .15, t, 262, .85); }],
  check: [.6, (b, t) => { knock(b, 0, t, 230, .7); tone(b, .03, t, 740, .22, .26); tone(b, .14, t, 988, .4, .26); }],
  mate: [1.6, (b, t) => { knock(b, 0, t, 120, 1, 1.3); [[.04, 392], [.2, 311], [.36, 262]].forEach(([s, f]) => tone(b, s, t, f, .5, .26)); [131, 196, 262].forEach(f => tone(b, .55, t, f, 1, .2)); }],
  promote: [.85, (b, t) => { knock(b, 0, t, 210, .6); [523, 659, 784, 1047].forEach((f, i) => tone(b, .05 + i * .085, t, f, .4, .2)); }],
  draw: [.9, (b, t) => { [[0, 392], [0, 494], [.24, 392], [.24, 494]].forEach(([s, f]) => tone(b, s, t, f, .55, .18)); }],
  select: [.12, (b, t) => knock(b, 0, t, 620, .3, .5)],
  illegal: [.3, (b, t) => { tone(b, 0, t, 155, .11, .4); tone(b, .12, t, 131, .15, .4); }],
  nav: [.12, (b, t) => knock(b, 0, t, 430, .34, .4)],
};
export function renderSound(name, themeName) {
  const [dur, draw] = RECIPES[name], b = new Float32Array(Math.ceil(dur * RATE));
  draw(b, SOUND_THEMES[themeName] || SOUND_THEMES['Дерево']);
  const tail = Math.floor(.02 * RATE);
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
  settings: null, ctx: null, cache: new Map(), playing: null, at: 0,
  init(settings) {
    this.settings = settings;
    // браузер разрешает звук только после касания; готовим его заранее, чтобы первый ход не опоздал
    const wake = () => {
      if (!settings.sound) return;
      this.wake();
      Object.keys(RECIPES).forEach((name, i) => setTimeout(() => this.buffer(name), 30 * i));  // по одному, чтобы касание не подвисало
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
  buffer(name) {
    const theme = this.settings.soundTheme, key = `${theme}/${name}`;
    if (!this.cache.has(key)) {
      const data = renderSound(name, theme), b = this.ctx.createBuffer(1, data.length, RATE);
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
    src.buffer = this.buffer(name);
    g.gain.value = gain;
    src.connect(g).connect(c.destination);
    const me = this.playing = { src, g, name };
    src.onended = () => { g.disconnect(); if (this.playing === me) this.playing = null; };
    src.start();
    return true;
  },
};
