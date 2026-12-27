// Предполагаемый уровень игры (Elo) за одну партию.
// Формула подобрана по 1207 открытым партиям Lichess с известными рейтингами 700–2600 (2327 игроков-партий, готовый анализ сайта).
// Связь рейтинга с качеством одной партии слабая: корреляция 0,47, обычная ошибка около 300 пунктов. Поэтому показывается диапазон.
import { ERRORS, moveAccuracy } from './core.js';

// rating = BASE − PER_ROOT·среднее √потери(%) − PER_CPL·средняя потеря в пешках + PER_LENGTH·ln(ходов в неясной позиции / 25)
const BASE = 2602, PER_ROOT = 507, PER_CPL = 337, PER_LENGTH = 212;
const USUAL_GAP = 6;  // обычная сложность, измерена на партиях из tests-data.json
export const MIN_MOVES = 10;
export const TYPICAL_ERROR = 300;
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
    phases[key] = { moves: list.length, errors, score: list.length >= 4 ? Math.round(mean(list.map(r => moveAccuracy(r.winLoss)))) : null };
  }
  const rated = Object.keys(phases).filter(k => phases[k].score !== null).sort((a, b) => phases[b].score - phases[a].score);
  const out = {
    moves: used.length, phases, best: null, worst: null, elo: null,
    critical: all.filter(r => ['mistake', 'miss', 'blunder'].includes(r.quality)).length,
    missed: all.filter(r => r.quality === 'miss' || r.tag === 'missed_mate' || r.tag === 'missed_material').length,
    cpl: all.length ? Math.round(mean(all.map(r => Math.min(1000, r.cpLoss)))) : null,
  };
  if (rated.length > 1 && phases[rated[0]].score > phases[rated.at(-1)].score) { out.best = rated[0]; out.worst = rated.at(-1); }
  if (session.missing.length || used.length < MIN_MOVES) return out;

  const roots = used.map(r => Math.sqrt(r.winLoss)), root = mean(roots), spread = Math.sqrt(mean(roots.map(x => (x - root) ** 2)));
  // Сложность: насколько в среднем третий вариант хуже первого. В сложных позициях те же потери простительнее
  const gaps = used.map(r => session.positions[r.ply].lines).filter(l => l.length > 2).map(l => Math.min(30, Math.abs(l[0].eval.win - l[2].eval.win)));
  out.complexity = gaps.length ? mean(gaps) : null;
  const hard = gaps.length ? Math.max(-60, Math.min(60, (out.complexity - USUAL_GAP) * 12)) : 0;
  const special = Math.min(60, 15 * used.filter(r => ['brilliant', 'great'].includes(r.quality)).length);
  // среднюю потерю считаем по всем ходам, как при подборе формулы; одна потеря – не больше 10 пешек
  const elo = BASE - PER_ROOT * root - PER_CPL * Math.min(2, out.cpl / 100) + PER_LENGTH * Math.log(Math.min(40, used.length) / 25) + hard + special;
  const half = Math.max(75, Math.min(250, .7 * PER_ROOT * spread / Math.sqrt(used.length))), clamp = v => Math.max(300, Math.min(2900, Math.round(v / 50) * 50));
  out.elo = Math.max(300, Math.min(2900, Math.round(elo)));
  out.low = clamp(out.elo - half);
  out.high = clamp(out.elo + half);
  if (out.high === out.low) out.low === 300 ? out.high += 100 : out.low -= 100;
  out.level = levelOf(out.elo);
  out.trust = used.length >= 30 ? 'high' : used.length >= 18 ? 'medium' : 'low';
  return out;
}
