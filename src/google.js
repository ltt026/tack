// Google sign-in (for boards) and read-only Google Calendar (for the owner). One OAuth client does both.
const te = new TextEncoder(), td = new TextDecoder();
const b64 = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export const same = (a, b) => { const x = te.encode(a), y = te.encode(b); return x.length === y.length && crypto.subtle.timingSafeEqual(x, y); };
export async function mac(env, text) {
  const key = await crypto.subtle.importKey('raw', te.encode(env.SYNC_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, te.encode(text)));
}
/** Signed notes to ourselves: nobody else can make or change one, and each expires. */
const seal = async (env, kind, o) => { const p = b64(te.encode(JSON.stringify(o))); return `${p}.${await mac(env, `${kind}:${p}`)}`; };
async function unseal(env, kind, s) {
  const [p, m] = String(s || '').split('.'); if (!p || !m || !same(m, await mac(env, `${kind}:${p}`))) return null;
  try { const o = JSON.parse(td.decode(unb64(p))); return o.exp > Date.now() ? o : null; } catch { return null; }
}
const cookie = (req, name) => (req.headers.get('Cookie') || '').split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
const setCookie = (url, name, v, age) => `${name}=${v}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${age}${url.protocol === 'https:' ? '; Secure' : ''}`;

export const ready = env => !!(env.GOOGLE_ID && env.GOOGLE_SECRET);
const at = (env, real) => env.TEST && env.GOOGLE_BASE ? env.GOOGLE_BASE + new URL(real).pathname : real;
const CAL = ['https://www.googleapis.com/auth/calendar.events.readonly', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'];

/** Who is signed in on this browser: { sub, email, name } or null. */
export const whoIs = (req, env) => unseal(env, 'who', cookie(req, 'tack_who'));
export const signOut = url => setCookie(url, 'tack_who', '', 0);

/** Where to send the browser, plus a cookie that ties the reply to this browser. */
export async function begin(url, env, what, board) {
  const n = hex(crypto.getRandomValues(new Uint8Array(16))), calendar = what === 'calendar', q = new URLSearchParams({
    client_id: env.GOOGLE_ID, redirect_uri: url.origin + '/api/google/callback', response_type: 'code', scope: ['openid', 'email', ...(calendar ? CAL : ['profile'])].join(' '),
    state: await seal(env, 'state', { what, board, n, exp: Date.now() + 6e5 }), prompt: calendar ? 'consent' : 'select_account', ...(calendar ? { access_type: 'offline' } : {}),
  });
  return { url: `${at(env, 'https://accounts.google.com/o/oauth2/v2/auth')}?${q}`, cookie: setCookie(url, 'tack_n', n, 600) };
}
const token = (env, o) => fetch(at(env, 'https://oauth2.googleapis.com/token'), { method: 'POST', body: new URLSearchParams({ client_id: env.GOOGLE_ID, client_secret: env.GOOGLE_SECRET, ...o }), signal: AbortSignal.timeout(10000) });

/** Google sends the browser back here. saveCalendar stores the owner's calendar permission. */
export async function finish(req, url, env, saveCalendar) {
  const st = await unseal(env, 'state', url.searchParams.get('state')), h = new Headers({ 'Cache-Control': 'no-store' }); h.append('Set-Cookie', setCookie(url, 'tack_n', '', 0));
  const to = (result, extra) => { if (extra) h.append('Set-Cookie', extra); h.set('Location', st?.what === 'board' ? `/board?b=${st.board}&signin=${result}` : `/#cal=${result}`); return new Response(null, { status: 302, headers: h }); };
  if (!st || !same(cookie(req, 'tack_n') || '', st.n)) return to('expired');
  const code = url.searchParams.get('code'); if (!code) return to('declined');
  const r = await token(env, { code, grant_type: 'authorization_code', redirect_uri: url.origin + '/api/google/callback' }).catch(() => null); if (!r?.ok) return to('failed');
  const t = await r.json(); let me; try { me = JSON.parse(td.decode(unb64(t.id_token.split('.')[1]))); } catch { return to('failed'); } // straight from Google over TLS
  if (me.aud !== env.GOOGLE_ID || !/^(https:\/\/)?accounts\.google\.com$/.test(me.iss) || !me.sub) return to('failed');
  if (st.what === 'calendar') {
    const got = String(t.scope || '').split(' '); if (!t.refresh_token || !CAL.every(s => got.includes(s))) return to('partial'); // boxes were left unticked
    await saveCalendar({ refresh: t.refresh_token, email: me.email }); return to('ok');
  }
  const age = 90 * 86400, who = { sub: me.sub, email: me.email || '', name: String(me.name || me.email || 'Guest').slice(0, 36), exp: Date.now() + age * 1000 };
  return to('ok', setCookie(url, 'tack_who', await seal(env, 'who', who), age));
}
export const revoke = (env, refresh) => fetch(at(env, 'https://oauth2.googleapis.com/revoke'), { method: 'POST', body: new URLSearchParams({ token: refresh }), signal: AbortSignal.timeout(8000) }).catch(() => {});

/** A short-lived access key. Throws { lost: true } if Google no longer accepts the permission. */
export async function access(env, refresh) {
  const r = await token(env, { refresh_token: refresh, grant_type: 'refresh_token' });
  if (!r.ok) throw Object.assign(new Error('google ' + r.status), { lost: r.status === 400 && (await r.json().catch(() => ({}))).error === 'invalid_grant' });
  const t = await r.json(); return { key: t.access_token, exp: Date.now() + (t.expires_in - 60) * 1000 };
}
/** Events between two moments, from every calendar ticked in Google Calendar. */
export async function events(env, key, from, to) {
  const get = async (path, q) => { const r = await fetch(`${at(env, 'https://www.googleapis.com/calendar/v3/' + path)}?${new URLSearchParams(q)}`, { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error('calendar ' + r.status); return r.json(); };
  const cals = ((await get('users/me/calendarList', { fields: 'items(id,selected,primary)', maxResults: 100 })).items || []).filter(c => c.selected || c.primary).slice(0, 12);
  const lists = await Promise.allSettled(cals.map(c => get(`calendars/${encodeURIComponent(c.id)}/events`, { singleEvents: 'true', orderBy: 'startTime', maxResults: 250, timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), fields: 'items(id,iCalUID,status,summary,start,end,location,htmlLink,transparency,attendees(self,responseStatus))' })));
  if (lists.length && lists.every(l => l.status === 'rejected')) throw lists[0].reason;
  const out = new Map();
  for (const l of lists) for (const e of l.value?.items || []) {
    if (e.status === 'cancelled' || e.attendees?.some(a => a.self && a.responseStatus === 'declined')) continue;
    const day = !!e.start?.date, o = { title: (e.summary || 'Busy').slice(0, 200), day: day ? 1 : 0, ...(day ? { from: e.start.date, to: e.end?.date || e.start.date } : {}), start: day ? 0 : Date.parse(e.start.dateTime), end: day ? 0 : Date.parse(e.end.dateTime), free: e.transparency === 'transparent' ? 1 : 0, where: (e.location || '').slice(0, 120), url: /^https:\/\//.test(e.htmlLink || '') ? e.htmlLink : '' };
    out.set((e.iCalUID || e.id) + (o.from || o.start), o); // the same meeting can sit on two calendars
  }
  return [...out.values()].sort((a, b) => a.start - b.start);
}
