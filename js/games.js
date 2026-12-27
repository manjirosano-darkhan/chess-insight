// Чтение и запись PGN, импорт по нику, хранение партий на устройстве.
import { Chess } from '../lib/chess.js';
import { BY_KEY, START, evalText, parseUci, uciOf } from './core.js';

// ---------- PGN ----------
function clean(body) {
  let t = body.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ').replace(/\$\d+/g, ' ');
  for (let old = ''; old !== t;) { old = t; t = t.replace(/\([^()]*\)/g, ' '); }
  return t.replace(/\d+\s*\.+/g, ' ').replace(/[?!]+/g, ' ').replace(/0-0-0/g, 'O-O-O').replace(/0-0(?!-)/g, 'O-O');
}

export function parsePgn(text) {
  const games = [], problems = [];
  let headers = {}, body = [], number = 0;
  const flush = () => {
    const h = headers, raw = body.join('\n').trim();
    headers = {}; body = [];
    if (!raw) return;
    number++;
    const variant = (h.Variant || 'Standard').toLowerCase();
    if (!['standard', 'chess', 'from position'].includes(variant)) { problems.push(`Партия ${number}: вариант ${h.Variant} не поддерживается.`); return; }
    let chess;
    try { chess = new Chess(h.FEN || START); } catch { problems.push(`Партия ${number}: неверная начальная позиция.`); return; }
    const startFen = chess.fen(), moves = [];
    let result = h.Result || '*';
    for (const token of clean(raw).split(/\s+/).filter(Boolean)) {
      if (['1-0', '0-1', '1/2-1/2', '*'].includes(token)) { if (!h.Result) result = token; break; }
      try { moves.push(uciOf(chess.move(token))); } catch {
        problems.push(`Партия ${number}: не понимаю ход «${token.slice(0, 12)}». Прочитано полуходов: ${moves.length}.`);
        break;
      }
    }
    if (!moves.length) { if (Object.keys(h).length) problems.push(`Партия ${number}: ходы не найдены.`); return; }
    if (!['1-0', '0-1', '1/2-1/2'].includes(result)) result = '*';
    games.push({
      white: h.White || '?', black: h.Black || '?', whiteElo: h.WhiteElo || '', blackElo: h.BlackElo || '', result,
      date: (h.UTCDate || h.Date || '').replace(/\?/g, '').replace(/^\.+|\.+$/g, ''), startFen, moves,
      site: /lichess/i.test(h.Site || '') ? 'lichess' : /chess\.com/i.test(`${h.Site || ''} ${h.Link || ''}`) ? 'chesscom' : '',
    });
  };
  for (const line of text.replace(/\uFEFF/g, '').split(/\r?\n/)) {
    const m = line.trim().match(/^\[(\w+)\s+["«»“”„](.*)["«»“”„]\s*\]$/);
    if (m) {
      if (body.join('').trim()) flush();
      headers[m[1]] = m[2];
    } else body.push(line);
  }
  flush();
  if (!games.length && !problems.length) problems.push('В тексте не найдено ни одной партии.');
  return { games, problems };
}

export function exportPgn(session) {
  const g = session.game, nag = { brilliant: 3, great: 1, difficult: 5, tricky: 5, inaccuracy: 6, mistake: 2, miss: 2, blunder: 4 };
  const q = s => String(s).replace(/["\\]/g, '');
  const tags = [['White', g.white], ['Black', g.black], ['Result', g.result], ['Date', g.date || '????.??.??'], ['Site', { lichess: 'https://lichess.org', chesscom: 'Chess.com' }[g.site]], ['WhiteElo', g.whiteElo],
    ['BlackElo', g.blackElo], ['ECO', session.theory.eco], ['Opening', session.theory.opening]];
  if (g.startFen !== START) tags.push(['SetUp', '1'], ['FEN', g.startFen]);
  const moves = session.moves.map((_, i) => {
    const r = session.reports[i];
    const n = session.whiteToMove(i) || i === 0 || r ? `${session.moveNumber(i)}${session.whiteToMove(i) ? '.' : '...'} ` : '';
    return n + session.sans[i] + (r ? `${nag[r.category] ? ` $${nag[r.category]}` : ''} {${BY_KEY[r.category].en}, ${evalText(r.evalAfter)}. ${r.explanation}}` : '');
  });
  return tags.filter(t => t[1]).map(([k, v]) => `[${k} "${q(v)}"]`).join('\n') + `\n\n${moves.join(' ')} ${g.result}\n`;
}

// ---------- Импорт по нику ----------
async function get(url, headers) {
  let r;
  try { r = await fetch(url, { headers }); } catch { throw new Error('Нет связи с сайтом. Проверьте интернет.'); }
  if (r.status === 404) throw new Error('Такой ник не найден.');
  if (r.status === 429) throw new Error('Сайт просит подождать минуту: слишком много запросов.');
  if (!r.ok) throw new Error(`Сайт ответил ошибкой ${r.status}.`);
  return r;
}

// Возвращает функцию: каждый вызов отдаёт следующую порцию партий, null – больше нет
export function gameSource(site, nick) {
  const user = encodeURIComponent(nick.trim());
  if (site === 'lichess') {
    let until = null, over = false;
    return async () => {
      if (over) return null;
      const r = await get(`https://lichess.org/api/games/user/${user}?max=30&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence${until ? `&until=${until}` : ''}`,
        { Accept: 'application/x-ndjson' });
      const list = (await r.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
      over = list.length < 30;
      if (list.length) until = list.at(-1).createdAt - 1;
      const name = p => p.user?.name || (p.aiLevel ? `Stockfish ${p.aiLevel}` : 'Аноним');
      return list.filter(g => g.variant === 'standard' && g.moves).map(g => {
        const chess = new Chess();
        return {
          white: name(g.players.white), black: name(g.players.black), whiteElo: String(g.players.white.rating || ''), blackElo: String(g.players.black.rating || ''),
          result: g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : ['draw', 'stalemate'].includes(g.status) ? '1/2-1/2' : '*',
          date: new Date(g.createdAt).toISOString().slice(0, 10).replace(/-/g, '.'), startFen: START, speed: g.speed, site: 'lichess',
          moves: g.moves.split(' ').map(s => uciOf(chess.move(s))),
        };
      });
    };
  }
  let months = null;
  return async () => {
    months ||= (await (await get(`https://api.chess.com/pub/player/${user.toLowerCase()}/games/archives`)).json()).archives;
    while (months.length) {
      const url = months.pop();
      if (!url.startsWith('https://api.chess.com/pub/')) continue;
      const { games } = await (await get(url)).json();
      const list = games.filter(g => g.rules === 'chess' && g.pgn).reverse()
        .map(g => ({ ...parsePgn(g.pgn).games[0], speed: g.time_class })).filter(g => g.moves);
      if (list.length) return list;
    }
    return null;
  };
}

// ---------- Хранилище ----------
const open = new Promise((resolve, reject) => {
  const r = indexedDB.open('chess-insight', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('games', { keyPath: 'id' });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(new Error('Браузер не даёт сохранять партии. Возможно, включён частный режим.'));
});
open.catch(() => {});
async function tx(mode, run) {
  const db = await open;
  return new Promise((resolve, reject) => {
    const t = db.transaction('games', mode), req = run(t.objectStore('games'));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = t.onabort = () => reject(new Error('Не удалось сохранить партию: возможно, на устройстве мало места.'));
  });
}
const idOf = g => {
  const text = [g.white, g.black, g.date, g.startFen, g.moves.join(' ')].join('|');
  let a = 5381, b = 52711;
  for (let i = 0; i < text.length; i++) { a = Math.imul(a, 33) ^ text.charCodeAt(i); b = Math.imul(b, 31) + text.charCodeAt(i) | 0; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
};

export const store = {
  all: async () => (await tx('readonly', s => s.getAll())).sort((a, b) => b.added - a.added),
  get: id => tx('readonly', s => s.get(id)),
  onChange: () => {},
  async put(game) { await store.apply(game); store.onChange(game.id, 'put'); },
  async remove(id) { await store.drop(id); store.onChange(id, 'del'); },
  // без отметки для синхронизации: так записываются данные, пришедшие с сервера
  apply: game => tx('readwrite', s => s.put(game)),
  drop: id => tx('readwrite', s => s.delete(id)),
  // Одинаковые партии не дублируются
  async add(game, color) {
    const id = idOf(game), old = await store.get(id);
    if (old) {
      if (color && old.color !== color) { old.color = color; await store.put(old); }
      return old;
    }
    const { white, black, whiteElo, blackElo, result, date, startFen, moves, site = '' } = game;
    const fresh = { id, white, black, whiteElo, blackElo, result, date, startFen, moves, site, color: color || null, added: Date.now(), positions: {}, summary: null };
    await store.put(fresh);
    return fresh;
  },
  async restore(text) {
    const data = JSON.parse(text);
    if (data?.app !== 'chess-insight' || !Array.isArray(data.games)) throw new Error('Это не резервная копия Chess Insight.');
    let n = 0;
    for (const g of data.games) {
      const chess = new Chess(g.startFen);  // проверка: ходы должны быть настоящими
      g.moves.forEach(u => chess.move(parseUci(u)));
      const game = await store.add(Object.fromEntries(['white', 'black', 'whiteElo', 'blackElo', 'result', 'date', 'site'].map(k => [k, String(g[k] ?? '')])
        .concat([['startFen', g.startFen], ['moves', g.moves]])), ['white', 'black'].includes(g.color) ? g.color : null);
      if (!game.summary?.complete && g.summary?.complete) await store.put({ ...game, positions: g.positions, summary: g.summary, depth: g.depth });
      n++;
    }
    return n;
  },
};
