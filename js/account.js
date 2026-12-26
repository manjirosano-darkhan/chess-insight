// Экран аккаунта в настройках и панель администратора.
import { cloud } from './cloud.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const day = s => s ? new Date(s).toLocaleDateString('ru', { day: 'numeric', month: 'short', year: 'numeric' }) : '–';
const $ = s => document.querySelector(s);

// ---------- Аккаунт ----------
export const account = {
  mode: 'in',
  init({ toast, show }) {
    Object.assign(this, { toast, show });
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
  render() {
    const box = $('#account');
    if (!box) return;
    if (!cloud.session) {
      if (box.querySelector('#login')) return;  // не стирать то, что человек вводит
      this.drawLogin(box);
      return;
    }
    if (box.querySelector('#new-password input:focus')) { const s = $('#sync-state'); if (s) s.textContent = cloud.state; return; }
    const m = cloud.me;
    box.innerHTML = `<h2>Аккаунт</h2><p class="ellipsis"><b>${esc(cloud.email)}</b></p>
      ${m ? (m.blocked ? '<p>Аккаунт заблокирован. Партии на этом устройстве остаются доступны.</p>'
        : `<p class="small">${m.pro ? `Pro до ${day(m.pro_until)}` : 'Бесплатный'} · партий в аккаунте: ${m.games} из ${m.limit}</p>`) : ''}
      <p class="muted small" id="sync-state">${esc(cloud.state)}</p>
      <div class="row wrap">${m?.admin ? '<button class="primary" data-c="admin">Управление игроками</button>' : ''}${m?.blocked ? '' : '<button data-c="sync">Синхронизировать</button>'}<button data-c="out">Выйти</button></div>
      <details style="margin-top:10px"><summary class="muted" style="min-height:32px">Пароль и удаление</summary>
        <form id="new-password" class="row" style="margin:8px 0"><input type="text" name="username" autocomplete="username" value="${esc(cloud.email)}" hidden><input class="grow" type="password" name="password" minlength="8" maxlength="72" required autocomplete="new-password" placeholder="Новый пароль" aria-label="Новый пароль"><button class="primary">Сменить</button></form>
        <button class="danger" data-c="delete">Удалить аккаунт</button></details>`;
    box.onclick = async e => {
      const c = e.target.closest('[data-c]')?.dataset.c;
      try {
        if (c === 'admin') this.show('admin');
        if (c === 'sync') await cloud.refresh();
        if (c === 'out') await cloud.signOut();
        if (c === 'delete' && confirm('Удалить аккаунт и все партии на сервере? Отменить это нельзя. Партии на этом устройстве останутся.')) { await cloud.deleteAccount(); this.toast('Аккаунт удалён'); }
      } catch (err) { this.toast(err.message); }
    };
  },
  drawLogin(box) {
    const isNew = this.mode === 'up';
    box.innerHTML = `<h2>Аккаунт</h2><p class="muted small">Нужен, чтобы история была на всех ваших устройствах. Анализ работает и без него.</p>
      <div class="seg"><button data-m="in" aria-pressed="${!isNew}">Вход</button><button data-m="up" aria-pressed="${isNew}">Регистрация</button></div>
      <button data-c="google" id="google" style="width:100%;background:#fff;color:#1f1f1f;font-weight:600;margin-bottom:10px" ${cloud.google ? '' : 'hidden'}>Войти через Google</button>
      <form id="login"><input name="email" type="email" required maxlength="200" autocomplete="username" autocapitalize="none" placeholder="Почта" aria-label="Почта">
        <input name="password" type="password" required minlength="8" maxlength="72" autocomplete="${isNew ? 'new-password' : 'current-password'}" placeholder="Пароль${isNew ? ', от 8 символов' : ''}" aria-label="Пароль" style="margin:8px 0">
        <button class="primary" style="width:100%">${isNew ? 'Создать аккаунт' : 'Войти'}</button></form>
      ${isNew ? '<p class="muted small" style="margin:8px 0 0">На сервере хранятся почта, время последнего входа и ваши партии. Пароль записывается только в виде хеша. <a href="privacy.html" style="color:inherit">Подробнее</a>. На почту придёт письмо со ссылкой для подтверждения.</p>' : '<button class="plain muted small" data-c="forgot">Забыли пароль?</button>'}`;
    cloud.hasGoogle().then(on => { const b = $('#google'); if (b) b.hidden = !on; });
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
    if (act === 'block' && !confirm(`Заблокировать ${u.email}? Синхронизация у игрока остановится.`)) return;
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
