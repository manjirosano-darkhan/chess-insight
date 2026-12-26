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

export class Board {
  constructor(el, { onMove, settings }) {
    Object.assign(this, { el, onMove, settings, flipped: false, chess: new Chess(), selected: null, last: null, category: null, arrows: [] });
    el.classList.add('board');
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Шахматная доска');
    el.addEventListener('pointerdown', e => this.down(e));
    el.addEventListener('pointermove', e => this.moveTo(e));
    el.addEventListener('pointerup', e => this.up(e));
    el.addEventListener('pointercancel', () => { this.drag = null; this.render(); });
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
    this.selected = this.drag = null;
    this.last = last;
    this.category = category;
    this.render(animate && this.settings.animate && last);
  }
  setArrows(arrows) { this.arrows = arrows; this.drawArrows(); }
  flip(v = !this.flipped) { this.flipped = v; this.render(); }

  render(animate) {
    const [light, dark] = THEMES[this.settings.theme] || THEMES['Графит'];
    this.el.style.setProperty('--light', light);
    this.el.style.setProperty('--dark', dark);
    const out = [], at = sq => { const [x, y] = this.xy(sq); return `transform:translate(${x * 100}%,${y * 100}%)`; };
    if (this.last) {
      const color = (this.category ? BY_KEY[this.category].color : '#E8C64A') + '99';
      for (const sq of [this.last.slice(0, 2), this.last.slice(2, 4)]) out.push(`<div style="${at(sq)};background:${color}"></div>`);
    }
    if (this.selected) out.push(`<div class="sel" style="${at(this.selected)}"></div>`);
    if (this.chess.isCheck()) out.push(`<div class="check" style="${at(this.chess.findPiece({ type: 'k', color: this.chess.turn() })[0])}"></div>`);
    if (this.settings.coords) for (let i = 0; i < 8; i++) {
      const rank = this.flipped ? i + 1 : 8 - i, file = 'abcdefgh'[this.flipped ? 7 - i : i];
      out.push(`<div class="coord" style="transform:translate(0,${i * 100}%);color:var(--${i % 2 ? 'light' : 'dark'})">${rank}</div>`);
      out.push(`<div class="coord file" style="transform:translate(${i * 100}%,700%);color:var(--${i % 2 ? 'dark' : 'light'})">${file}</div>`);
    }
    for (const row of this.chess.board()) for (const p of row) {
      if (p) out.push(`<div class="piece" data-sq="${p.square}" style="${at(p.square)};background-image:url(pieces/${p.color}${p.type.toUpperCase()}.svg)"></div>`);
    }
    if (this.selected && this.settings.legal) {
      const seen = new Set();
      for (const m of this.chess.moves({ square: this.selected, verbose: true })) {
        if (!seen.has(m.to)) out.push(`<div class="hint ${m.captured ? 'take' : ''}" style="${at(m.to)}"></div>`);
        seen.add(m.to);
      }
    }
    if (this.last && this.category) {
      const [x, y] = this.xy(this.last.slice(2, 4));
      out.push(`<div class="mark ${x === 7 ? 'right' : ''} ${y === 0 ? 'top' : ''}" style="${at(this.last.slice(2, 4))}">${badge(this.category)}</div>`);
    }
    this.el.innerHTML = out.join('') + '<svg class="arrows" viewBox="0 0 8 8"></svg>';
    this.drawArrows();
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const piece = this.el.querySelector(`[data-sq="${this.last.slice(2, 4)}"]`), [x, y] = this.xy(this.last.slice(0, 2));
      piece?.animate([{ transform: `translate(${x * 100}%,${y * 100}%)` }, { transform: piece.style.transform }], { duration: 160, easing: 'ease-out' });
    }
  }
  drawArrows() {
    const svg = this.el.querySelector('.arrows');
    if (!svg) return;
    svg.innerHTML = [...this.arrows].reverse().map(({ uci, opacity, width }) => {
      const [ax, ay] = this.xy(uci.slice(0, 2)), [bx, by] = this.xy(uci.slice(2, 4));
      const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, head = width * 2.4;
      const pt = (d, k) => `${(ax + .5 + ux * d - uy * k).toFixed(3)},${(ay + .5 + uy * d + ux * k).toFixed(3)}`;
      return `<polygon fill="#4E9AD6" opacity="${opacity}" points="${[pt(.25, width / 2), pt(len - head, width / 2), pt(len - head, width * 1.25), pt(len, 0),
        pt(len - head, -width * 1.25), pt(len - head, -width / 2), pt(.25, -width / 2)].join(' ')}"/>`;
    }).join('');
  }

  // Касание: перетаскивание или два нажатия
  down(e) {
    if (!e.isPrimary) return;
    const sq = this.squareAt(e), p = sq && this.chess.get(sq);
    if (p && p.color === this.chess.turn()) {
      this.again = this.selected === sq;
      this.selected = sq;
      this.render();
      this.drag = this.el.querySelector(`[data-sq="${sq}"]`);
      this.start = [e.clientX, e.clientY];
      this.moved = false;
      try { this.el.setPointerCapture(e.pointerId); } catch { /* указатель уже отпущен */ }
    } else if (this.selected && sq) this.attempt(this.selected, sq);
  }
  moveTo(e) {
    if (!this.drag) return;
    if (!this.moved && Math.hypot(e.clientX - this.start[0], e.clientY - this.start[1]) < 6) return;
    this.moved = true;
    this.drag.classList.add('drag');
    const b = this.el.getBoundingClientRect(), c = b.width / 8;
    this.drag.style.transform = `translate(${e.clientX - b.left - c / 2}px,${e.clientY - b.top - c / 2}px) scale(1.25)`;
  }
  up(e) {
    if (!this.drag) return;
    const sq = this.squareAt(e), from = this.selected;
    this.drag = null;
    if (this.moved && sq && sq !== from) this.attempt(from, sq);
    else { if (this.again && !this.moved) this.selected = null; this.render(); }
  }
  async attempt(from, to) {
    this.selected = null;
    const options = this.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
    this.render();
    if (!options.length) return;
    let promotion = '';
    if (options.length > 1) promotion = await this.askPromotion();
    if (promotion !== null) this.onMove(from + to + promotion);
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
