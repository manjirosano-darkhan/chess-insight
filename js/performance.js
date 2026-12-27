// Уровень игры (Elo) за одну партию по шкале Chess.com.
// Как считается: берём рейтинг игрока и смотрим, насколько точнее или хуже обычного для этого рейтинга сыграна партия.
// Обычная точность измерена по 321 открытой партии Chess.com с рейтингами 200–2500 (декабрь 2026), партии пересчитаны Stockfish.
// Сам Chess.com формулу не раскрывает, поэтому сила поправки PER_POINT (очков за 1% точности) – приближение.
import { ERRORS, moveAccuracy } from './core.js';

export const PERF = 2;  // номер формулы: при его смене старые партии пересчитываются
const USUAL = r => 62.5 + .0098 * r;                    // обычная точность игрока с рейтингом r
const PER_POINT = 30, AVERAGE = 1150;  // AVERAGE – если рейтинг неизвестен
// Рейтинги Lichess выше, чем у того же игрока на Chess.com
const fromLichess = r => 1.32 * r - 830;
export function ratingOf(game, white) {
  const read = v => { const r = parseInt(v, 10); return r >= 100 && r <= 3500 ? game.site === 'lichess' ? Math.max(200, fromLichess(r)) : r : null; };
  return read(white ? game.whiteElo : game.blackElo) ?? read(white ? game.blackElo : game.whiteElo);  // соперников подбирают близких по силе
}
const LEVELS = [[800, 'Новичок'], [1100, 'Начинающий'], [1400, 'Любитель'], [1700, 'Сильный любитель'], [2000, 'Клубный игрок'], [2200, 'Кандидат в мастера'], [2400, 'Мастер'], [Infinity, 'Гроссмейстерский уровень']];
export const levelOf = elo => LEVELS.find(([top]) => elo < top)[1];
export const PHASES = { opening: 'Дебют', middle: 'Миттель\u00ADшпиль', end: 'Эндшпиль' };
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

// Эндшпиль – когда на доске осталось мало фигур, дебют – первые 10 ходов
export function phaseOf(fen, ply) {
  let total = 0;
  for (const c of fen.split(' ')[0].toLowerCase()) total += { n: 3, b: 3, r: 5, q: 9 }[c] || 0;
  return total <= 26 ? 'end' : ply < 20 ? 'opening' : 'middle';
}

export function performance(session, white) {
  const all = Object.values(session.reports).filter(r => r.white === white), side = ev => white ? ev.win : 100 - ev.win;
  // Книжные и вынужденные ходы и решённые позиции о силе игры ничего не говорят
  const used = all.filter(r => !r.isBook && r.quality !== 'forced' && side(r.evalBefore) > 4 && side(r.evalBefore) < 96);
  const phases = {};
  for (const key of Object.keys(PHASES)) {
    const list = all.filter(r => phaseOf(session.fens[r.ply], r.ply) === key), errors = list.filter(r => ERRORS.includes(r.quality)).length;
    phases[key] = { moves: list.length, errors, score: list.length ? Math.round(mean(list.map(r => moveAccuracy(r.winLoss)))) : null };
  }
  const rated = Object.keys(phases).filter(k => phases[k].moves >= 4).sort((a, b) => phases[b].score - phases[a].score);
  const out = {
    moves: used.length, phases, best: null, worst: null, elo: null,
    critical: all.filter(r => ['mistake', 'miss', 'blunder'].includes(r.quality)).length,
    missed: all.filter(r => r.quality === 'miss' || r.tag === 'missed_mate' || r.tag === 'missed_material').length,
    cpl: all.length ? Math.round(mean(all.map(r => Math.min(1000, r.cpLoss)))) : null,
  };
  if (rated.length > 1 && phases[rated[0]].score > phases[rated.at(-1)].score) { out.best = rated[0]; out.worst = rated.at(-1); }
  const accuracy = session.accuracy()[white ? 'white' : 'black'];
  if (accuracy === null || !all.length) return out;
  const rating = out.rating = ratingOf(session.game, white), base = rating ?? AVERAGE;
  // По короткой партии судить труднее, поэтому оценка остаётся ближе к рейтингу
  const weight = Math.min(1, (used.length + 4) / 16), half = (rating ? 100 : 200) + (used.length >= 25 ? 50 : used.length >= 12 ? 100 : 150);
  const round = v => Math.max(100, Math.min(3200, Math.round(v / 50) * 50));
  out.elo = round(base + PER_POINT * weight * (accuracy - USUAL(base)));
  out.low = round(out.elo - half);
  out.high = round(out.elo + half);
  out.level = levelOf(out.elo);
  out.trust = rating && used.length >= 25 ? 'high' : used.length >= 12 ? 'medium' : 'low';
  return out;
}
