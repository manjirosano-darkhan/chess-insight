import { Chess } from '../lib/chess.js';
import { BY_KEY, CATEGORIES, ERRORS, START, Session, TAGS, evalText, sanLine, sanOf, tryMove } from './core.js';
import { Openings } from './openings.js';
import { EnginePool } from './engine.js';
import { exportPgn, gameSource, parsePgn, store } from './games.js';
import { Board, THEMES, badge, graphSvg } from './board.js';
import { cloud } from './cloud.js';
import { account, admin } from './account.js';

const $ = (s, root = document) => root.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;

const DEFAULTS = { depth: 16, time: 1.5, multipv: 3, theme: 'Графит', arrows: true, legal: true, coords: true, animate: true, live: true, nicks: [], site: 'chesscom', nick: '' };
const settings = { ...DEFAULTS };
try { Object.assign(settings, JSON.parse(localStorage.getItem('settings') || '{}')); } catch { /* повреждённые настройки заменяются обычными */ }
const save = () => { try { localStorage.setItem('settings', JSON.stringify(settings)); } catch { /* частный режим */ } };

let toastTimer;
function toast(text, action) {
  const t = $('#toast');
  t.textContent = text;
  if (action) { const b = document.createElement('button'); b.textContent = action.text; b.className = 'primary'; b.style.marginLeft = '10px'; b.onclick = action.run; t.append(b); }
  t.classList.add('on');
  clearTimeout(toastTimer);
  if (!action) toastTimer = setTimeout(() => t.classList.remove('on'), 4500);
}
window.addEventListener('unhandledrejection', e => toast(e.reason?.message || 'Что-то пошло не так'));

const pool = new EnginePool();
let openings, view = 'games';

function show(name) {
  view = name;
  document.querySelectorAll('main > section').forEach(s => { s.hidden = s.id !== `view-${name}`; });
  document.querySelectorAll('#nav button').forEach(b => b.dataset.view === (name === 'admin' ? 'settings' : name) ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  scrollTo(0, 0);
  ({ games: () => games.history(), analysis: () => analysis.refresh(false), openings: () => explorer.render(), stats: () => stats.render(), settings: () => options.render(), admin: () => admin.render() })[name]();
}
$('#nav').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.view); };

const outcome = g => !g.color || g.result === '*' ? '' : g.result === '1/2-1/2' ? 'draw' : (g.result === '1-0') === (g.color === 'white') ? 'win' : 'loss';
const players = g => `${esc(g.white)} – ${esc(g.black)}`;

// ==================== Партии ====================
const games = {
  source: null, found: [], list: [],
  init() {
    $('#view-games').innerHTML = `<h1>Chess Insight</h1>
      <div class="card"><h2>Новая партия</h2>
        <div class="seg" id="site">${[['chesscom', 'Chess.com'], ['lichess', 'Lichess'], ['pgn', 'PGN']].map(([k, t]) => `<button data-k="${k}">${t}</button>`).join('')}</div>
        <div id="by-nick"><form class="row" id="nick-form"><input id="nick" class="grow" placeholder="Ник" aria-label="Ник" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="search"><button class="primary">Найти</button></form>
          <p class="muted small" style="margin-top:8px">Показываются открытые партии этого игрока. Ник отправляется только на выбранный сайт.</p></div>
        <div id="by-pgn"><textarea id="pgn" aria-label="Текст PGN" placeholder="Вставьте PGN: одну или несколько партий" spellcheck="false" autocapitalize="none"></textarea>
          <p class="small muted" id="pgn-info"></p>
          <label class="row" style="margin-bottom:8px"><span class="muted">Я играл(а)</span><select id="pgn-color" class="grow"><option value="auto">определить по нику</option><option value="white">белыми</option><option value="black">чёрными</option><option value="">это не моя партия</option></select></label>
          <div class="row"><button id="pgn-file">Файл…</button><button id="pgn-go" class="primary grow" disabled>Анализировать</button></div>
          <input id="file" type="file" accept=".pgn,.txt" multiple hidden></div>
        <div id="found"></div></div>
      <div class="card"><div class="row"><h2 class="grow">История</h2><button id="run-all" class="small" hidden></button></div>
        <input id="search" type="search" placeholder="Поиск: игрок, дебют, дата" aria-label="Поиск по истории" hidden><div id="history"></div></div>`;
    $('#nick').value = settings.nick;
    $('#site').onclick = e => { const k = e.target.dataset.k; if (k) { settings.site = k; save(); this.site(); } };
    $('#nick-form').onsubmit = e => { e.preventDefault(); this.find(); };
    $('#pgn').oninput = () => this.preview();
    $('#pgn-file').onclick = () => $('#file').click();
    $('#file').onchange = async e => {
      $('#pgn').value = (await Promise.all([...e.target.files].map(async f => {
        const raw = await f.arrayBuffer();
        try { return new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { return new TextDecoder('windows-1251').decode(raw); }
      }))).join('\n\n');
      e.target.value = '';
      this.preview();
    };
    $('#pgn-go').onclick = () => this.fromPgn();
    $('#search').oninput = () => this.drawHistory();
    $('#found').onclick = e => {
      if (e.target.closest('#more')) this.more();
      const b = e.target.closest('[data-i]');
      if (b) this.pick(this.found[+b.dataset.i]);
    };
    $('#history').onclick = e => { const b = e.target.closest('[data-id]'); if (b) { analysis.batch = []; analysis.open(b.dataset.id); } };
    $('#run-all').onclick = () => {
      const [first, ...rest] = this.list.filter(g => !g.summary?.complete).map(g => g.id);
      analysis.batch = rest;
      analysis.open(first, true);
    };
    this.site();
  },
  site() {
    const pgn = settings.site === 'pgn';
    document.querySelectorAll('#site button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === settings.site));
    $('#by-nick').hidden = pgn;
    $('#by-pgn').hidden = !pgn;
    $('#found').innerHTML = '';
    this.found = [];
    this.source = null;
  },
  async find() {
    const nick = $('#nick').value.trim();
    if (!nick) return;
    settings.nick = nick;
    save();
    $('#nick').blur();
    this.found = [];
    this.queue = [];
    $('#found').innerHTML = '';
    this.source = gameSource(settings.site, nick);
    await this.more();
  },
  async more() {
    const source = this.source;
    $('#more')?.remove();
    $('#found').insertAdjacentHTML('beforeend', '<p class="muted" id="wait">Загружаю партии…</p>');
    try {
      if (!this.queue.length) {
        const next = await source();
        if (source !== this.source || settings.site === 'pgn') return;
        this.queue = next || [];
      }
      const list = this.queue.splice(0, 30);
      $('#wait')?.remove();
      const from = this.found.length, nick = settings.nick.toLowerCase();
      for (const g of list) this.found.push({ ...g, color: g.white.toLowerCase() === nick ? 'white' : g.black.toLowerCase() === nick ? 'black' : null });
      const html = this.found.slice(from).map((g, i) => `<button class="item" data-i="${from + i}"><span class="res ${outcome(g)}"></span><span class="grow"><span class="ellipsis" style="display:block">${players(g)}</span>
        <span class="muted small">${esc(g.result)} · ${esc(g.speed || '')} · ${esc(g.date)} · ходов: ${Math.ceil(g.moves.length / 2)}</span></span></button>`).join('');
      $('#found').insertAdjacentHTML('beforeend', html || `<p class="muted">${from ? 'Больше партий нет.' : 'Партий не найдено.'}</p>`);
      if (list.length) $('#found').insertAdjacentHTML('beforeend', '<button id="more" style="width:100%;margin-top:8px">Показать ещё</button>');
    } catch (e) {
      $('#wait')?.remove();
      $('#found').insertAdjacentHTML('beforeend', `<p>${esc(e.message)}</p>`);
    }
  },
  async pick(g) {
    if (g.color) this.remember(g[g.color]);
    analysis.batch = [];
    analysis.open((await store.add(g, g.color)).id, true);
  },
  remember(nick) {
    if (nick && nick !== '?' && !settings.nicks.some(n => n.toLowerCase() === nick.toLowerCase())) { settings.nicks.push(nick); save(); }
  },
  preview() {
    const text = $('#pgn').value;
    this.parsed = text.trim() ? parsePgn(text) : { games: [], problems: [] };
    const g = this.parsed.games;
    $('#pgn-info').textContent = [g.length ? `Партий: ${g.length}. Первая: ${g[0].white} – ${g[0].black}, ${g[0].result}.` : '', ...this.parsed.problems.slice(0, 3)].filter(Boolean).join(' ');
    $('#pgn-go').disabled = !g.length;
  },
  async fromPgn() {
    const choice = $('#pgn-color').value, ids = [];
    for (const g of this.parsed.games) {
      let color = choice || null;
      if (choice === 'auto') color = ['white', 'black'].find(c => settings.nicks.some(n => n.toLowerCase() === g[c].toLowerCase())) || null;
      else if (color && this.parsed.games.length === 1) this.remember(g[color]);
      ids.push((await store.add(g, color)).id);
    }
    $('#pgn').value = '';
    this.preview();
    analysis.batch = ids.slice(1);
    analysis.open(ids[0], true);
  },
  async history() {
    this.list = await store.all();
    this.drawHistory();
  },
  drawHistory() {
    const words = $('#search').value.toLowerCase().split(/\s+/).filter(Boolean), todo = this.list.filter(g => !g.summary?.complete).length;
    $('#search').hidden = this.list.length < 4;
    $('#run-all').hidden = todo < 2 || analysis.running;
    $('#run-all').textContent = `Анализировать все (${todo})`;
    const hits = this.list.filter(g => words.every(w => [g.white, g.black, g.date, g.result, g.summary?.opening].join(' ').toLowerCase().includes(w)));
    $('#history').innerHTML = hits.slice(0, 300).map(g => {
      const a = g.summary?.complete ? g.summary.accuracy : null;
      return `<button class="item" data-id="${esc(g.id)}"><span class="res ${outcome(g)}"></span><span class="grow"><span class="ellipsis" style="display:block">${players(g)}</span>
        <span class="muted small ellipsis" style="display:block">${esc(g.result)} · ${esc(g.date || 'без даты')}${g.summary?.opening ? ` · ${esc(g.summary.opening)}` : ''}</span></span>
        <span class="small" style="text-align:right">${a && a.black !== null ? `${a.white.toFixed(0)}% / ${a.black.toFixed(0)}%` : '<span class="muted">нет анализа</span>'}</span></button>`;
    }).join('') || `<p class="muted">${this.list.length ? 'Ничего не найдено.' : 'Здесь появятся ваши партии. Они хранятся на этом устройстве, а если войти в аккаунт – и в нём.'}</p>`;
  },
};

// ==================== Анализ ====================
const grade = a => a >= 95 ? 'Превосходно' : a >= 88 ? 'Очень сильно' : a >= 78 ? 'Хорошо' : a >= 65 ? 'Средне' : a >= 50 ? 'Много ошибок' : 'Слабо';
const chip = ev => `<span class="chip ${ev.win >= 50 ? '' : 'black'}">${evalText(ev)}</span>`;
const catBar = counts => `<div class="bar">${CATEGORIES.filter(c => counts[c.key]).map(c => `<i style="flex:${counts[c.key]};background:${c.color}"></i>`).join('')}</div>`;

const analysis = {
  session: null, ply: 0, variation: [], running: false, batch: [], cache: new Map(), tab: 'review', run: 0, liveFen: null,
  init() {
    $('#view-analysis').innerHTML = `<div class="split"><div>
        <div class="player" id="p-top"></div><div class="evalbar" id="bar"><i></i><b></b></div><div id="board"></div><div class="player" id="p-bottom"></div>
        <div class="controls"><button data-go="first" aria-label="В начало">«</button><button data-go="back" aria-label="Назад">‹</button><button data-go="next" aria-label="Вперёд">›</button><button data-go="last" aria-label="В конец">»</button><button data-go="flip" aria-label="Перевернуть доску">⇅</button></div>
        <svg class="graph" id="graph" viewBox="0 0 300 84" preserveAspectRatio="none" role="img" aria-label="График преимущества"></svg></div>
      <div class="side"><div class="card" id="status"></div>
        <div class="seg" id="tabs"><button data-tab="review">Разбор</button><button data-tab="moves">Ходы</button><button data-tab="report">Отчёт</button></div><div id="panel"></div></div></div>`;
    this.board = new Board($('#board'), { settings, onMove: u => this.play(u) });
    $('.controls').onclick = e => this.command(e.target.closest('button')?.dataset.go);
    $('#tabs').onclick = e => { if (e.target.dataset.tab) { this.tab = e.target.dataset.tab; this.panel(); } };
    $('#graph').onclick = e => {
      if (!this.session) return;
      const b = $('#graph').getBoundingClientRect();
      this.go(Math.round((e.clientX - b.left) / b.width * this.session.moves.length));
    };
    $('#status').onclick = e => {
      const a = e.target.closest('button')?.dataset.a;
      if (a) ({ start: () => this.start(), stop: () => this.stop(), share: () => this.share(), remove: () => this.remove(), clear: () => this.reset(), color: () => this.color() })[a]();
    };
    $('#panel').onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.ply) this.go(+b.dataset.ply);
      else if (b.dataset.uci) this.play(b.dataset.uci);
      else if (b.dataset.best) { this.ply--; this.variation = []; this.play(b.dataset.best); }
      else if (b.dataset.leave) { this.variation = []; this.refresh(); }
    };
    document.addEventListener('keydown', e => {
      if (view !== 'analysis' || e.target.closest('input,textarea,select') || document.querySelector('dialog[open]')) return;
      const cmd = { ArrowLeft: 'back', ArrowRight: 'next', Home: 'first', End: 'last', f: 'flip' }[e.key];
      if (cmd) { e.preventDefault(); this.command(cmd); }
    });
  },
  command(cmd) {
    const s = this.session;
    if (cmd === 'flip') { this.board.flip(); this.names(); this.evalBar(this.data()); }
    if (cmd === 'first') this.go(0);
    if (cmd === 'back') { if (this.variation.length) { this.variation.pop(); this.refresh(); } else if (this.ply) this.go(this.ply - 1); }
    if (cmd === 'next' && s && !this.variation.length && this.ply < s.moves.length) this.go(this.ply + 1);
    if (cmd === 'last' && s) this.go(s.moves.length);
  },
  async open(id, analyse = false) {
    await this.stop();
    const game = await store.get(id);
    if (!game) return;
    this.session = new Session(game, openings);
    this.ply = 0;
    this.variation = [];
    this.tab = 'review';
    this.board.flipped = game.color === 'black';
    show('analysis');
    if (analyse && this.session.missing.length) this.start();
  },
  async reset() {
    await this.stop();
    Object.assign(this, { session: null, ply: 0, variation: [], tab: 'review' });
    this.board.flipped = false;
    this.refresh(false);
  },
  async start() {
    if (!this.session) {
      if (!this.variation.length) return;
      const g = await store.add({ white: 'Белые', black: 'Чёрные', result: '*', date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'), startFen: START, moves: [...this.variation] }, null);
      return this.open(g.id, true);
    }
    const s = this.session, missing = s.missing;
    if (this.running || !missing.length) return;
    const run = ++this.run;
    this.running = true;
    this.variation = [];
    this.liveFen = null;
    const lock = await navigator.wakeLock?.request('screen').catch(() => null);  // экран не гаснет во время анализа
    if (run !== this.run) { lock?.release(); return; }
    this.refresh(false);
    const opts = { depth: settings.depth, time: settings.time, multipv: settings.multipv };
    s.game.depth = settings.depth;
    let complete = false;
    this.finished = (async () => {
      try {
        complete = await pool.game(s.fens, missing, opts, {
          onProgress: (ply, p) => { if (run === this.run) this.progress(`Позиция ${ply + 1} из ${s.fens.length} · глубина ${p.depth} · ${evalText(p.eval)}`); },
          onPosition: async (ply, data) => {
            s.setPosition(ply, data);
            s.game.summary = s.summary();
            await store.put(s.game);
            if (run === this.run) this.arrived(ply);
          },
        });
      } catch (e) {
        pool.reset();
        this.batch = [];
        toast(e.message);
      } finally { lock?.release(); }
    })();
    await this.finished;
    if (run !== this.run) return;
    this.running = false;
    if (complete && this.batch.length) return this.open(this.batch.shift(), true);
    if (complete) this.tab = 'report';
    if (view === 'analysis') this.refresh(false);
    if (complete) navigator.storage?.persist?.();
  },
  async stop() {
    if (!this.running) { pool.cancel(); this.liveFen = null; return; }
    this.run++;
    this.running = false;
    pool.cancel();
    await this.finished;
    if (view === 'analysis') this.refresh(false);
  },
  arrived(ply) {
    if (view !== 'analysis') return;
    $('#graph').innerHTML = graphSvg(this.session, this.ply);
    if (Math.abs(ply - this.ply) <= 1 && !this.variation.length) this.refresh(false);
    else if (this.tab !== 'review') this.panel();
    this.strip();
    this.progress();
  },
  progress(text) {
    const bar = $('#status progress');
    if (bar) bar.value = this.session.fens.length - this.session.missing.length;
    if (text && $('#status-text')) $('#status-text').textContent = text;
  },
  async remove() {
    if (!confirm(cloud.session ? 'Удалить партию и её анализ на всех ваших устройствах? Отменить это нельзя.' : 'Удалить партию и её анализ с этого устройства? Отменить это нельзя.')) return;
    const id = this.session.game.id;
    this.batch = [];
    await this.stop();
    await store.remove(id);
    this.session = null;
    this.reset();
    show('games');
  },
  async color() {
    const g = this.session.game;
    g.color = g.color === 'white' ? 'black' : g.color === 'black' ? null : 'white';
    await store.put(g);
    this.status();
  },
  async share() {
    const text = exportPgn(this.session);
    try {
      if (navigator.share) await navigator.share({ title: 'Разбор партии', text });
      else { await navigator.clipboard.writeText(text); toast('PGN с разбором скопирован'); }
    } catch (e) { if (e.name !== 'AbortError') toast('Не удалось поделиться'); }
  },

  fen() {
    const start = this.session ? this.session.fens[this.ply] : START;
    if (!this.variation.length) return start;
    const b = new Chess(start);
    this.variation.forEach(u => tryMove(b, u));
    return b.fen();
  },
  go(ply) {
    this.variation = [];
    this.ply = this.session ? Math.max(0, Math.min(this.session.moves.length, ply)) : 0;
    this.refresh();
  },
  play(uci) {
    const s = this.session;
    if (s && !this.variation.length && s.moves[this.ply] === uci) return this.go(this.ply + 1);
    this.variation.push(uci);
    this.tab = 'review';
    this.refresh();
  },
  report() { return this.session && this.ply && !this.variation.length ? this.session.reports[this.ply - 1] : null; },
  data() {
    const s = this.session;
    return (s && !this.variation.length && s.positions[this.ply]) || this.cache.get(this.fen()) || null;
  },
  refresh(animate = true) {
    if (!this.board) return;
    const s = this.session, r = this.report(), fen = this.fen();
    const last = this.variation.at(-1) || (s && this.ply ? s.moves[this.ply - 1] : null);
    this.board.set(fen, last, r?.category, animate);
    this.names();
    this.engineView();
    this.status();
    $('#graph').innerHTML = s ? graphSvg(s, this.ply) : '';
    $('#graph').style.display = s && Object.keys(s.positions).length > 1 ? '' : 'none';
    this.panel();
    this.live(fen);
  },
  async live(fen) {
    if (this.running || !settings.live || view !== 'analysis') return;
    if (this.data()) { if (this.liveFen) { pool.cancel(); this.liveFen = null; } return; }
    if (this.liveFen === fen) return;
    this.liveFen = fen;
    const put = p => {
      if (this.liveFen !== fen) return;
      this.cache.set(fen, p);
      if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value);
      this.engineView();
    };
    try {
      const done = await pool.live(fen, { depth: settings.depth + 2, time: settings.time * 3, multipv: settings.multipv }, put);
      if (done) put(done);
    } catch (e) { pool.reset(); toast(e.message); }
    if (this.liveFen === fen) this.liveFen = null;
  },
  names() {
    const g = this.session?.game, side = c => g ? `<span class="ellipsis">${esc(g[c])} <span class="muted">${esc(g[`${c}Elo`])}</span></span><span class="muted">${g.summary?.accuracy?.[c] != null ? `${g.summary.accuracy[c].toFixed(1)}%` : c === 'white' ? 'белые' : 'чёрные'}</span>`
      : c === 'white' ? 'Белые' : 'Чёрные';
    const [top, bottom] = this.board.flipped ? ['white', 'black'] : ['black', 'white'];
    $('#p-top').innerHTML = side(top);
    $('#p-bottom').innerHTML = side(bottom);
  },
  evalBar(d) {
    $('#bar i').style.transform = `scaleX(${(d ? d.eval.win : 50) / 100})`;
    const b = $('#bar b');
    b.textContent = d ? evalText(d.eval) : '';
    b.className = !d || d.eval.win >= 50 ? 'w' : 'b';
  },
  engineView() {
    const d = this.data(), fen = this.fen();
    this.evalBar(d);
    this.board.setArrows(settings.arrows && d ? d.lines.slice(0, 3).map((l, i) => ({ uci: l.move, opacity: [.85, .5, .3][i], width: [.17, .13, .1][i] })) : []);
    const box = $('#lines');
    if (!box) return;
    const over = new Chess(fen).isGameOver();
    box.innerHTML = `<h2>${d?.lines.length ? `Варианты Stockfish · глубина ${d.depth}` : over ? 'Партия окончена' : this.running || this.liveFen || settings.live ? 'Stockfish считает…' : 'Для этой позиции нет расчёта'}</h2>`
      + (d?.lines || []).map(l => `<button class="line" data-uci="${l.move}">${chip(l.eval)}<span>${esc(sanLine(fen, l.pv, 7))}</span></button>`).join('');
  },
  status() {
    const s = this.session, box = $('#status');
    box.classList.toggle('done', !!s && !this.running && !s.missing.length);
    if (!s) {
      const name = openings.name(this.fen());
      box.innerHTML = `<h2>${name ? `${esc(name.eco)} · ${esc(name.name)}` : 'Свободная доска'}</h2><p class="muted small">Делайте ходы за обе стороны или откройте партию в разделе «Партии».</p>
        <div class="row"><button data-a="start" class="primary" ${this.variation.length ? '' : 'disabled'}>Анализировать ходы</button><button data-a="clear">Сбросить</button></div>`;
      return;
    }
    const g = s.game, done = s.fens.length - s.missing.length, all = s.fens.length, name = this.ply ? s.theory.names[this.ply - 1] : null;
    box.innerHTML = `<h2>${name ? `${esc(name.eco)} · ${esc(name.name)}` : `${esc(g.result)} · ${esc(g.date)}`}</h2>
      <p class="muted small" id="status-text">${this.running ? 'Анализирую…' : done === all ? `Анализ завершён, глубина до ${g.depth || '–'}.` : done ? `Готово ${done} из ${all} позиций.` : 'Партия ещё не проанализирована.'}${this.running && this.batch.length ? ` В очереди партий: ${this.batch.length}.` : ''}</p>
      ${this.running || (done && done < all) ? `<progress max="${all}" value="${done}"></progress>` : ''}
      <div class="row wrap" style="margin-top:6px">${this.running ? '<button data-a="stop">Стоп</button>' : done < all ? `<button data-a="start" class="primary">${done ? 'Продолжить' : 'Анализировать'}</button>` : ''}
        <button data-a="color">Я: ${{ white: 'белые', black: 'чёрные' }[g.color] || 'не указано'}</button>
        ${this.running ? '' : '<button data-a="share">Поделиться</button><button data-a="clear">Новая доска</button><button data-a="remove" class="danger">Удалить</button>'}</div>`;
  },
  panel() {
    document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === this.tab));
    const s = this.session;
    if (!s) this.tab = 'review';
    $('#tabs').hidden = !s;
    $('#panel').innerHTML = this[`${this.tab}Html`]();
    if (this.tab === 'review') { this.strip(); this.engineView(); }
    if (this.tab === 'moves') $('#panel [aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  },
  moveButton(i) {
    const s = this.session, r = s.reports[i];
    return `<button data-ply="${i + 1}" ${!this.variation.length && this.ply === i + 1 ? 'aria-current="true"' : ''}>${r ? badge(r.category) : ''}<b ${r ? `style="color:${BY_KEY[r.category].color}"` : ''}>${esc(s.sans[i])}</b></button>`;
  },
  strip() {
    const box = $('#strip'), s = this.session;
    if (!box || !s) return;
    box.innerHTML = s.moves.map((_, i) => (s.whiteToMove(i) ? `<span>${s.moveNumber(i)}.</span>` : i ? '' : `<span>${s.moveNumber(i)}…</span>`) + this.moveButton(i)).join('');
    const cur = $('[aria-current=true]', box);
    box.scrollLeft = cur ? cur.offsetLeft - box.offsetLeft - box.clientWidth / 2 + cur.offsetWidth / 2 : 0;
  },
  movesHtml() {
    const s = this.session, rows = [];
    for (let i = 0; i < s.moves.length;) {
      const white = s.whiteToMove(i);
      rows.push(`<tr><td>${s.moveNumber(i)}.</td><td>${white ? this.moveButton(i++) : ''}</td><td>${i < s.moves.length && !s.whiteToMove(i) ? this.moveButton(i++) : ''}</td></tr>`);
    }
    return `<div class="card"><table class="movelist">${rows.join('')}</table></div>`;
  },
  reviewHtml() {
    const s = this.session, r = this.report(), fen = this.fen();
    let main = '';
    if (r) {
      const c = BY_KEY[r.category], q = BY_KEY[r.quality], prev = s.fens[r.ply];
      main = `<div class="row" style="margin-bottom:8px">${badge(r.category, 'big')}<div><b>${esc(s.label(r.ply))}</b><br><span style="color:${c.color};font-weight:600">${c.en} · ${c.ru}</span></div></div>
        <p>${esc(r.explanation)}</p>
        <dl><dt>Оценка</dt><dd>${chip(r.evalBefore)} → ${chip(r.evalAfter)}</dd><dt>Потеря</dt><dd>${(r.cpLoss / 100).toFixed(2)} пешки, ${r.winLoss.toFixed(1)}% шансов</dd>
        <dt>Варианты до хода</dt><dd>${s.positions[r.ply].lines.map(l => `${esc(sanOf(prev, l.move))} (${evalText(l.eval)})`).join(', ') || '–'}</dd>
        <dt>Теория</dt><dd>${r.isBook ? `теоретический ход; оценка движка – ${q.en}` : 'вне теории'}</dd></dl>
        ${r.best && s.moves[r.ply] !== r.best ? `<button data-best="${r.best}" style="margin-top:10px">Показать лучший: ${esc(sanOf(prev, r.best))}</button>` : ''}`;
    } else if (this.variation.length) {
      main = `<h2>${s ? 'Свой вариант' : 'Ходы'}</h2><p>${esc(sanLine(s ? s.fens[this.ply] : START, this.variation, 300))}</p>${s ? '<button data-leave="1">Вернуться к партии</button>' : ''}`;
    } else if (s) main = this.ply ? `<b>${esc(s.label(this.ply - 1))}</b><p class="muted">Ход ещё не оценён.</p>` : '<p class="muted" style="margin:0">Начальная позиция. Нажимайте › или выберите ход.</p>';
    const rows = openings.continuations(fen).slice(0, 4);
    const left = s && !this.variation.length && this.ply && this.ply - 1 === s.theory.last + 1;
    const theory = rows.length || left ? `<div class="card">${left ? '<p><b>Здесь партия вышла из известной теории.</b></p>' : ''}${rows.length ? `<h2>Популярные продолжения</h2><p style="margin:0">${rows.map(m => `${esc(m.san)} ${pct(m.share)} <span class="muted">(${m.games})</span>`).join(', ')}</p>` : ''}</div>` : '';
    return `${s ? '<div class="strip" id="strip"></div>' : ''}${main ? `<div class="card">${main}</div>` : ''}<div class="card" id="lines"></div>${theory}`;
  },
  reportHtml() {
    const s = this.session, g = s.game, t = s.theory, acc = s.accuracy(), w = s.counts(true), b = s.counts(false);
    const worst = Object.values(s.reports).sort((x, y) => y.winLoss - x.winLoss)[0], exit = t.last + 1;
    const tile = (title, a, n) => `<div class="card tile"><span class="muted">${title}</span><strong>${a === null ? '–' : `${a.toFixed(1)}%`}</strong><p class="muted small">${a === null ? 'после анализа' : grade(a)}</p>${catBar(n)}</div>`;
    return `<div class="two">${tile('Точность белых', acc.white, w)}${tile('Точность чёрных', acc.black, b)}</div>
      <div class="card"><table class="cats"><tr><th></th><th class="muted small">Белые</th><th></th><th class="muted small">Чёрные</th></tr>
        ${CATEGORIES.map(c => `<tr title="${c.about}"><td><b>${c.en}</b><br><span class="muted small">${c.ru}</span></td><td class="n" style="color:${c.color}">${w[c.key] || 0}</td><td>${badge(c.key)}</td><td class="n" style="color:${c.color}">${b[c.key] || 0}</td></tr>`).join('')}</table></div>
      <div class="card"><dl style="margin:0"><dt>Результат</dt><dd>${esc(g.result)}</dd><dt>Дата</dt><dd>${esc(g.date || '–')}</dd><dt>Ходов</dt><dd>${Math.ceil(s.moves.length / 2)}</dd><dt>Дебют</dt><dd>${esc(`${t.eco} ${t.opening}`.trim() || '–')}</dd>
        <dt>Теория</dt><dd>ходов: ${t.count}${t.last >= 0 ? `, последний ${esc(s.label(t.last))}` : ''}</dd><dt>Выход из теории</dt><dd>${exit < s.moves.length ? esc(s.label(exit)) : 'не было'}</dd>
        ${worst?.winLoss >= 5 ? `<dt>Главная ошибка</dt><dd>${esc(s.label(worst.ply))} (−${worst.winLoss.toFixed(0)}% шансов)</dd>` : ''}</dl></div>`;
  },
};

// ==================== Дебюты ====================
const WDL = ['#E4E6E8', '#8A9097', '#0E0F10'];
const wdlBar = r => `<span class="bar" title="Белые ${pct(r.white / r.games)}, ничьи ${pct(r.draws / r.games)}, чёрные ${pct(r.black / r.games)}">${['white', 'draws', 'black'].map((k, i) => `<i style="flex:${r[k]};background:${WDL[i]}"></i>`).join('')}</span>`;
const explorer = {
  path: [],
  init() {
    $('#view-openings').innerHTML = `<h1>Дебюты</h1><div class="split"><div><div id="ex-board"></div>
      <div class="controls"><button data-x="reset" aria-label="В начало">«</button><button data-x="back" aria-label="Назад">‹</button><button data-x="flip" aria-label="Перевернуть доску">⇅</button></div></div>
      <div><div class="card" id="ex-info"></div><div class="card" id="ex-moves"></div><p class="muted small">Статистика: ${openings.games.toLocaleString('ru')} партий турнирных трансляций Lichess, сентябрь–ноябрь 2026.</p></div></div>`;
    this.board = new Board($('#ex-board'), { settings, onMove: u => { this.path.push(u); this.render(true); } });
    $('#view-openings').onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.uci) this.path.push(b.dataset.uci);
      else if (b.dataset.x === 'back') this.path.pop();
      else if (b.dataset.x === 'reset') this.path = [];
      else if (b.dataset.x === 'flip') { this.board.flip(); return; } else return;
      this.render(true);
    };
  },
  render(animate = false) {
    const b = new Chess();
    let name = null;
    for (const u of this.path) { tryMove(b, u); name = openings.name(b.fen()) || name; }
    const fen = b.fen(), rows = openings.continuations(fen), total = rows.reduce((a, r) => a + r.games, 0);
    this.board.set(fen, this.path.at(-1) || null, null, animate);
    const sum = { games: total, white: 0, draws: 0, black: 0 };
    rows.forEach(r => { sum.white += r.white; sum.draws += r.draws; sum.black += r.black; });
    const me = b.turn() === 'w' ? 'white' : 'black', rate = r => (r[me] + r.draws / 2) / r.games;
    const top = rows.filter(r => r.games >= Math.max(20, total * .02)).sort((x, y) => rate(y) - rate(x)).slice(0, 3);
    $('#ex-info').innerHTML = `<h2>${name ? `${esc(name.eco)} · ${esc(name.name)}` : this.path.length ? 'Без названия' : 'Начальная позиция'}</h2>
      ${this.path.length ? `<p class="small">${esc(sanLine(START, this.path, 100))}</p>` : ''}
      ${total ? `<p class="small">Партий: <b>${total}</b>. Белые ${pct(sum.white / total)}, ничьи ${pct(sum.draws / total)}, чёрные ${pct(sum.black / total)}.</p>${wdlBar(sum)}
      ${top.length ? `<p class="small" style="margin:8px 0 0">Лучшие по результатам: ${top.map(r => `<b>${esc(r.san)}</b> ${pct(rate(r))}`).join(', ')}</p>` : ''}` : '<p class="muted" style="margin:0">Дальше в базе партий нет.</p>'}`;
    $('#ex-moves').hidden = !rows.length;
    $('#ex-moves').innerHTML = rows.map(r => {
      const n = openings.name(r.fen);
      return `<button class="cont" data-uci="${r.uci}"><b>${esc(r.san)}</b><span class="small">${pct(r.share, r.share < .1 ? 1 : 0)}<br><span class="muted">${r.games}</span></span><span>${wdlBar(r)}<span class="small muted">${esc(n?.name || '')}</span></span></button>`;
    }).join('');
  },
};

// ==================== Статистика ====================
const stats = {
  color: '', since: '', until: '',
  init() {
    $('#view-stats').onchange = e => { if (e.target.name) { this[e.target.name] = e.target.value; this.render(); } };
    $('#view-stats').onclick = e => { const b = e.target.closest('[data-id]'); if (b) { analysis.batch = []; analysis.open(b.dataset.id); } };
  },
  async render() {
    const day = g => (g.date || new Date(g.added).toISOString().slice(0, 10)).replace(/\./g, '-');
    const list = (await store.all()).filter(g => g.summary?.complete && g.color && (!this.color || g.color === this.color)
      && (!this.since || day(g) >= this.since) && (!this.until || day(g) <= this.until)).sort((a, b) => day(a) < day(b) ? -1 : day(a) > day(b) ? 1 : a.added - b.added);
    const counts = {}, tags = {}, phases = {}, acc = g => g.summary.accuracy[g.color];
    for (const g of list) for (const [ply, white, cat, tag] of g.summary.moves) {
      if ((g.color === 'white') !== !!white) continue;
      counts[cat] = (counts[cat] || 0) + 1;
      if (tag) {
        tags[tag] = (tags[tag] || 0) + 1;
        const p = ply < 20 ? 'Дебют (ходы 1–10)' : ply < 60 ? 'Середина (ходы 11–30)' : 'Конец (после 30-го)';
        phases[p] = (phases[p] || 0) + 1;
      }
    }
    const n = list.length, accs = list.filter(g => acc(g) !== null), res = k => list.filter(g => outcome(g) === k).length;
    const tile = (t, v) => `<div class="card tile" style="margin:0"><span class="muted small">${t}</span><strong>${v}</strong></div>`;
    const sorted = o => Object.entries(o).sort((a, b) => b[1] - a[1]);
    const x = i => accs.length < 2 ? 150 : 6 + i / (accs.length - 1) * 288, y = v => 96 - v * .92;
    $('#view-stats').innerHTML = `<h1>Статистика</h1><div class="card"><div class="row"><select name="color" aria-label="Цвет">${[['', 'Любой цвет'], ['white', 'Белые'], ['black', 'Чёрные']].map(([v, t]) => `<option value="${v}" ${v === this.color ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="row" style="margin-top:8px"><label class="grow small muted">С<input type="date" name="since" value="${this.since}"></label><label class="grow small muted">По<input type="date" name="until" value="${this.until}"></label></div></div>`
      + (!n ? '<p class="muted">Пока нет данных. Сюда входят проанализированные партии, у которых указано, каким цветом вы играли.</p>' : `
      <div class="two" style="margin-bottom:12px">${tile('Партий', n)}${tile('Средняя точность', accs.length ? `${(accs.reduce((a, g) => a + acc(g), 0) / accs.length).toFixed(1)}%` : '–')}
        ${tile('Ошибок за партию', (ERRORS.reduce((a, k) => a + (counts[k] || 0), 0) / n).toFixed(1))}${tile('Зевков за партию', ((counts.blunder || 0) / n).toFixed(1))}</div>
      <div class="card">Победы <b>${res('win')}</b> · ничьи <b>${res('draw')}</b> · поражения <b>${res('loss')}</b></div>
      <div class="card"><h2>Точность по партиям</h2><svg viewBox="0 0 300 100" style="width:100%;display:block">${[0, 50, 100].map(v => `<line x2="300" y1="${y(v)}" y2="${y(v)}" stroke="#454B52" stroke-width=".5"/><text x="0" y="${v === 100 ? 11 : y(v) - 1.5}" font-size="7" fill="#A3A9B0">${v}%</text>`).join('')}
        <polyline fill="none" stroke="#81B64C" stroke-width="1.500" points="${accs.map((g, i) => `${x(i)},${y(acc(g))}`).join(' ')}"/>${accs.map((g, i) => `<circle cx="${x(i)}" cy="${y(acc(g))}" r="2" fill="#81B64C"/>`).join('')}</svg></div>
      <div class="card"><h2>Самые частые ошибки</h2>${sorted(tags).length ? `<table>${sorted(tags).map(([k, v]) => `<tr><td>${TAGS[k]}</td><td><b>${v}</b></td></tr>`).join('')}${sorted(phases).map(([k, v]) => `<tr class="muted"><td>${k}</td><td>${v}</td></tr>`).join('')}</table>` : '<p class="muted">Ошибок не найдено.</p>'}</div>
      <div class="card"><h2>Мои ходы по категориям</h2><table>${CATEGORIES.map(c => `<tr><td style="width:36px">${badge(c.key)}</td><td><b>${c.en}</b> <span class="muted small">${c.ru}</span></td><td style="color:${c.color};text-align:right"><b>${counts[c.key] || 0}</b></td></tr>`).join('')}</table></div>
      <div class="card"><h2>Лучшие партии</h2>${[...accs].sort((a, b) => acc(b) - acc(a)).slice(0, 5).map(g => `<button class="item" data-id="${esc(g.id)}"><span class="res ${outcome(g)}"></span><span class="grow ellipsis">${players(g)}</span><b>${acc(g).toFixed(1)}%</b></button>`).join('')}</div>`);
  },
};

// ==================== Настройки ====================
const options = {
  init() {
    const box = $('#view-settings');
    box.onchange = e => {
      const { name, type, checked, value } = e.target;
      if (!(name in DEFAULTS)) return;
      settings[name] = type === 'checkbox' ? checked : name === 'theme' ? value : name === 'nicks' ? value.split(',').map(s => s.trim()).filter(Boolean) : +value;
      save();
      analysis.cache.clear();
    };
    box.onclick = async e => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'backup') {
        const blob = new Blob([JSON.stringify({ app: 'chess-insight', version: 1, games: await store.all() })], { type: 'application/json' });
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `chess-insight-${new Date().toISOString().slice(0, 10)}.json` });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
      if (a === 'restore') $('#restore').click();
    };
    box.addEventListener('change', async e => {
      if (e.target.id !== 'restore' || !e.target.files[0]) return;
      try { toast(`Восстановлено партий: ${await store.restore(await e.target.files[0].text())}`); } catch (err) { toast(err instanceof SyntaxError ? 'Файл повреждён или это не резервная копия.' : err.message); }
      e.target.value = '';
    });
  },
  render() {
    const pick = (name, list) => `<select name="${name}">${list.map(([v, t]) => `<option value="${v}" ${String(settings[name]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const check = (name, t) => `<label class="check"><input type="checkbox" name="${name}" ${settings[name] ? 'checked' : ''}>${t}</label>`;
    const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    $('#view-settings').innerHTML = `<h1>Настройки</h1>
      ${account.html()}${installed ? '' : '<div class="card"><h2>Установить на телефон</h2><p style="margin:0">iPhone: откройте страницу в Safari, нажмите «Поделиться» и выберите «На экран „Домой“». После этого приложение работает и без интернета, а Safari не удалит ваши партии.</p></div>'}
      <div class="card"><h2>Stockfish</h2><label>Глубина${pick('depth', [[12, '12 – быстро'], [14, '14'], [16, '16 – обычная'], [18, '18'], [20, '20 – медленно'], [22, '22']])}</label>
        <label style="margin-top:8px">Максимум на позицию${pick('time', [[0.5, '0,5 с'], [1, '1 с'], [1.5, '1,5 с'], [3, '3 с'], [5, '5 с'], [10, '10 с']])}</label>
        <label style="margin-top:8px">Вариантов${pick('multipv', [[2, '2'], [3, '3'], [4, '4'], [5, '5']])}</label>${check('live', 'Считать позицию на доске автоматически')}<p class="muted small" style="margin:0">Действует для новых анализов.</p></div>
      <div class="card"><h2>Доска</h2>${pick('theme', Object.keys(THEMES).map(t => [t, t]))}${check('arrows', 'Стрелки лучших ходов')}${check('legal', 'Подсветка возможных ходов')}${check('coords', 'Координаты')}${check('animate', 'Анимация')}</div>
      <div class="card"><h2>Мои ники</h2><input name="nicks" value="${esc(settings.nicks.join(', '))}" placeholder="Через запятую" autocapitalize="none" autocorrect="off"></div>
      <div class="card"><h2>Данные</h2><p class="muted small">Без аккаунта партии хранятся только на этом устройстве. Сделайте копию перед сменой телефона.</p><div class="row wrap"><button data-a="backup">Сохранить копию</button><button data-a="restore">Восстановить</button></div><input id="restore" type="file" accept=".json,application/json" hidden></div>
      <div class="card small muted"><h2>О приложении</h2>Chess Insight 1.1. Не связано с Chess.com и Lichess. Stockfish.js и рисунки фигур – GPL-3.0, chess.js – BSD-2-Clause, дебютные данные – Lichess (CC0 и CC BY-SA 4.0). <a href="LICENSES.txt" style="color:inherit">Лицензии</a> · <a href="privacy.html" style="color:inherit">Какие данные мы храним</a></div>`;
    account.render();
  },
};

// ==================== Запуск ====================
try {
  openings = await Openings.load();
  account.init({ toast, show }); admin.init({ toast, show });
  cloud.isBusy = () => analysis.running;
  cloud.onGames = () => { if (view === 'games') games.history(); if (view === 'stats') stats.render(); };
  games.init(); analysis.init(); explorer.init(); stats.init(); options.init();
  show('games');
  cloud.fromLink().then(text => { if (text) { toast(text); show('settings'); } else cloud.refresh(); }).catch(e => toast(e.message));
  addEventListener('online', () => cloud.refresh());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (cloud.seenAt || 0) > 60000) { cloud.seenAt = Date.now(); cloud.refresh(); } });
} catch (e) {
  $('main').innerHTML = `<div class="card">${esc(e.message)}. Проверьте интернет и обновите страницу.</div>`;
}

if ('serviceWorker' in navigator) {
  const hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const offer = w => w && hadWorker && toast('Доступна новая версия', { text: 'Обновить', run: () => w.postMessage('activate') });
    offer(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); }); });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) location.reload(); });
}
