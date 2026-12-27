// Stockfish в фоновом потоке браузера (WebAssembly).
import { Chess } from '../lib/chess.js';
import { makeEval } from './core.js';

const EARLY_DEPTH = 6;

function terminal(fen) {
  const b = new Chess(fen);
  let ev;
  if (b.isCheckmate()) ev = makeEval({ mate: 0, win: b.turn() === 'w' ? 0 : 100 });
  else if (b.isStalemate() || b.isInsufficientMaterial()) ev = makeEval({ cp: 0 });
  else return null;
  return { eval: ev, lines: [], depth: 0, early: null, stable_depth: 0 };
}

function pack(lines, byDepth) {
  const ordered = [], seen = new Set();
  for (const k of [...lines.keys()].sort((a, b) => a - b)) {
    const l = lines.get(k);
    if (!seen.has(l.move)) { seen.add(l.move); ordered.push(l); }
  }
  const best = ordered[0].move, depths = [...byDepth.keys()].sort((a, b) => b - a);
  let stable = 0;
  for (const d of depths) { if (byDepth.get(d) !== best) break; stable = d; }
  const shallow = depths.find(d => d <= EARLY_DEPTH);
  return {
    eval: ordered[0].eval, lines: ordered, depth: ordered[0].depth,
    early: shallow === undefined ? null : byDepth.get(shallow), stable_depth: stable,
  };
}

class Engine {
  constructor() {
    this.worker = new Worker('engine/stockfish-19-lite-single.js');
    this.waiting = [];
    this.onLine = null;
    this.busy = Promise.resolve();
    this.dead = new Promise((_, reject) => {
      this.worker.onerror = e => reject(new Error(`Движок не запустился: ${e.message || 'ошибка загрузки'}`));
    });
    this.dead.catch(() => {});
    this.worker.onmessage = e => {
      const line = typeof e.data === 'string' ? e.data : '';
      this.onLine?.(line);
      this.waiting = this.waiting.filter(w => !(line.startsWith(w.prefix) && (w.resolve(line), true)));
    };
    this.ready = this.ask('uci', 'uciok').then(() => { this.send('setoption name Hash value 32'); return this.ask('isready', 'readyok'); });
  }
  send(cmd) { this.worker.postMessage(cmd); }
  ask(cmd, prefix) {
    const p = new Promise(resolve => this.waiting.push({ prefix, resolve }));
    this.send(cmd);
    return Promise.race([p, this.dead]);
  }
  // signal.cancelled прерывает расчёт; тогда результат null
  analyse(fen, opts, signal, progress) {
    const run = this.busy.then(() => this._analyse(fen, opts, signal, progress));
    this.busy = run.catch(() => {});
    return run;
  }
  async _analyse(fen, { depth, time, multipv }, signal, progress) {
    if (signal.cancelled) return null;
    const done = terminal(fen);
    if (done) return done;
    await this.ready;
    const white = fen.split(' ')[1] === 'w', lines = new Map(), byDepth = new Map();
    this.onLine = line => {
      if (!line.startsWith('info ') || !line.includes(' pv ') || /\b(lower|upper)bound\b/.test(line)) return;
      const num = name => { const m = line.match(new RegExp(`\\b${name} (-?\\d+)`)); return m ? +m[1] : null; };
      const d = num('depth'), k = num('multipv') || 1, cp = num('score cp'), mate = num('score mate');
      if (cp === null && mate === null) return;
      const sign = white ? 1 : -1, pv = line.split(' pv ')[1].trim().split(' ');
      // mate 0 здесь не бывает: законченные позиции отсеяны выше
      lines.set(k, { move: pv[0], pv: pv.slice(0, 16), depth: d, eval: makeEval(mate !== null ? { mate: mate * sign } : { cp: cp * sign || 0 }) });
      if (k === 1) {
        byDepth.set(d, pv[0]);
        if (progress && !signal.cancelled) progress(pack(lines, byDepth), num('nps') || 0);
      }
    };
    signal.stop = () => this.send('stop');
    this.send(`setoption name MultiPV value ${multipv}`);
    this.send(`position fen ${fen}`);
    await this.ask(`go depth ${depth} movetime ${Math.round(time * 1000)}`, 'bestmove');
    signal.stop = null;
    this.onLine = null;
    return signal.cancelled || !lines.size ? null : pack(lines, byDepth);
  }
}

// Несколько движков: на телефоне два считают партию почти вдвое быстрее, на мощном компьютере – три
export class EnginePool {
  constructor() { this.engines = []; this.jobs = new Set(); }
  engine(i) { return this.engines[i] ||= new Engine(); }
  get size() { const n = navigator.hardwareConcurrency || 2; return n >= 8 && matchMedia('(pointer: fine)').matches ? 3 : n >= 4 ? 2 : 1; }

  cancel() {
    for (const s of this.jobs) { s.cancelled = true; s.stop?.(); }
    this.jobs.clear();
  }
  reset() {
    this.cancel();
    this.engines.forEach(e => e?.worker.terminate());
    this.engines = [];
  }
  async live(fen, opts, progress) {
    this.cancel();
    const signal = { cancelled: false };
    this.jobs.add(signal);
    try { return await this.engine(0).analyse(fen, opts, signal, progress); } finally { this.jobs.delete(signal); }
  }
  // Возвращает true, если посчитаны все позиции
  async game(fens, missing, opts, { onProgress, onPosition }) {
    this.cancel();
    const queue = [...missing], signals = [];
    const work = async i => {
      while (queue.length) {
        const ply = queue.shift();
        for (let attempt = 0; ; attempt++) {
          const signal = { cancelled: false };
          this.jobs.add(signal);
          signals.push(signal);
          let hidden = document.hidden;
          const watch = () => { hidden ||= document.hidden; };
          document.addEventListener('visibilitychange', watch);
          let result;
          try {
            result = await this.engine(i).analyse(fens[ply], opts, signal, (p, nps) => onProgress(ply, p, nps));
          } finally {
            this.jobs.delete(signal);
            document.removeEventListener('visibilitychange', watch);
          }
          if (!result) return false;
          // Телефон заморозил страницу посреди расчёта: время вышло, а глубина мала
          if (hidden && result.lines.length && result.depth < opts.depth && attempt < 1) continue;
          await onPosition(ply, result);
          break;
        }
        if (signals.some(s => s.cancelled)) return false;
      }
      return true;
    };
    const n = Math.min(this.size, queue.length);
    return (await Promise.all(Array.from({ length: n }, (_, i) => work(i)))).every(Boolean);
  }
}
