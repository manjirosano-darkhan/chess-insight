// Дебютная теория. Данные готовит tools/build_web_data.py, ключ позиции считается там же по той же формуле.
import { Chess } from '../lib/chess.js';
import { tryMove } from './core.js';

const MIN_GAMES = 20, MIN_SHARE = 0.02;

export function keyOf(fen) {
  const text = fen.split(' ').slice(0, 3).join(' ');
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export class Openings {
  constructor(data) {
    this.games = data.games;
    this.names = data.names;
    this.theory = new Set(data.theory);
    this.moves = data.moves;
  }
  static async load() {
    const r = await fetch('data/openings.json');
    if (!r.ok) throw new Error('Не удалось загрузить дебютную базу');
    return new Openings(await r.json());
  }
  name(fen) {
    const v = this.names[keyOf(fen)];
    if (!v) return null;
    const i = v.indexOf('|');
    return { eco: v.slice(0, i), name: v.slice(i + 1) };
  }
  rows(fen) {
    const rows = (this.moves[keyOf(fen)] || '').split(',').filter(Boolean).map(r => {
      const [uci, w, d, b] = r.split(' ');
      return { uci, white: +w, draws: +d, black: +b, games: +w + +d + +b };
    });
    const total = rows.reduce((a, r) => a + r.games, 0);
    rows.forEach(r => { r.share = r.games / total; });
    return rows;
  }
  continuations(fen) {
    return this.rows(fen).map(r => {
      const b = new Chess(fen), m = tryMove(b, r.uci);
      return m && { ...r, san: m.san, fen: b.fen() };
    }).filter(Boolean);
  }
  isNamed(fen) { const k = keyOf(fen); return k in this.names || this.theory.has(k); }
  isTheory(fen, uci, childFen) {
    if (this.isNamed(childFen)) return true;
    const r = this.rows(fen).find(x => x.uci === uci);
    return !!r && r.games >= MIN_GAMES && r.share >= MIN_SHARE;
  }
  // Теоретический статус партии, без оценок движка
  study(fens, moves) {
    const flags = [], names = [];
    let current = null;
    moves.forEach((uci, i) => {
      const book = i === 0 || flags[i - 1] ? this.isTheory(fens[i], uci, fens[i + 1]) : this.isNamed(fens[i + 1]);
      current = this.name(fens[i + 1]) || current;
      flags.push(book);
      names.push(current);
    });
    const last = flags.lastIndexOf(true), final = last >= 0 ? names[last] : null;
    return { flags, names, last, count: flags.filter(Boolean).length, eco: final?.eco || '', opening: final?.name || '' };
  }
}
