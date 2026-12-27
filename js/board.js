// Доска, значки категорий и график.
import { Chess } from '../lib/chess.js';
import { BY_KEY, evalCp } from './core.js';

const GLYPH = { brilliant: '!!', great: '!', difficult: '!?', tricky: '!?', inaccuracy: '?!', mistake: '?', blunder: '??' };
const star = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? 14 : 33, a = i * Math.PI / 5;
  return `${(50 + r * Math.sin(a)).toFixed(1)},${(52 - r * Math.cos(a)).toFixed(1)}`;
}).join(' ');
const SHAPE = {
  best: `<polygon points="${star}" fill="#fff"/>`,
  excellent: '<path fill="#fff" d="M20 46h13v31H20zM37 47l11-14 2-12c8-4 13 6 7 21h17c8 1 7 10 3 12 3 5 1 9-2 10 1 5-1 8-4 9 0 4-3 6-7 6H48l-11-5z"/>',
  book: '<path fill="#fff" d="M48 33c-8-7-18-7-28-4v41c10-3 20-2 28 5zM52 33c8-7 18-7 28-4v41c-10-3-20-2-28 5z"/>',
  good: '<path class="s" d="M28 53l15 14 29-33"/>', miss: '<path class="s" d="M33 33l34 34M67 33L33 67"/>',
  forced: '<path class="s" d="M26 50h46M54 31l19 19-19 19"/>',
};
export function badge(key, cls = '') {
  const c = BY_KEY[key];
  const inner = GLYPH[key]
    ? `<text x="50" y="73" text-anchor="middle" font-family="system-ui,-apple-system,'Segoe UI',sans-serif" font-weight="900" font-size="66" fill="#fff">${GLYPH[key]}</text>`
    : SHAPE[key].replace('class="s"', 'fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"');
  return `<svg class="badge ${cls}" viewBox="0 0 100 100" role="img" aria-label="${c.en} – ${c.ru}"><rect x="2" y="2" width="96" height="96" rx="30" fill="${c.color}"/>${inner}</svg>`;
}

export const THEMES = { 'Графит': ['#C9CDD2', '#6E7781'], 'Зелёная': ['#EBECD0', '#739552'], 'Дерево': ['#F0D9B5', '#B58863'], 'Синяя': ['#DEE3E6', '#8CA2AD'], 'Фиолетовая': ['#E6E0F0', '#8877B7'] };

const NS = 'http://www.w3.org/2000/svg', U = 100;  // внутренние единицы рисунка: одна клетка – 100, размер на экране не важен
const at = ([x, y]) => `translate(${x * 100}%,${y * 100}%)`;

export class Board {
  constructor(el, { onMove, settings, onEvent = () => {} }) {
    Object.assign(this, { el, onMove, onEvent, settings, flipped: false, chess: new Chess(), selected: null, last: null, category: null, arrows: [], pieces: new Map() });
    el.classList.add('board');
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Шахматная доска');
    const layer = name => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', `0 0 ${8 * U} ${8 * U}`); s.classList.add(name); return s; };
    this.under = layer('under');
    this.over = layer('over');
    this.box = document.createElement('div');
    this.box.className = 'pieces';
    this.mark = document.createElement('div');
    this.mark.className = 'mark';
    el.replaceChildren(this.under, this.box, this.over, this.mark);
    el.addEventListener('pointerdown', e => this.down(e));
    el.addEventListener('pointermove', e => this.moveTo(e));
    el.addEventListener('pointerup', e => this.up(e));
    el.addEventListener('pointercancel', () => this.release());
    el.addEventListener('contextmenu', e => { if (this.drag) e.preventDefault(); });
    if (window.ResizeObserver) new ResizeObserver(() => this.fit()).observe(el.parentElement);
    addEventListener('resize', () => this.fit());
  }
  // Сторона доски делится на 8 без остатка в настоящих пикселях экрана: все клетки одинаковые, границы резкие
  fit() {
    const box = this.el.parentElement, css = getComputedStyle(box), dpr = window.devicePixelRatio || 1;
    const room = box.getBoundingClientRect().width - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);  // clientWidth округляет
    const size = Math.floor(room * dpr / 8 + .001) * 8 / dpr;
    if (!(size > 0) || (size === this.size && room === this.room)) return;
    Object.assign(this, { size, room });
    this.el.style.width = this.el.style.height = `${size}px`;
    this.el.style.marginLeft = `${Math.round((room - size) / 2 * dpr) / dpr}px`;
    this.drawUnder();
  }
  xy(sq) {
    const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
    return this.flipped ? [7 - f, r] : [f, 7 - r];
  }
  squareAt(e) {
    const b = this.el.getBoundingClientRect();
    let x = Math.floor((e.clientX - b.left) / b.width * 8), y = Math.floor((e.clientY - b.top) / b.height * 8);
    if (x < 0 || y < 0 || x > 7 || y > 7) return null;
    if (this.flipped) { x = 7 - x; y = 7 - y; }
    return 'abcdefgh'[x] + (8 - y);
  }
  set(fen, last = null, category = null, animate = true) {
    this.chess = new Chess(fen);
    this.release(false);
    this.selected = null;
    this.last = last;
    this.category = category;
    this.render(animate && this.settings.animate);
  }
  setArrows(arrows) { this.arrows = arrows; this.drawOver(); }
  flip(v = !this.flipped) { this.flipped = v; this.render(); }

  render(animate = false) {
    this.drawUnder();
    this.drawPieces(animate);
    this.drawOver();
    this.mark.hidden = !(this.last && this.category);
    if (!this.mark.hidden) {
      const p = this.xy(this.last.slice(2, 4));
      this.mark.className = `mark ${p[0] === 7 ? 'right' : ''} ${p[1] === 0 ? 'top' : ''}`;
      this.mark.style.transform = at(p);
      this.mark.innerHTML = badge(this.category);
    }
  }
  // Клетки, подсветка и координаты – один рисунок, поэтому они не могут разойтись
  drawUnder() {
    const [light, dark] = THEMES[this.settings.theme] || THEMES['Графит'];
    const rect = ([x, y], attrs) => `<rect x="${x * U}" y="${y * U}" width="${U}" height="${U}" ${attrs}/>`;
    let d = '';
    for (let i = 0; i < 64; i++) if ((i + (i >> 3)) % 2) d += `M${i % 8 * U} ${(i >> 3) * U}h${U}v${U}h${-U}z`;
    let out = `<g shape-rendering="crispEdges"><rect width="${8 * U}" height="${8 * U}" fill="${light}"/><path d="${d}" fill="${dark}"/>`;
    if (this.last) {
      const color = this.category ? BY_KEY[this.category].color : '#E8C64A';
      out += rect(this.xy(this.last.slice(0, 2)), `fill="${color}" fill-opacity=".48"`) + rect(this.xy(this.last.slice(2, 4)), `fill="${color}" fill-opacity=".68"`);
    }
    if (this.selected) out += rect(this.xy(this.selected), 'fill="#81B64C" fill-opacity=".62"');
    if (this.target) { const [x, y] = this.xy(this.target); out += `<rect x="${x * U + 4}" y="${y * U + 4}" width="${U - 8}" height="${U - 8}" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="8"/>`; }
    out += '</g>';
    if (this.chess.isCheck()) {
      out += '<defs><radialGradient id="check"><stop offset=".25" stop-color="#E3392D"/><stop offset=".75" stop-color="#E3392D" stop-opacity=".6"/><stop offset="1" stop-color="#E3392D" stop-opacity="0"/></radialGradient></defs>'
        + rect(this.xy(this.chess.findPiece({ type: 'k', color: this.chess.turn() })[0]), 'fill="url(#check)"');
    }
    if (this.settings.coords) {
      const size = Math.min(26, Math.max(17, 9 / ((this.size || 400) / 8) * U)), text = (x, y, i, anchor, s) => `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="${i ? light : dark}">${s}</text>`;
      out += `<g font-size="${size.toFixed(1)}" font-weight="700" font-family="system-ui,-apple-system,'Segoe UI',sans-serif">`;
      for (let i = 0; i < 8; i++) {
        out += text(4, i * U + size * .92, i % 2, 'start', this.flipped ? i + 1 : 8 - i);
        out += text((i + 1) * U - 4, 8 * U - 5, i % 2 === 0, 'end', 'abcdefgh'[this.flipped ? 7 - i : i]);
      }
      out += '</g>';
    }
    this.under.innerHTML = out;
  }
  // Фигуры не пересоздаются, а переезжают: так движение плавное, а рокировка двигает сразу обе
  drawPieces(animate) {
    const next = new Map(), free = new Map(this.pieces), moved = [];
    for (const row of this.chess.board()) for (const p of row) if (p) next.set(p.square, p.color + p.type.toUpperCase());
    const result = new Map(), wait = [];
    for (const [sq, kind] of next) {
      const el = free.get(sq);
      if (el?.dataset.kind === kind) { result.set(sq, el); free.delete(sq); } else wait.push([sq, kind]);
    }
    for (const [sq, kind] of wait) {
      const same = [...free].filter(([, el]) => el.dataset.kind === kind).map(([k]) => k);
      const ends = this.last ? [this.last.slice(0, 2), this.last.slice(2, 4)] : [];
      let from = same.find(k => ends.includes(k) && ends.includes(sq)) || same[0];
      // превращение вперёд и назад: фигура сменилась, но путь тот же
      if (!from && ends.includes(sq)) from = ends.find(k => k !== sq && free.get(k)?.dataset.kind[0] === kind[0]);
      let el = from && free.get(from);
      if (el) { free.delete(from); moved.push([el, from]); } else { el = document.createElement('div'); this.box.append(el); }
      el.dataset.kind = kind;
      el.className = 'piece';
      el.style.backgroundImage = `url(pieces/${kind}.svg)`;
      result.set(sq, el);
    }
    for (const el of free.values()) el.remove();
    const start = moved.map(([el]) => el.style.transform);
    for (const [sq, el] of result) { el.dataset.sq = sq; el.style.transform = at(this.xy(sq)); }
    this.pieces = result;
    if (animate && moved.length <= 4 && !matchMedia('(prefers-reduced-motion: reduce)').matches) moved.forEach(([el], i) => {
      if (el.dataset.sq === this.dropped) return;  // уже перенесена пальцем
      el.classList.add('moving');
      el.animate([{ transform: start[i] }, { transform: el.style.transform }], { duration: 190, easing: 'cubic-bezier(.25,.8,.35,1)' }).finished
        .catch(() => {}).then(() => el.classList.remove('moving'));
    });
    this.dropped = null;
  }
  drawOver() {
    let out = '';
    if (this.selected && this.settings.legal) {
      const seen = new Set();
      for (const m of this.chess.moves({ square: this.selected, verbose: true })) {
        if (seen.has(m.to)) continue;
        seen.add(m.to);
        const [x, y] = this.xy(m.to);
        out += `<circle cx="${(x + .5) * U}" cy="${(y + .5) * U}" ${m.captured ? 'r="43" fill="none" stroke="#000" stroke-opacity=".42" stroke-width="9"' : 'r="15" fill="#000" fill-opacity=".38"'}/>`;
      }
    }
    // слабые варианты ниже, лучший сверху; наконечники на одной клетке не слипаются
    const list = this.arrows, reach = list.map((a, i) => list.some((b, j) => j !== i && b.uci.slice(2, 4) === a.uci.slice(2, 4)) ? 20 : 4);
    out += list.map(({ uci, opacity, width }, i) => {
      const a = this.xy(uci.slice(0, 2)), b = this.xy(uci.slice(2, 4)), dx = (b[0] - a[0]) * U, dy = (b[1] - a[1]) * U, full = Math.hypot(dx, dy);
      const w = width * U / 2, len = full - reach[i], head = w * 4.2, from = 30;
      const points = [[from, w], [len - head, w], [len - head * 1.12, w * 2.7], [len, 0], [len - head * 1.12, -w * 2.7], [len - head, -w], [from, -w]].map(p => p.map(v => v.toFixed(1)).join()).join(' ');
      return `<polygon transform="translate(${(a[0] + .5) * U} ${(a[1] + .5) * U}) rotate(${(Math.atan2(dy, dx) * 180 / Math.PI).toFixed(2)})" points="${points}" opacity="${opacity}" fill="#3F93D6" stroke="#12324B" stroke-opacity=".55" stroke-width="2.500" stroke-linejoin="round"/>`;
    }).reverse().join('');
    this.over.innerHTML = out;
  }

  // Касание: перетаскивание или два нажатия
  down(e) {
    if (!e.isPrimary || e.button > 0) return;
    const sq = this.squareAt(e), p = sq && this.chess.get(sq);
    if (p && p.color === this.chess.turn()) {
      this.again = this.selected === sq;
      this.selected = sq;
      this.drawUnder();
      this.drawOver();
      if (!this.again) this.onEvent('select');
      this.drag = this.pieces.get(sq);
      this.start = [e.clientX, e.clientY];
      this.moved = false;
      try { this.el.setPointerCapture(e.pointerId); } catch { /* указатель уже отпущен */ }
    } else if (this.selected && sq) this.attempt(this.selected, sq);
  }
  moveTo(e) {
    if (!this.drag) return;
    if (!this.moved && Math.hypot(e.clientX - this.start[0], e.clientY - this.start[1]) < 5) return;
    this.moved = true;
    // центр фигуры точно под пальцем; размер увеличивается настоящий, а не растягиванием, поэтому нет мыла
    const b = this.el.getBoundingClientRect(), side = b.width / 8 * 1.25;
    this.drag.classList.add('drag');
    this.drag.style.width = this.drag.style.height = '15.625%';
    this.drag.style.transform = `translate(${e.clientX - b.left - side / 2}px,${e.clientY - b.top - side / 2}px)`;
    const target = this.squareAt(e);
    if (target !== this.target) { this.target = target; this.drawUnder(); }
  }
  release(redraw = true) {
    const el = this.drag;
    this.drag = this.target = null;
    if (!el) return;
    el.classList.remove('drag');
    el.style.width = el.style.height = '';
    if (redraw) { el.style.transform = at(this.xy(el.dataset.sq)); this.drawUnder(); }
  }
  up(e) {
    if (!this.drag) return;
    const sq = this.squareAt(e), from = this.selected, moved = this.moved;
    this.release();
    if (moved && sq && sq !== from) this.attempt(from, sq, true);
    else if (this.again && !moved) { this.selected = null; this.drawUnder(); this.drawOver(); }
  }
  async attempt(from, to, dropped = false) {
    this.selected = null;
    const options = this.chess.moves({ square: from, verbose: true }).filter(m => m.to === to), fen = this.chess.fen();
    this.drawUnder();
    this.drawOver();
    if (!options.length) { this.onEvent('illegal'); return; }
    let promotion = '';
    if (options.length > 1) promotion = await this.askPromotion();
    if (promotion === null || this.chess.fen() !== fen) return;
    this.dropped = dropped ? to : null;
    this.onMove(from + to + promotion);
  }
  askPromotion() {
    return new Promise(resolve => {
      const d = document.createElement('dialog'), color = this.chess.turn();
      d.style.cssText = 'border:0;border-radius:14px;background:#34383D;padding:10px';
      d.innerHTML = [['q', 'Ферзь'], ['r', 'Ладья'], ['b', 'Слон'], ['n', 'Конь']]
        .map(([k, name]) => `<button value="${k}" aria-label="${name}" style="padding:4px"><img src="pieces/${color}${k.toUpperCase()}.svg" width="56" height="56" alt=""></button>`).join(' ');
      let answer = null;
      d.onclick = e => { const b = e.target.closest('button'); if (b) answer = b.value; if (b || e.target === d) d.close(); };
      d.onclose = () => { d.remove(); resolve(answer); };
      document.body.append(d);
      d.showModal();
    });
  }
}

// График преимущества: вверх – перевес белых
export function graphSvg(session, ply) {
  const n = session.moves.length, x = i => i / Math.max(1, n) * 300, y = v => 42 - v / 1000 * 38;
  const pts = session.fens.map((_, i) => session.positions[i] && [x(i), y(evalCp(session.positions[i].eval))]).filter(Boolean);
  if (pts.length < 2) return '';
  const line = pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ');
  const area = `${pts[0][0].toFixed(1)},42 ${line} ${pts.at(-1)[0].toFixed(1)},42`;
  const dots = Object.values(session.reports).filter(r => ['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(r.category))
    .map(r => `<ellipse cx="${x(r.ply + 1).toFixed(1)}" cy="${y(evalCp(r.evalAfter)).toFixed(1)}" rx="2.6" ry="3" fill="${BY_KEY[r.category].color}"/>`).join('');
  return `<defs><clipPath id="up"><rect width="300" height="42"/></clipPath><clipPath id="dn"><rect y="42" width="300" height="42"/></clipPath></defs>
    <polygon points="${area}" fill="#DCDEE1" clip-path="url(#up)"/><polygon points="${area}" fill="#0E0F10" clip-path="url(#dn)"/>
    <line x2="300" y1="42" y2="42" stroke="#6A7077" stroke-width=".6"/>${dots}
    <line class="cur" x1="${x(ply)}" x2="${x(ply)}" y2="84" stroke="#E8C64A" stroke-width="1.4"/>`;
}
