// Оценки, правила 13 категорий, объяснения и точность. Перенос модулей core, classifier, explain и session
// из программы для Windows: при изменении правил меняйте оба места и запускайте tests.html.
import { Chess } from '../lib/chess.js';

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const CATEGORIES = [
  ['brilliant', 'Brilliant', 'Блестящий', '#26C2A3', 'Корректная жертва фигуры, которая сохраняет или даёт преимущество.'],
  ['great', 'Great', 'Замечательный', '#749BBF', 'Единственный сильный ход: остальные заметно хуже.'],
  ['difficult', 'Difficult', 'Сложный', '#C7609F', 'Лучший ход, который движок находит только при глубоком расчёте.'],
  ['best', 'Best', 'Лучший', '#81B64C', 'Первый выбор движка.'],
  ['excellent', 'Excellent', 'Прекрасный', '#95BB4A', 'Почти не уступает лучшему ходу.'],
  ['good', 'Good', 'Хороший', '#95AF8A', 'Крепкий ход с небольшой потерей.'],
  ['book', 'Book', 'Книжный', '#C79A78', 'Ход из дебютной теории.'],
  ['forced', 'Forced', 'Вынужденный', '#8E9297', 'Единственный возможный по правилам ход.'],
  ['tricky', 'Tricky', 'Хитрый', '#7B61FF', 'Ставит ловушку: естественный ответ соперника ошибочен.'],
  ['inaccuracy', 'Inaccuracy', 'Неточность', '#F2BE3A', 'Небольшая потеря шансов.'],
  ['mistake', 'Mistake', 'Ошибка', '#F59A52', 'Заметная потеря шансов.'],
  ['miss', 'Miss', 'Упущенный шанс', '#FF7769', 'Не использована ошибка соперника или пропущен мат.'],
  ['blunder', 'Blunder', 'Зевок', '#D9362B', 'Грубая ошибка, меняющая ход партии.'],
].map(([key, en, ru, color, about]) => ({ key, en, ru, color, about }));
export const BY_KEY = Object.fromEntries(CATEGORIES.map(c => [c.key, c]));
export const ERRORS = ['inaccuracy', 'mistake', 'miss', 'blunder'];
export const TAGS = {
  missed_mate: 'Пропущенный мат', allowed_mate: 'Допущенный мат', hung_piece: 'Потеря материала',
  missed_material: 'Невыигранный материал', positional: 'Позиционная ошибка',
};

// ---------- Оценки (всегда с точки зрения белых) ----------
export const winPercent = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-2000, Math.min(2000, cp)))) - 1);

export function makeEval({ cp = null, mate = null, win = null }) {
  if (win === null) win = mate ? (mate > 0 ? 100 : 0) : winPercent(cp || 0);
  return { cp, mate, win };
}
export const evalCp = ev => ev.mate !== null ? (ev.win > 50 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, ev.cp));

export function evalText(ev) {
  if (!ev) return '–';
  if (ev.mate === 0) return 'Мат';
  if (ev.mate !== null) return `${ev.mate > 0 ? '+' : '−'}M${Math.abs(ev.mate)}`;
  const v = ev.cp / 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`;
}

export const moveAccuracy = loss => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, loss)) - 3.1669));

export function gameAccuracy(wins, white) {
  const n = wins.length - 1;
  if (n < 1) return null;
  const size = Math.max(2, Math.min(8, Math.floor(n / 10)));
  const accs = [], weights = [];
  for (let i = 0; i < n; i++) {
    if ((i % 2 === 0) !== white) continue;
    const loss = white ? wins[i] - wins[i + 1] : wins[i + 1] - wins[i];
    const start = Math.max(0, Math.min(i + 2 - size, wins.length - size));
    const window = wins.slice(start, start + size);
    const mean = window.reduce((a, b) => a + b, 0) / window.length;
    const dev = Math.sqrt(window.reduce((a, w) => a + (w - mean) ** 2, 0) / window.length);
    accs.push(moveAccuracy(loss));
    weights.push(Math.max(0.5, Math.min(12, dev)));
  }
  if (!accs.length) return null;
  const weighted = accs.reduce((a, x, i) => a + x * weights[i], 0) / weights.reduce((a, b) => a + b, 0);
  const harmonic = accs.length / accs.reduce((a, x) => a + 1 / Math.max(x, 1), 0);
  return Math.round((weighted + harmonic) * 5) / 10;
}

// ---------- Работа с позицией ----------
export const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
export const uciOf = m => m.from + m.to + (m.promotion || '');
export const parseUci = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

export function tryMove(chess, uci) {
  try { return chess.move(parseUci(uci)); } catch { return null; }
}
export function sanOf(fen, uci) {
  const m = tryMove(new Chess(fen), uci);
  return m ? m.san : uci;
}

// Выгода стороны, чья очередь хода, от разменов на поле
export function captureGain(chess, square) {
  const target = chess.get(square);
  if (!target || target.type === 'k') return 0;
  const caps = chess.moves({ verbose: true }).filter(m => m.to === square && m.captured);
  if (!caps.length) return 0;
  const move = caps.reduce((a, b) => VALUES[b.piece] < VALUES[a.piece] ? b : a);
  chess.move({ from: move.from, to: move.to, promotion: move.promotion });
  const gain = Math.max(0, VALUES[target.type] - captureGain(chess, square));
  chess.undo();
  return gain;
}

// Самая дорогая потеря (не пешка) стороны, которая только что сходила
export function hanging(chess) {
  let gain = 0, square = null;
  const turn = chess.turn();
  for (const row of chess.board()) for (const p of [...row].reverse()) {
    if (!p || p.color === turn || p.type === 'p' || p.type === 'k') continue;
    const g = captureGain(chess, p.square);
    if (g > gain) { gain = g; square = p.square; }
  }
  return { gain, square };
}

function passMove(fen) {
  const f = fen.split(' ');
  f[1] = f[1] === 'w' ? 'b' : 'w';
  f[3] = '-';
  return new Chess(f.join(' '));
}

// ---------- Правила категорий ----------
export const T = {
  excellent: 2, good: 5, inaccuracy: 10, mistake: 20,
  greatGap: 10,
  difficultDepth: 10, difficultGap: 3, difficultMinMoves: 8,
  trickyGap: 15, trickyMaxLoss: 5,
  sacrifice: 2, brilliantMaxLoss: 2, brilliantMinWin: 50, brilliantMaxAlternative: 90,
  missOpponentGift: 10, missMateIn: 5, missMinWin: 40,
};

export class Context {
  constructor({ fen, move, before, after, isBook = false, prevWin = null, prevMove = null }) {
    Object.assign(this, { fen, uci: move, before, after, isBook, prevWin, prevMove });
    this.board = new Chess(fen);
    this.white = this.board.turn() === 'w';
    this.legal = this.board.moves().length;
    this.inCheck = this.board.isCheck();
    this.child = new Chess(fen);
    this.move = this.child.move(parseUci(move));
    this.childFen = this.child.fen();
    this.mated = this.child.isCheckmate();
    const lines = before.lines;
    this.best = lines.length ? lines[0].move : null;
    this.winBefore = this.pov(before.eval);
    this.winAfter = this.pov(after.eval);
    this.isBest = move === this.best || this.mated;
    this.loss = this.isBest ? 0 : Math.max(0, this.winBefore - this.winAfter);
    this.cpLoss = this.isBest ? 0 : Math.max(0, (evalCp(before.eval) - evalCp(after.eval)) * (this.white ? 1 : -1));
    this.secondWin = lines.length > 1 ? this.pov(lines[1].eval) : null;
    this.gap = this.secondWin === null ? 0 : this.winBefore - this.secondWin;
    this.captured = this.move.captured ? VALUES[this.move.captured] : 0;
  }
  pov(ev) { return this.white ? ev.win : 100 - ev.win; }
  mateForMe(ev) { return ev.mate && (ev.mate > 0) === this.white ? Math.abs(ev.mate) : null; }
  get obvious() {
    if (!this.move.captured) return false;
    if (this.prevMove && this.prevMove.slice(2, 4) === this.move.to) return true;
    return this.captured >= 3 && captureGain(this.child, this.move.to) === 0;
  }
  get lost() { return this._lost ??= hanging(this.child); }
}

function brilliant(c) {
  if (c.loss > T.brilliantMaxLoss || c.winAfter < T.brilliantMinWin) return false;
  if (c.secondWin === null || c.secondWin > T.brilliantMaxAlternative) return false;
  const { gain, square } = c.lost;
  if (gain - c.captured < T.sacrifice) return false;
  // Фигура, которая висела ещё до хода, – не жертва этого хода
  return !(square !== c.move.to && !c.inCheck && captureGain(passMove(c.fen), square) >= gain);
}
const great = c => c.isBest && c.gap >= T.greatGap && c.winAfter >= T.missMinWin && !c.obvious;
const difficult = c => c.isBest && !c.obvious && c.legal >= T.difficultMinMoves
  && (c.before.stable_depth || 0) >= T.difficultDepth && c.gap >= T.difficultGap;
function tricky(c) {
  const { lines, early } = c.after;
  if (c.loss > T.trickyMaxLoss || lines.length < 2 || !early || early === lines[0].move) return false;
  return c.pov(lines[1].eval) - c.pov(lines[0].eval) >= T.trickyGap;
}
function missedMate(c) {
  const mate = c.mateForMe(c.before.eval);
  if (!mate || c.mated) return false;
  return mate === 1 || (mate <= T.missMateIn && c.mateForMe(c.after.eval) === null);
}
function miss(c) {
  if (c.winAfter < T.missMinWin) return false;
  const gift = c.prevWin !== null && c.winBefore - c.prevWin >= T.missOpponentGift;
  return missedMate(c) || (gift && c.loss >= T.inaccuracy);
}

const RULES = [
  ['forced', c => c.legal === 1], ['miss', miss], ['brilliant', brilliant], ['great', great], ['difficult', difficult],
  ['tricky', tricky], ['best', c => c.isBest], ['excellent', c => c.loss < T.excellent], ['good', c => c.loss < T.good],
  ['inaccuracy', c => c.loss < T.inaccuracy], ['mistake', c => c.loss < T.mistake], ['blunder', () => true],
];
// Book определяет только дебютная база, оценка движка хранится отдельно
export function classify(c) {
  const quality = RULES.find(([, rule]) => rule(c))[0];
  return [c.isBook ? 'book' : quality, quality];
}

// ---------- Объяснения ----------
const ACC = { p: 'пешку', n: 'коня', b: 'слона', r: 'ладью', q: 'ферзя' };

function material(chess, color) {
  let total = 0;
  for (const row of chess.board()) for (const p of row) {
    if (p && p.type !== 'k') total += VALUES[p.type] * (p.color === color ? 1 : -1);
  }
  return total;
}
function lineSwing(fen, pv, white, plies = 7) {
  const b = new Chess(fen), color = white ? 'w' : 'b';
  const start = material(b, color);
  let quiet = start, broken = false;
  for (const uci of pv.slice(0, plies)) {
    const before = material(b, color);
    const m = tryMove(b, uci);
    if (!m) { broken = true; break; }
    if (!m.captured && !m.promotion) quiet = before;
  }
  if (!broken && pv.length <= plies) quiet = material(b, color);
  return quiet - start;
}
export function sanLine(fen, pv, limit = 8) {
  const b = new Chess(fen), parts = [];
  pv.slice(0, limit).some((uci, i) => {
    const white = b.turn() === 'w', n = b.moveNumber();
    const m = tryMove(b, uci);
    if (!m) return true;
    if (white) parts.push(`${n}.`); else if (i === 0) parts.push(`${n}…`);
    parts.push(m.san);
    return false;
  });
  return parts.join(' ');
}
const amount = n => n >= 9 ? 'ферзя или равноценный материал' : n >= 5 ? 'ладью или равноценный материал'
  : n >= 3 ? 'фигуру' : n === 2 ? 'качество или две пешки' : 'пешку';

const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
function positives(c) {
  if (c.mated) return ['Мат!'];
  const m = c.move, out = [];
  if (/[kq]/.test(m.flags)) out.push('уводит короля в безопасность и вводит ладью в игру');
  if (m.promotion) out.push('превращает пешку');
  if (m.flags.includes('e')) out.push('берёт пешку на проходе');
  else if (m.captured) out.push(`берёт ${ACC[m.captured]}`);
  if (c.child.isCheck()) out.push('даёт шах');
  if ('nb'.includes(m.piece) && m.from[1] === (c.white ? '1' : '8') && c.board.moveNumber() <= 15) out.push('развивает фигуру');
  if (m.piece === 'p' && /^[de][45]$/.test(m.to)) out.push('занимает центр');
  else if (m.piece === 'n') {
    const hits = KNIGHT.filter(([x, y]) => {
      const f = m.to.charCodeAt(0) - 97 + x, r = +m.to[1] + y;
      return (f === 3 || f === 4) && (r === 4 || r === 5);
    });
    if (hits.length >= 2) out.push('контролирует центральные поля');
  }
  if (!'pk'.includes(m.piece) && !c.inCheck) {
    const was = hanging(passMove(c.fen));
    if (was.square === m.from && c.lost.gain < was.gain) out.push(`уводит ${ACC[m.piece]} из-под удара`);
  }
  return out;
}

export function explain(c, category, quality) {
  const lines = c.before.lines, san = c.move.san;
  const bestSan = c.best ? sanOf(c.fen, c.best) : '';
  let text = [], tag = null;
  if (ERRORS.includes(quality)) {
    const reply = c.after.lines[0] || null;
    const replySan = reply ? sanOf(c.childFen, reply.move) : '';
    const against = c.after.eval.mate;
    const gotMated = !!against && (against > 0) !== c.white;
    const swingAfter = c.captured + (reply ? lineSwing(c.childFen, reply.pv, c.white) : 0);
    const swingBest = lines.length ? lineSwing(c.fen, lines[0].pv, c.white) : 0;
    if (missedMate(c)) {
      tag = 'missed_mate';
      const n = c.mateForMe(c.before.eval);
      text.push(`Пропущен мат ${n === 1 ? 'в один ход' : n < 5 ? `в ${n} хода` : `в ${n} ходов`}: ${bestSan}.`);
      if (c.winAfter > 90) text.push('Позиция при этом остаётся выигранной.');
    } else if (gotMated && c.winBefore > 5) {
      tag = 'allowed_mate';
      text.push(`Ход допускает форсированный мат: ${replySan} (${evalText(c.after.eval)}).`);
    } else if (swingAfter <= -1) {
      tag = 'hung_piece';
      text.push(`После ${replySan} соперник выигрывает ${amount(-swingAfter)}.`);
    } else if (swingBest - swingAfter >= 1 && swingBest >= 1) {
      tag = 'missed_material';
      text.push(`Упущена возможность выиграть ${amount(swingBest)}: ${bestSan}.`);
    } else {
      tag = 'positional';
      text.push(`Материал не теряется, но позиция ухудшается: ${evalText(c.before.eval)} → ${evalText(c.after.eval)}.`);
      if (replySan) text.push(`Сильный ответ соперника: ${replySan}.`);
    }
    if (quality === 'miss' && tag !== 'missed_mate') text.push('Соперник только что ошибся, но ошибка осталась без наказания.');
    if (bestSan && tag !== 'missed_mate' && tag !== 'missed_material') text.push(`Лучше было ${bestSan}.`);
  } else {
    const good = positives(c);
    let lead;
    if (quality === 'brilliant') {
      const p = c.child.get(c.lost.square);
      lead = `${san} – корректная жертва: соперник может взять ${p ? ACC[p.type] : 'фигуру'}, но это не помогает ему.`;
    } else if (quality === 'tricky') {
      lead = `Ловушка: напрашивается ${sanOf(c.childFen, c.after.early)}, но единственный верный ответ – ${sanOf(c.childFen, c.after.lines[0].move)}.`;
    } else {
      lead = {
        great: `Единственный сильный ход: следующий по силе хуже на ${c.gap.toFixed(0)}% шансов.`,
        difficult: `Трудный для поиска ход: движок признал его лучшим только с глубины ${c.before.stable_depth || 0}.`,
        forced: 'Единственный возможный ход: других по правилам нет.',
        best: 'Лучший ход по оценке движка.',
        excellent: 'Почти не уступает лучшему ходу.',
        good: `Крепкий ход, небольшая потеря: ${c.loss.toFixed(1)}% шансов.`,
      }[quality];
    }
    text.push(lead);
    if (good[0] === 'Мат!') text = ['Мат! Партия окончена.'];
    else if (good.length) text.push(`Ход ${good.join(', ')}.`);
    if (bestSan && !c.isBest) text.push(`Первый выбор движка – ${bestSan}.`);
  }
  if (category === 'book') text.unshift('Теоретический ход.');
  return [text.join(' '), tag];
}

// ---------- Партия в работе ----------
export class Session {
  constructor(game, openings) {
    this.game = game;
    this.moves = game.moves;
    this.positions = game.positions ||= {};
    this.fens = [game.startFen];
    this.sans = [];
    const b = new Chess(game.startFen);
    for (const uci of this.moves) {
      this.sans.push(b.move(parseUci(uci)).san);
      this.fens.push(b.fen());
    }
    this.theory = openings.study(this.fens, this.moves);
    this.reports = {};
    this.moves.forEach((_, i) => this.review(i));
  }
  whiteToMove(ply) { return this.fens[ply].split(' ')[1] === 'w'; }
  moveNumber(ply) { return +this.fens[ply].split(' ')[5]; }
  label(ply) { return `${this.moveNumber(ply)}${this.whiteToMove(ply) ? '.' : '…'} ${this.sans[ply]}`; }
  get missing() { return this.fens.map((_, i) => i).filter(i => !this.positions[i]); }
  todo(mode) { return mode === 'deep' ? this.fens.map((_, i) => i).filter(i => !this.positions[i]?.deep) : this.missing; }
  // Каким режимом посчитана вся партия; null – посчитана не вся
  get mode() { return this.missing.length ? null : this.todo('deep').length ? 'quick' : 'deep'; }
  // Обычная достигнутая глубина и число перепроверенных позиций
  get depths() {
    const all = Object.values(this.positions).filter(p => p.lines.length), sorted = all.map(p => p.depth).sort((a, b) => a - b);
    return { usual: sorted[sorted.length >> 1] || 0, checked: all.filter(p => p.checked).length };
  }
  // Позиции, от которых зависят спорные категории: особые ходы, ошибки и потери у самой границы категорий
  critical() {
    const weight = new Map();
    for (const r of Object.values(this.reports)) {
      if (r.quality === 'forced') continue;
      const edge = Math.min(...[T.excellent, T.good, T.inaccuracy, T.mistake].map(t => Math.abs(r.winLoss - t)));
      let w = ['brilliant', 'great', 'difficult', 'tricky', 'miss'].includes(r.quality) ? 3 : 0;
      if (ERRORS.includes(r.quality)) w = Math.max(w, 2 + r.winLoss / 20);
      if (r.winLoss > 1 && edge < 1.2) w = Math.max(w, 2 - edge / 2);
      if (!w || (r.isBook && w < 2.5)) continue;
      for (const ply of [r.ply, r.ply + 1]) if (this.positions[ply].lines.length && !this.positions[ply].checked) weight.set(ply, Math.max(w, weight.get(ply) || 0));
    }
    return [...weight].sort((a, b) => b[1] - a[1]).slice(0, Math.ceil(this.fens.length * .45)).map(([ply]) => ply);
  }
  setPosition(ply, data) {
    this.positions[ply] = data;
    return [ply - 1, ply, ply + 1].filter(i => this.review(i));
  }
  review(ply) {
    const before = this.positions[ply], after = this.positions[ply + 1];
    if (ply < 0 || ply >= this.moves.length || !before || !after) return false;
    const white = this.whiteToMove(ply), prev = this.positions[ply - 1];
    const isBook = this.theory.flags[ply];
    const c = new Context({
      fen: this.fens[ply], move: this.moves[ply], before, after, isBook,
      prevWin: prev ? (white ? prev.eval.win : 100 - prev.eval.win) : null, prevMove: ply ? this.moves[ply - 1] : null,
    });
    const [category, quality] = classify(c);
    const [explanation, tag] = explain(c, category, quality);
    this.reports[ply] = {
      ply, white, san: this.sans[ply], category, quality, isBook, winLoss: Math.round(c.loss * 100) / 100, cpLoss: c.cpLoss,
      evalBefore: before.eval, evalAfter: after.eval, best: c.best, explanation, tag,
    };
    return true;
  }
  counts(white) {
    const out = {};
    for (const r of Object.values(this.reports)) if (r.white === white) out[r.category] = (out[r.category] || 0) + 1;
    return out;
  }
  accuracy() {
    if (this.missing.length) return { white: null, black: null };
    let wins = this.fens.map((_, i) => this.positions[i].eval.win);
    const first = this.whiteToMove(0);
    if (!first) wins = wins.map(w => 100 - w);
    const a = gameAccuracy(wins, true), b = gameAccuracy(wins, false);
    return first ? { white: a, black: b } : { white: b, black: a };
  }
  // Краткий итог для истории и статистики
  summary() {
    const complete = !this.missing.length;
    return {
      complete, mode: this.mode, accuracy: this.accuracy(), eco: this.theory.eco, opening: this.theory.opening,
      moves: Object.values(this.reports).map(r => [r.ply, r.white ? 1 : 0, r.category, r.tag]),
    };
  }
}
