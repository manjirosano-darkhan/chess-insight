// Экран аккаунта в настройках и панель администратора.
import { cloud } from './cloud.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const day = s => s ? new Date(s).toLocaleDateString('ru', { day: 'numeric', month: 'short', year: 'numeric' }) : '–';
const $ = s => document.querySelector(s);

// ---------- Аккаунт ----------
export const account = {
  mode: 'in',
  init({ toast, show, numbers }) {
    Object.assign(this, { toast, show, numbers });
    cloud.onUpdate = () => this.render();
    document.addEventListener('submit', async e => {
      const f = e.target;
      if (f.id !== 'login' && f.id !== 'new-password') return;
      e.preventDefault();
      const button = f.querySelector('.primary');
      button.disabled = true;
      try {
        if (f.id === 'login') {
          await cloud[this.mode === 'in' ? 'signIn' : 'signUp'](f.email.value.trim(), f.password.value);
        } else { await cloud.setPassword(f.password.value); f.reset(); toast('Пароль изменён'); }
      } catch (err) { toast(err.message); }
      button.disabled = false;
    });
  },
  html() { return cloud.enabled ? '<div class="card" id="account"></div>' : ''; },
  // Фото берётся только с серверов Google; пока его нет, видна первая буква имени
  face(size) {
    const m = cloud.me, name = m?.name || cloud.email, url = m?.avatar || '';
    return `<span class="face" style="width:${size}px;height:${size}px;font-size:${size * .45}px" aria-hidden="true">${esc(name.slice(0, 1).toUpperCase())}${url.startsWith('https://lh3.googleusercontent.com/') ? `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : ''}</span>`;
  },
  // Что сейчас с входом: «подключён» пишется только после ответа сервера
  status() {
    const m = cloud.me;
    if (!m) return cloud.state ? 'Вход сохранён, но сервер сейчас не отвечает' : 'Проверяю вход…';
    return m.admin ? 'Администратор, полный доступ' : 'Активен, полный доступ';
  },
  render() {
    // Без входа виден только экран входа, а заблокированному – только сообщение об этом
    const gate = !$('#view-login').hidden;
    if (cloud.enabled && gate === cloud.allowed) this.show(gate ? 'games' : 'login');
    if (!cloud.allowed) { this.drawGate(); return; }
    $('#view-login').innerHTML = '';  // введённый пароль не должен остаться на странице после выхода
    const button = $('#me');
    if (button) { button.innerHTML = this.face(36); this.watchFace(button); }
    this.drawCard();
    if ($('#view-profile') && !$('#view-profile').hidden) this.drawProfile();
  },
  drawCard() {
    const box = $('#account');
    if (!box || !cloud.session) return;
    const m = cloud.me;
    box.innerHTML = `<h2>Аккаунт</h2><div class="row">${this.face(44)}<div class="grow"><b class="ellipsis" style="display:block">${esc(m?.name || cloud.email)}</b><span class="muted small ellipsis" style="display:block">${esc(this.status())}</span></div></div>
      <p class="muted small" style="margin:8px 0">${esc(cloud.state)}</p>
      <div class="row wrap"><button class="primary" data-c="profile">Профиль</button>${m?.admin ? '<button data-c="admin">Управление игроками</button>' : ''}<button data-c="sync">Синхронизировать</button></div>`;
    box.onclick = e => this.click(e);
    this.watchFace(box);
  },
  drawGate() {
    const box = $('#view-login');
    if (cloud.blocked) {
      document.querySelectorAll('dialog[open]').forEach(d => d.close());
      box.innerHTML = `<h1 style="text-align:center;margin-top:24px">Chess Insight</h1><div class="card" id="blocked"><h2>Доступ закрыт</h2><p>Администратор заблокировал аккаунт <b style="overflow-wrap:anywhere">${esc(cloud.email)}</b>. Пользоваться сайтом нельзя.</p>
        <div class="row wrap"><button data-c="sync">Проверить ещё раз</button><button data-c="out">Выйти</button></div></div>`;
      box.querySelector('#blocked').onclick = e => this.click(e);
      return;
    }
    if (box.querySelector('#login')) { this.googleButton(); return; }  // не стирать то, что человек вводит
    box.innerHTML = '<h1 style="text-align:center;margin-top:24px">Chess Insight</h1><p class="muted" style="text-align:center">Разбор шахматных партий: точность, ошибки, дебюты и уровень игры</p><div class="card"></div>';
    this.drawLogin(box.querySelector('.card'));
  },
  googleButton() { cloud.hasGoogle().then(on => { const b = $('#google'); if (b) b.hidden = !on; }); },
  watchFace(box) { box.querySelectorAll('.face img').forEach(i => { i.onerror = () => i.remove(); }); },
  async click(e) {
    const c = e.target.closest('[data-c]')?.dataset.c;
    try {
      if (c === 'admin' || c === 'profile') this.show(c);
      if (c === 'back') this.show('settings');
      if (c === 'sync') await cloud.refresh();
      if (c === 'add') await cloud.addAll();
      if (c === 'out') { const blocked = cloud.blocked; await cloud.signOut(); this.toast(blocked ? 'Вы вышли.' : 'Вы вышли. Партии остались на устройстве, после входа они снова откроются.'); }
      if (c === 'delete' && confirm('Удалить аккаунт и все партии на сервере? Отменить это нельзя. Партии на этом устройстве останутся.')) { await cloud.deleteAccount(); this.toast('Аккаунт удалён'); }
    } catch (err) { this.toast(err.message); }
  },
  async drawProfile() {
    const box = $('#view-profile'), m = cloud.me;
    if (!cloud.session) return;
    if (box.querySelector('#new-password input:focus')) { const s = $('#sync-state'); if (s) s.textContent = cloud.state; return; }
    const ask = this.asked = {}, s = await this.numbers(), outside = m && !cloud.busy ? (await cloud.outside()).length : 0;
    if (ask !== this.asked || !cloud.allowed) return;
    const open = box.querySelector('details')?.open, tile = (t, v) => `<div class="card tile" style="margin:0"><span class="muted small">${t}</span><strong>${v}</strong></div>`;
    box.innerHTML = `<div class="row"><button data-c="back" aria-label="Назад к настройкам">‹</button><h1 class="grow">Профиль</h1></div>
      <div class="card"><div class="row" style="gap:14px">${this.face(72)}<div class="grow"><b style="font-size:19px;overflow-wrap:anywhere">${esc(m?.name || cloud.email.split('@')[0])}</b><br><span class="muted" style="overflow-wrap:anywhere">${esc(cloud.email)}</span></div></div>
        <dl><dt>Статус</dt><dd>${esc(this.status())}</dd><dt>Вход</dt><dd>${m ? (m.google ? 'через Google' : 'по почте и паролю') : '–'}</dd><dt>Регистрация</dt><dd>${day(m?.created_at)}</dd>
          <dt>В облаке</dt><dd>${m ? `партий: ${m.games} из ${m.limit}` : '–'}</dd><dt>Синхронизация</dt><dd id="sync-state">${esc(cloud.state || '–')}</dd></dl>
        <div class="row wrap" style="margin-top:12px"><button class="primary" data-c="sync">Синхронизировать</button>${outside ? `<button data-c="add">Добавить партии с устройства: ${outside}</button>` : ""}<button data-c="out">Выйти</button></div></div>
      <div class="two" style="margin-bottom:12px">${tile('Разобрано партий', s.done)}${tile('Средняя точность', s.accuracy)}${tile('Средний уровень игры', s.elo)}${tile('Глубоких разборов', s.deep)}</div>
      <div class="card">Победы <b>${s.win}</b> · ничьи <b>${s.draw}</b> · поражения <b>${s.loss}</b>${s.opening ? `<br><span class="muted">Чаще всего: ${esc(s.opening)}</span>` : ''}
        <p class="muted small" style="margin:8px 0 0">Точность, уровень и результаты считаются по партиям, где указан ваш цвет. Уровень – оценка качества ходов, а не рейтинг Chess.com или FIDE.</p></div>
      <div class="card"><h2>Что сохраняется в аккаунте</h2><p class="muted small" style="margin:0">Партии с разбором, статистика, настройки приложения и Stockfish, ники и сохранённые дебюты. После переустановки войдите снова, и всё вернётся.</p></div>
      <div class="card"><details ${open ? 'open' : ''}><summary class="muted" style="min-height:32px">Пароль и удаление</summary>
        <form id="new-password" class="row" style="margin:8px 0"><input type="text" name="username" autocomplete="username" value="${esc(cloud.email)}" hidden><input class="grow" type="password" name="password" minlength="8" maxlength="72" required autocomplete="new-password" placeholder="Новый пароль" aria-label="Новый пароль"><button class="primary">Сменить</button></form>
        ${m?.google ? '<p class="muted small">Для входа через Google пароль не нужен. Это пароль только для Chess Insight.</p>' : ''}<button class="danger" data-c="delete">Удалить аккаунт</button></details></div>`;
    box.onclick = e => this.click(e);
    this.watchFace(box);
  },
  drawLogin(box) {
    const isNew = this.mode === 'up';
    box.innerHTML = `<h2>${isNew ? 'Регистрация' : 'Вход'}</h2><p class="muted small">Чтобы пользоваться сайтом, войдите. Всё бесплатно, а партии и настройки будут на всех ваших устройствах.</p>
      <div class="seg"><button data-m="in" aria-pressed="${!isNew}">Вход</button><button data-m="up" aria-pressed="${isNew}">Регистрация</button></div>
      <button data-c="google" id="google" style="width:100%;background:#fff;color:#1f1f1f;font-weight:600;margin-bottom:10px" ${cloud.google ? '' : 'hidden'}>Войти через Google</button>
      <form id="login"><input name="email" type="email" required maxlength="200" autocomplete="username" autocapitalize="none" placeholder="Почта" aria-label="Почта">
        <input name="password" type="password" required minlength="8" maxlength="72" autocomplete="${isNew ? 'new-password' : 'current-password'}" placeholder="Пароль${isNew ? ', от 8 символов' : ''}" aria-label="Пароль" style="margin:8px 0">
        <button class="primary" style="width:100%">${isNew ? 'Создать аккаунт' : 'Войти'}</button></form>
      ${isNew ? '<p class="muted small" style="margin:8px 0 0">На сервере хранятся почта, время последнего входа, настройки и ваши партии. Пароль записывается только в виде хеша. <a href="privacy.html" style="color:inherit">Подробнее</a>. На почту придёт письмо со ссылкой для подтверждения.</p>' : '<button class="plain muted small" data-c="forgot">Забыли пароль?</button>'}
      <p class="muted small" style="margin:8px 0 0">Если Google не пускает, откройте сайт в Safari или Chrome, а не внутри мессенджера.${isNew ? '' : ' <a href="privacy.html" style="color:inherit">Какие данные мы храним</a>'}</p>`;
    this.googleButton();
    box.onclick = async e => {
      if (e.target.dataset.c === 'google') { location.href = cloud.googleUrl(); return; }
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (m && m !== this.mode) { this.mode = m; this.drawLogin(box); }
      if (e.target.dataset.c !== 'forgot') return;
      const field = box.querySelector('[name=email]');
      if (!field.reportValidity()) return;
      try { await cloud.recover(field.value.trim()); this.toast('Если такая почта есть, мы отправили на неё ссылку'); } catch (err) { this.toast(err.message); }
    };
  },
};

// ---------- Администратор ----------
const ACTIONS = { free: 'снят Pro', block: 'заблокирован', unblock: 'разблокирован' };
export const admin = {
  search: '', filter: '', users: [], total: 0,
  init({ toast, show }) {
    this.toast = toast;
    const box = $('#view-admin');
    box.innerHTML = `<div class="row"><button data-a="back" aria-label="Назад к настройкам">‹</button><h1 class="grow">Игроки</h1></div><div class="two" id="ad-stats" style="margin-bottom:12px"></div>
      <div class="card"><input id="ad-search" type="search" placeholder="Почта или ник" aria-label="Поиск игрока"><div class="seg" id="ad-filter" style="margin:8px 0 0">${[['', 'Все'], ['active', 'Активные'], ['pro', 'Pro'], ['blocked', 'Блок']].map(([k, t]) => `<button data-f="${k}">${t}</button>`).join('')}</div></div>
      <div class="card" id="ad-users"></div><div class="card"><h2>Журнал действий</h2><div id="ad-log" class="small"></div></div>`;
    let timer;
    $('#ad-search').oninput = e => { this.search = e.target.value; clearTimeout(timer); timer = setTimeout(() => this.load().catch(x => toast(x.message)), 350); };
    box.onclick = async e => {
      const b = e.target.closest('button');
      if (!b) return;
      try {
        if (b.dataset.a === 'back') show('settings');
        else if ('f' in b.dataset) { this.filter = b.dataset.f; await this.load(); }
        else if (b.dataset.more) await this.load(true);
        else if (b.dataset.act) await this.act(b.closest('[data-user]').dataset.user, b.dataset.act);
      } catch (err) { toast(err.message); }
    };
  },
  async render() {
    if (!cloud.me?.admin) return;
    await Promise.all([this.stats(), this.load(), this.log()]);
  },
  async stats() {
    const s = await cloud.rpc('admin_stats');
    $('#ad-stats').innerHTML = [['Игроков', s.users], ['Новых за 7 дней', s.new7], ['Активных за 7 дней', s.active7], ['С Pro', s.pro], ['Заблокировано', s.blocked], ['Партий', s.games]]
      .map(([t, v]) => `<div class="card tile" style="margin:0"><span class="muted small">${t}</span><strong>${v}</strong></div>`).join('')
      + `<p class="muted small" style="grid-column:1/-1;margin:0">База занимает ${(s.bytes / 1048576).toFixed(0)} МБ, на бесплатном тарифе доступно 500 МБ.</p>`;
  },
  async load(more = false) {
    const ask = this.asked = {};
    const r = await cloud.rpc('admin_users', { p_search: this.search, p_filter: this.filter, p_offset: more ? this.users.length : 0 });
    if (ask !== this.asked) return;  // пришёл ответ на устаревший запрос
    this.users = more ? this.users.concat(r.users) : r.users;
    this.total = r.total;
    this.draw();
  },
  draw() {
    document.querySelectorAll('#ad-filter button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === this.filter));
    $('#ad-users').innerHTML = `<h2>Найдено: ${this.total}</h2>` + this.users.map(u => `<details data-user="${esc(u.id)}" style="border-top:1px solid var(--line);padding:8px 0">
      <summary style="min-height:40px;overflow-wrap:anywhere"><b>${esc(u.email || 'без почты')}</b> ${u.admin ? '<span class="chip">админ</span>' : ''} ${u.pro ? '<span class="chip" style="background:#81B64C">Pro</span>' : ''} ${u.blocked ? '<span class="chip" style="background:#D9553F;color:#fff">блок</span>' : ''}<br><span class="muted small">${esc(u.nick)}${u.nick ? ' · ' : ''}был(а) ${day(u.last_seen)} · партий: ${u.games}</span></summary>
      <p class="small muted" style="margin:6px 0">Регистрация: ${day(u.created_at)}${u.pro ? ` · Pro до ${day(u.pro_until)}` : ''}</p>
      <div class="row wrap"><button data-act="pro30">Pro +30 дней</button><button data-act="pro365">Pro +год</button>${u.pro ? '<button data-act="free">Снять Pro</button>' : ''}${u.admin ? '' : u.blocked ? '<button data-act="unblock">Разблокировать</button>' : '<button class="danger" data-act="block">Заблокировать</button>'}</div></details>`).join('')
      + (this.users.length < this.total ? '<button data-more="1" style="width:100%;margin-top:8px">Показать ещё</button>' : '');
  },
  async act(id, act) {
    const u = this.users.find(x => x.id === id), days = act.startsWith('pro') ? +act.slice(3) : null;
    if (act === 'block' && !confirm(`Заблокировать ${u.email}? Сайт для этого аккаунта закроется.`)) return;
    if (act === 'free' && !confirm(`Снять Pro у ${u.email}?`)) return;
    await cloud.rpc('admin_set', { p_user: id, p_action: days ? 'pro' : act, ...(days && { p_days: days }) });
    this.toast('Готово');
    await this.render();
  },
  async log() {
    const rows = await cloud.rpc('admin_history');
    $('#ad-log').innerHTML = rows.map(r => `<p>${new Date(r.at).toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' })} · ${esc(r.email || 'удалён')} · ${esc(ACTIONS[r.action] || r.action.replace('pro +', 'Pro, дней: '))}</p>`).join('') || '<p class="muted">Пока пусто.</p>';
  },
};
