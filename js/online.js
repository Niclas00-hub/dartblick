import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';
import { X01 } from './x01.js';
import { load, save } from './store.js';

export const onlineReady = Boolean(SUPABASE_URL && SUPABASE_KEY);
export const gameOf = m => new X01(m.players, { startScore: m.startScore, doubleOut: m.doubleOut, legsToWin: m.legsToWin }, m.visits);

export class OnlineError extends Error {
  constructor(message, retry = false) { super(message); this.retry = retry; }
}

async function send(path, body, token) {
  let r, data = null;
  try {
    r = await fetch(SUPABASE_URL.replace(/\/+$/, '') + '/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
    });
    const text = await r.text();
    if (text) try { data = JSON.parse(text); } catch { /* keine JSON-Antwort */ }
  } catch { throw new OnlineError('Keine Verbindung zum Server.', true); }
  if (!r.ok) throw new OnlineError(data?.message ?? data?.msg ?? `Serverfehler (${r.status}).`, r.status >= 500 || r.status === 429);
  return data;
}

let session = load('session', null), pending = null;
// Gleichzeitige Aufrufe teilen sich eine Anmeldung, sonst entstünden mehrere Konten.
function valid() {
  if (session && session.expires > Date.now() + 60000) return session;
  return pending ??= (async () => {
    const r = session
      ? await send('auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh })
      : await send('auth/v1/signup', { data: {} });
    session = { token: r.access_token, refresh: r.refresh_token, expires: Date.now() + r.expires_in * 1000, id: r.user.id };
    save('session', session);
    return session;
  })().finally(() => { pending = null; });
}
const rpc = async (name, args = {}) => send('rest/v1/rpc/' + name, args, (await valid()).token);

export const online = {
  userID: async () => (await valid()).id,
  setName: name => rpc('set_profile', { p_name: name }),
  create: r => rpc('create_match', { p_start: r.startScore, p_double_out: r.doubleOut, p_legs: r.legsToWin }),
  join: code => rpc('join_match', { p_code: code }),
  start: id => rpc('start_match', { p_match: id }),
  get: id => rpc('get_match', { p_match: id }),
  leave: id => rpc('leave_match', { p_match: id }),
  submit: (id, seq, visit, finishes) => rpc('submit_visit', { p_match: id, p_seq: seq, p_darts: visit.darts, p_result: visit.result, p_finishes: finishes }),
  undo: (id, seq) => rpc('undo_visit', { p_match: id, p_seq: seq }),
  leaderboard: () => rpc('leaderboard'),
};
