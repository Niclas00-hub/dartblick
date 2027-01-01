import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';
import { X01 } from './x01.js';
import { load, save } from './store.js';

export const onlineReady = Boolean(SUPABASE_URL && SUPABASE_KEY);
export const gameOf = m => new X01(m.players.map(({ id, name }) => ({ id, name })), { startScore: m.startScore, doubleOut: m.doubleOut, legsToWin: m.legsToWin }, m.visits);

export class OnlineError extends Error {
  constructor(message, retry = false, status = 0) { super(message); this.retry = retry; this.status = status; }
}
const TEXT = {
  invalid_credentials: 'E-Mail oder Passwort stimmt nicht.',
  user_already_exists: 'Mit dieser E-Mail gibt es schon ein Konto. Melde dich damit an.',
  email_exists: 'Mit dieser E-Mail gibt es schon ein Konto. Melde dich damit an.',
  weak_password: 'Das Passwort ist zu einfach. Nimm ein längeres.',
  same_password: 'Das ist schon dein Passwort.',
  email_address_invalid: 'Diese E-Mail-Adresse wird nicht angenommen.',
  validation_failed: 'Prüfe E-Mail und Passwort.',
  email_address_not_authorized: 'Die Registrierung ist noch nicht freigeschaltet. Auf dem Server muss die E-Mail-Bestätigung aus sein.',
  signup_disabled: 'Neue Konten sind gerade abgeschaltet.',
  email_not_confirmed: 'Diese E-Mail ist noch nicht bestätigt. Öffne den Link in der Mail.',
  over_request_rate_limit: 'Zu viele Versuche. Warte ein paar Minuten.',
  over_email_send_rate_limit: 'Zu viele Versuche. Warte ein paar Minuten.',
};

async function send(path, body, token, method = 'POST') {
  let r, data = null;
  try {
    r = await fetch(SUPABASE_URL.replace(/\/+$/, '') + '/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
    });
    const text = await r.text();
    if (text) try { data = JSON.parse(text); } catch { /* keine JSON-Antwort */ }
  } catch { throw new OnlineError('Keine Verbindung zum Server.', true); }
  if (!r.ok) throw new OnlineError(TEXT[data?.error_code] ?? data?.message ?? data?.msg ?? `Serverfehler (${r.status}).`, r.status >= 500 || r.status === 429, r.status);
  return data;
}

let session = load('session', null), pending = null;
const keep = r => { session = { token: r.access_token, refresh: r.refresh_token, expires: Date.now() + r.expires_in * 1000, id: r.user.id, email: r.user.email }; save('session', session); return session; };
const drop = () => { session = null; save('session', null); };

// Gleichzeitige Aufrufe teilen sich eine Erneuerung, jeder Schlüssel dafür gilt nur einmal.
function valid(force) {
  if (!session) return Promise.reject(new OnlineError('Bitte melde dich an.', false, 401));
  if (!force && session.expires > Date.now() + 60000) return Promise.resolve(session);
  return pending ??= (async () => {
    const was = session;
    try { return keep(await send('auth/v1/token?grant_type=refresh_token', { refresh_token: was.refresh })); } catch (e) {
      if (!e.retry && session === was) { drop(); throw new OnlineError('Deine Anmeldung ist abgelaufen. Bitte melde dich neu an.', false, 401); }
      throw e;
    }
  })().finally(() => { pending = null; });
}
async function rpc(name, args = {}) {
  try { return await send('rest/v1/rpc/' + name, args, (await valid()).token); } catch (e) {
    if (e.status !== 401 || !session) throw e;
    return send('rest/v1/rpc/' + name, args, (await valid(true)).token);
  }
}

export const auth = {
  get session() { return session; },
  signIn: async (email, password) => keep(await send('auth/v1/token?grant_type=password', { email, password })),
  signUp: async (email, password) => {
    const r = await send('auth/v1/signup', { email, password });
    if (!r?.access_token) throw new OnlineError('Das Konto ist angelegt. Bestätige noch die E-Mail und melde dich dann an.');
    return keep(r);
  },
  setPassword: async password => { await send('auth/v1/user', { password }, (await valid()).token, 'PUT'); },
  signOut: async () => { const s = session; drop(); if (s) await send('auth/v1/logout?scope=local', {}, s.token).catch(() => {}); },
};

export const online = {
  setProfile: p => rpc('set_profile', { p_name: p.name, p_avatar: p.avatar, p_motto: p.motto, p_darts: p.darts, p_double: p.double }),
  profiles: ids => rpc('get_profiles', { p_ids: ids }),
  saveGames: games => rpc('save_games', { p_games: games }),
  listGames: since => rpc('list_games', { p_since: since }),
  deleteAccount: () => rpc('delete_account'),
  create: r => rpc('create_match', { p_start: r.startScore, p_double_out: r.doubleOut, p_legs: r.legsToWin }),
  join: code => rpc('join_match', { p_code: code }),
  start: id => rpc('start_match', { p_match: id }),
  ready: id => rpc('ready_match', { p_match: id }),
  rematch: id => rpc('rematch', { p_match: id }),
  get: id => rpc('get_match', { p_match: id }),
  leave: id => rpc('leave_match', { p_match: id }),
  submit: (id, seq, visit, finishes) => rpc('submit_visit', { p_match: id, p_seq: seq, p_darts: visit.darts, p_result: visit.result, p_finishes: finishes }),
  undo: (id, seq) => rpc('undo_visit', { p_match: id, p_seq: seq }),
  live: (id, seq, darts) => rpc('set_live', { p_match: id, p_seq: seq, p_darts: darts }),
  cam: (id, wants, cam) => rpc('set_cam', { p_match: id, p_wants: wants, p_cam: cam }),
  leaderboard: () => rpc('leaderboard'),
};
