// Аккаунт и синхронизация партий между устройствами.
import { CLOUD_KEY, CLOUD_URL } from './config.js';
import { store } from './games.js';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* частный режим */ } };

const MESSAGES = {
  invalid_credentials: 'Неверная почта или пароль.', user_already_exists: 'Эта почта уже зарегистрирована. Нажмите «Войти».', email_exists: 'Эта почта уже зарегистрирована.',
  weak_password: 'Слишком простой пароль: нужно не меньше 8 символов.', email_address_invalid: 'Такая почта не подходит.', validation_failed: 'Проверьте почту и пароль.',
  over_request_rate_limit: 'Слишком много попыток. Подождите несколько минут.', signup_disabled: 'Регистрация сейчас закрыта.', email_not_confirmed: 'Подтвердите почту по ссылке из письма.',
  email_address_not_authorized: 'Регистрация для всех ещё не открыта: подключаем отправку писем. Войдите через Google.', over_email_send_rate_limit: 'Письма отправляются слишком часто. Попробуйте через час.',
  same_password: 'Новый пароль совпадает со старым.', games_limit: 'В аккаунте закончилось место для партий.', admin_protected: 'Администратора заблокировать нельзя.', forbidden: 'Нет доступа.', account_blocked: 'Аккаунт заблокирован администратором.', user_banned: 'Аккаунт заблокирован администратором.',
};
async function request(path, { method = 'POST', body, token, headers } = {}) {
  let r;
  try {
    r = await fetch(CLOUD_URL + path, { method, headers: { apikey: CLOUD_KEY, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...headers }, body: body && JSON.stringify(body) });
  } catch { throw Object.assign(new Error('Нет связи с сервером. Проверьте интернет.'), { offline: true }); }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* не JSON */ }
  if (!r.ok) {
    const code = data?.error_code || (MESSAGES[data?.message] ? data.message : data?.code);
    throw Object.assign(new Error(MESSAGES[code] || `Сервер ответил ошибкой ${r.status}.`), { status: r.status, code });
  }
  return data;
}

// Очередь изменений, ещё не отправленных на сервер: id → {op, t}
const queue = {
  all: () => read('sync-queue', {}),
  add(id, op) { const q = this.all(); q[id] = { op, t: Date.now() + Math.random() }; write('sync-queue', q); },
  done(id, t) { const q = this.all(); if (q[id]?.t === t) { delete q[id]; write('sync-queue', q); } },
};

export const cloud = {
  enabled: !!CLOUD_URL, me: null, state: '', busy: false, onUpdate: () => {}, onGames: () => {}, isBusy: () => false,
  prefs: null,  // { get, apply, forget } – настройки приложения
  get session() { return read('cloud-session', null); },
  // Блокировка запоминается на устройстве, чтобы её нельзя было обойти, выключив интернет
  get blocked() { return !!this.session && read('cloud-blocked', null) === this.session.user; },
  get allowed() { return !!this.session && !this.blocked; },
  async loadMe() {
    this.me = await this.rpc('me');
    write('cloud-blocked', this.me.blocked ? this.session?.user : null);
  },
  // Раз в минуту: не заблокировали ли игрока, пока сайт открыт
  async check() {
    if (!this.session || document.hidden || this.busy) return;
    const was = this.blocked;
    try { await this.loadMe(); } catch { return; }
    if (this.blocked !== was) await this.refresh();
  },
  get email() { return this.session?.email || ''; },

  keep(d) {
    write('cloud-session', { access: d.access_token, refresh: d.refresh_token, expires: Date.now() + d.expires_in * 1000, email: d.user?.email || this.email, user: d.user?.id || this.session?.user });
    if (!this.session) throw new Error('Браузер не сохраняет вход. Выключите частный режим и попробуйте снова.');
  },
  async signUp(email, password) {
    const d = await request('/auth/v1/signup', { body: { email, password } });
    if (!d.access_token) throw new Error('Мы отправили письмо. Откройте ссылку в нём, затем войдите.');
    await this.entered(d);
  },
  // Кнопка Google показывается, только когда этот вход включён на сервере
  async hasGoogle() {
    if (this.google === undefined) this.google = await request('/auth/v1/settings', { method: 'GET' }).then(s => !!s.external?.google, () => undefined);
    return this.google;
  },
  googleUrl() {
    write('oauth-started', Date.now());
    return `${CLOUD_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(location.origin + location.pathname)}`;
  },
  async recover(email) { await request('/auth/v1/recover', { body: { email } }); },
  // Возврат по ссылке из письма: вход передаётся в адресе после #
  async fromLink() {
    const h = new URLSearchParams(location.hash.slice(1));
    const query = new URLSearchParams(location.search), started = read('oauth-started', 0);
    if (!h.has('access_token') && !h.has('error') && !h.has('error_code') && !query.has('error')) return '';
    history.replaceState(null, '', location.pathname);
    write('oauth-started', null);
    const oauth = Date.now() - started < 600000;  // вход через Google начат на этом устройстве
    if (!h.has('access_token') && oauth) return 'Вход через Google не завершён. Попробуйте ещё раз.';
    if (!h.has('access_token')) return 'Ссылка из письма устарела или уже использована. Запросите новую.';
    const access = h.get('access_token'), user = await request('/auth/v1/user', { method: 'GET', token: access });
    if (!oauth && !confirm(`Войти в аккаунт ${user.email}?`)) return '';
    await this.entered({ access_token: access, refresh_token: h.get('refresh_token'), expires_in: +h.get('expires_in') || 3600, user });
    if (this.blocked) return 'Аккаунт заблокирован администратором.';
    if (oauth) return 'Вы вошли через Google.';
    return h.get('type') === 'recovery' ? 'Вы вошли. Задайте новый пароль: Настройки → Аккаунт → Пароль.' : 'Почта подтверждена, вы вошли.';
  },
  async signIn(email, password) { await this.entered(await request('/auth/v1/token?grant_type=password', { body: { email, password } })); },
  async entered(d) {
    this.keep(d);
    const sync = read('sync-state', null);
    if (sync?.user !== d.user.id) {
      write('sync-state', { user: d.user.id, since: null, seen: {} });
      write('sync-queue', null);
      this.prefs?.forget();  // у нового аккаунта главнее его собственные настройки
      const local = await store.all();
      if (local.length && confirm(`На этом устройстве есть партии: ${local.length}. Добавить их в аккаунт?`)) local.forEach(g => queue.add(g.id, 'put'));
    }
    await this.refresh();
  },
  // Партии этого устройства, которых нет в аккаунте (человек отказался добавить их при входе)
  async outside() {
    const seen = read('sync-state', null)?.seen || {}, wait = queue.all();
    return (await store.all()).filter(g => !seen[g.id] && !wait[g.id]);
  },
  async addAll() { for (const g of await this.outside()) queue.add(g.id, 'put'); await this.refresh(); },
  async signOut() {
    const token = this.session?.access;
    write('cloud-session', null);
    this.me = null; this.state = '';
    this.onUpdate();
    if (token) await request('/auth/v1/logout?scope=local', { token }).catch(() => {});
  },
  async token() {
    const fresh = () => { const s = this.session; return s && s.expires - Date.now() > 60000 ? s.access : null; };
    if (!this.session) throw Object.assign(new Error('Войдите в аккаунт.'), { status: 401 });
    if (fresh()) return fresh();
    // одна вкладка обновляет вход, остальные ждут
    const renew = async () => {
      if (fresh()) return fresh();
      const s = this.session;
      if (!s) throw Object.assign(new Error('Войдите в аккаунт.'), { status: 401 });
      try { this.keep(await request('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh } })); } catch (e) {
        if (e.status === 400 || e.status === 401 || e.status === 403) { write('cloud-session', null); this.me = null; this.onUpdate(); throw Object.assign(new Error('Вход устарел. Войдите ещё раз.'), { status: 401 }); }
        throw e;
      }
      return this.session.access;
    };
    return navigator.locks ? navigator.locks.request('chess-insight-auth', renew) : renew();
  },
  async rpc(name, body = {}) { return request(`/rest/v1/rpc/${name}`, { body, token: await this.token() }); },
  async setPassword(password) { await request('/auth/v1/user', { method: 'PUT', body: { password }, token: await this.token() }); },
  async deleteAccount() {
    await this.rpc('delete_me');
    write('cloud-session', null); write('sync-state', null); write('sync-queue', null);
    this.me = null; this.state = '';
    this.onUpdate();
  },
  async refresh() {
    if (!this.enabled || !this.session) return;
    try { await this.loadMe(); } catch (e) { this.state = e.message; this.onUpdate(); return; }
    this.onUpdate();
    if (this.me.blocked) return;
    await this.syncPrefs().catch(() => {});  // не вышло – отправятся при следующем обращении
    await this.sync();
  },
  // Настройки: побеждает последнее изменение
  async syncPrefs() {
    if (!this.prefs || !this.session || !this.me || this.me.blocked) return;
    const mine = this.prefs.get(), theirs = this.me.settings;
    if (theirs && (theirs.updated || 0) > (mine.updated || 0)) this.prefs.apply(theirs);
    else if (!theirs || (mine.updated || 0) > (theirs.updated || 0)) { await this.rpc('save_settings', { p_settings: mine }); if (this.me) this.me.settings = mine; }
  },
  prefsLater() {
    clearTimeout(this.prefsTimer);
    if (this.session) this.prefsTimer = setTimeout(() => this.syncPrefs().catch(() => {}), 1500);
  },

  later() {
    if (!this.session || !this.me) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 3000);
  },
  async sync() {
    if (this.busy || !this.session || !this.me || this.me.blocked) return;
    if (this.isBusy()) { this.later(); return; }
    this.busy = true;
    this.state = 'Синхронизация…';
    this.onUpdate();
    try {
      const changed = await this.pull();
      const before = Object.keys(queue.all()).length, full = await this.push();
      if (Object.keys(queue.all()).length !== before) this.me = await this.rpc('me');
      this.state = full ? `В аккаунте закончилось место: сохраняется до ${this.me.limit} партий. Остальные остаются на этом устройстве.` : `Синхронизировано в ${new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}`;
      if (changed) this.onGames();
    } catch (e) { this.state = e.message; }
    this.busy = false;
    this.onUpdate();
  },
  async pull() {
    const user = this.session.user, state = read('sync-state', { user, since: null, seen: {} });
    let since = state.since && new Date(Date.parse(state.since) - 10000).toISOString(), changed = 0;
    for (;;) {
      const token = await this.token();
      const rows = await request(`/rest/v1/games?select=id,updated_at,deleted&order=updated_at&limit=500${since ? `&updated_at=gt.${encodeURIComponent(since)}` : ''}`, { method: 'GET', token });
      const need = [];
      for (const r of rows) {
        since = r.updated_at;
        if (state.seen[r.id] === r.updated_at) continue;
        const pending = queue.all()[r.id];
        if (r.deleted) { if (!pending) { await store.drop(r.id); changed++; } state.seen[r.id] = r.updated_at; } else if (pending?.op !== 'del') need.push(r.id);
      }
      for (let i = 0; i < need.length; i += 10) {
        const list = need.slice(i, i + 10).map(id => `"${id.replace(/["\\]/g, '')}"`).join(',');
        for (const r of await request(`/rest/v1/games?select=id,updated_at,data&deleted=is.false&id=in.(${encodeURIComponent(list)})`, { method: 'GET', token })) {
          const local = await store.get(r.id), pending = queue.all()[r.id];
          // свои неотправленные изменения важнее, если только на сервере анализ не полнее
          if (r.data?.id === r.id && Array.isArray(r.data.moves) && (!pending || (!local?.summary?.complete && r.data.summary?.complete))) {
            await store.apply(r.data);
            if (pending) queue.done(r.id, pending.t);
            changed++;
          }
          state.seen[r.id] = r.updated_at;
        }
      }
      write('sync-state', { ...state, since });
      if (rows.length < 500) return changed;
    }
  },
  async push() {
    let full = false;
    for (const [id, { op, t }] of Object.entries(queue.all())) {
      if (this.isBusy()) break;
      const game = op === 'put' ? await store.get(id) : null;
      if (op === 'put' && (!game || full)) { if (!game) queue.done(id, t); continue; }
      try {
        const [row] = await request('/rest/v1/games?on_conflict=user_id,id&select=id,updated_at', {
          token: await this.token(), headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: { id, data: game, deleted: !game } });
        const state = read('sync-state', { user: this.session.user, since: null, seen: {} });
        state.seen[id] = row.updated_at;
        write('sync-state', state);
        queue.done(id, t);
      } catch (e) {
        if (e.code === 'games_limit') { full = true; continue; }
        throw e;
      }
    }
    return full;
  },
};

store.onChange = (id, op) => { if (cloud.enabled && read('sync-state', null)) { queue.add(id, op); cloud.later(); } };
