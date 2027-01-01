import { DurableObject } from 'cloudflare:workers';
import { isDate, dueText, merge, nextAlert, alertTimes, digest, wall, epochOf, addDays, parse, nextStep, DEFAULTS } from '../public/core.js';
import { newVapid, send } from './push.js';
import { cleanItem, boardDigests } from './board.js';
import { hex, same, mac, ready, whoIs, signOut, begin, finish, revoke, access, events } from './google.js';

const json = (o, status = 200) => Response.json(o, { status, headers: { 'Cache-Control': 'no-store' } });
/** A board link is board.version.signature, so a made-up link is refused before any storage is touched.
 *  The owner's own devices use the same link plus a second signature. */
async function boardToken(env, id, gen, owner) {
  const link = `${id}.${gen}.${(await mac(env, `board:${id}:${gen}`)).slice(0, 40)}`;
  return owner ? `${link}.${(await mac(env, `owner:${id}:${gen}`)).slice(0, 40)}` : link;
}
const store = (env, name) => env.STORE.get(env.STORE.idFromName(name));
const pass = (req, extra = {}) => { const r = new Request(req); for (const k of ['Board', 'Gen', 'Owner', 'Who']) { r.headers.delete('X-Tack-' + k); if (extra[k]) r.headers.set('X-Tack-' + k, extra[k]); } return r; };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (!env.SYNC_KEY) return json({ error: 'SYNC_KEY is not set. Run setup.sh.' }, 503);
    if (+(req.headers.get('Content-Length') || 0) > 2e6) return json({ error: 'Too large' }, 413);
    if (url.pathname === '/api/google/callback') return finish(req, url, env, g => store(env, 'main').saveCalendar(g));
    const key = req.headers.get('Authorization')?.replace(/^Bearer /, '') || req.headers.get('Sec-WebSocket-Protocol')?.split(',')[1]?.trim() || '';

    const b = /^\/api\/b\/([a-f0-9]{20})\//.exec(url.pathname);
    if (b) {
      const gen = key.split('.')[1] || '', ok = /^\d{1,6}$/.test(gen), owner = ok && same(key, await boardToken(env, b[1], gen, true));
      if (!owner && !(ok && same(key, await boardToken(env, b[1], gen)))) return json({ error: 'Not a valid board link' }, 401);
      if (url.pathname.endsWith('/signin')) { if (!ready(env)) return json({ error: 'Google sign-in is not set up' }, 503); const g = await begin(url, env, 'board', b[1]); return Response.json({ url: g.url }, { headers: { 'Set-Cookie': g.cookie } }); }
      if (url.pathname.endsWith('/signout')) return Response.json({ ok: true }, { headers: { 'Set-Cookie': signOut(url) } });
      const who = owner ? null : await whoIs(req, env);
      return store(env, 'board:' + b[1]).fetch(pass(req, { Board: b[1], Gen: gen, Owner: owner ? '1' : '', Who: who ? encodeURIComponent(JSON.stringify(who)) : '' }));
    }
    if (url.pathname !== '/api/claim' && !same(key, env.SYNC_KEY)) return json({ error: 'Not linked' }, 401);
    if (url.pathname === '/api/google/start' && req.method === 'POST') { if (!ready(env)) return json({ error: 'Google is not set up' }, 503); const g = await begin(url, env, 'calendar'); return Response.json({ url: g.url }, { headers: { 'Set-Cookie': g.cookie } }); }
    if (url.pathname === '/api/boards' && req.method === 'POST') { // only the owner's own devices get here
      const q = await req.json().catch(() => ({}));
      if (q.do === 'new') {
        const id = hex(crypto.getRandomValues(new Uint8Array(10)));
        await store(env, 'board:' + id).startBoard(id, String(q.name || 'Board').trim().slice(0, 80) || 'Board', q.tz, ready(env) && !!q.signin);
        return json({ id, token: await boardToken(env, id, 1, true) });
      }
      if (!/^[a-f0-9]{20}$/.test(q.id || '')) return json({ error: 'Unknown board' }, 404);
      const board = store(env, 'board:' + q.id), gen = q.do === 'relink' ? await board.relink() : await board.version(); if (!gen) return json({ error: 'Unknown board' }, 404);
      if (q.do === 'relink' || q.do === 'token') return json({ token: await boardToken(env, q.id, gen, true) });
      if (q.do === 'signin') { if (q.on && !ready(env)) return json({ error: 'Google is not set up' }, 503); await board.setSignin(!!q.on); return json({ ok: true }); }
      if (q.do === 'people') return json({ people: await board.people() });
      if (q.do === 'person') { await board.setPerson(String(q.sub), !!q.out); return json({ ok: true }); }
      if (q.do === 'delete') { await board.endBoard(); return json({ ok: true }); }
      return json({ error: 'Unknown action' }, 400);
    }
    return store(env, 'main').fetch(pass(req));
  },
};

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, data TEXT NOT NULL, seq INTEGER NOT NULL, next INTEGER, fired INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS i_seq ON items(seq); CREATE INDEX IF NOT EXISTS i_next ON items(next);
      CREATE TABLE IF NOT EXISTS subs(endpoint TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS gone(endpoint TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS outbox(n INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL, payload TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, made INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS people(sub TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, seen INTEGER NOT NULL, out INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
    if (!this.meta('epoch')) this.meta('epoch', crypto.randomUUID());
    this.board = this.meta('board') || '';
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  meta(k, v) {
    if (v !== undefined) this.sql.exec('INSERT OR REPLACE INTO meta VALUES(?,?)', k, JSON.stringify(v));
    else { const r = this.sql.exec('SELECT v FROM meta WHERE k=?', k).toArray()[0]; return r && JSON.parse(r.v); }
  }
  get(id) { const r = this.sql.exec('SELECT * FROM items WHERE id=?', id).toArray()[0]; return r && { ...r, item: JSON.parse(r.data) }; }
  settings() { return this.board ? { ...DEFAULTS, tz: this.get('board')?.item.v.tz || 'UTC' } : { ...DEFAULTS, ...this.get('settings')?.item.v }; }
  live() { return this.sql.exec("SELECT data FROM items WHERE id!='settings'").toArray().map(r => JSON.parse(r.data)).filter(i => !i.v.del && !i.v.done); }

  // ---- boards (called by the Worker for the owner only) ----
  async startBoard(id, name, tz, signin) {
    if (this.meta('board')) return;
    this.meta('board', this.board = id); this.meta('gen', 1);
    const v = { name, tz: tz || 'UTC' }, t = Date.now(); await this.apply([{ id: 'board', v, t: { name: t, tz: t } }]); if (signin) await this.setSignin(true);
  }
  version() { return this.meta('gen') || 0; }
  signin() { return !!this.get('board')?.item.v.signin; }
  async setSignin(on) {
    await this.apply([{ id: 'board', v: { signin: on ? 1 : 0 }, t: { signin: Date.now() } }], { trusted: true });
    if (on) { for (const r of this.sql.exec('SELECT * FROM subs').toArray()) { const d = JSON.parse(r.data); if (!d.sub && !d.owner) this.sql.exec('DELETE FROM subs WHERE endpoint=?', r.endpoint); } this.hangUp('guest'); }
  }
  people() { return this.sql.exec('SELECT sub, name, email, out FROM people ORDER BY name').toArray(); }
  async setPerson(sub, out) {
    this.sql.exec('UPDATE people SET out=? WHERE sub=?', out ? 1 : 0, sub); if (!out) return;
    for (const r of this.sql.exec('SELECT * FROM subs').toArray()) if (JSON.parse(r.data).sub === sub) this.sql.exec('DELETE FROM subs WHERE endpoint=?', r.endpoint);
    this.hangUp('p:' + sub);
  }
  /** The signed-in person's name here. Two people never share one, so nobody can pass for someone else. */
  person({ sub, name, email }) {
    const was = this.sql.exec('SELECT * FROM people WHERE sub=?', sub).toArray()[0], now = Date.now();
    if (was) { if (now - was.seen > 36e5) this.sql.exec('UPDATE people SET seen=?, email=? WHERE sub=?', now, email, sub); return was; }
    if (this.sql.exec('SELECT COUNT(*) n FROM people').one().n >= 200) return { out: 1 };
    const taken = new Set([this.meta('ownerName'), ...this.people().map(p => p.name)].filter(Boolean).map(n => n.toLowerCase())); let n = name; for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name} ${i}`;
    this.sql.exec('INSERT INTO people VALUES(?,?,?,?,0)', sub, n, email, now); return { sub, name: n, out: 0 };
  }
  hangUp(tag) { for (const ws of this.ctx.getWebSockets(tag)) try { ws.close(4001, 'link changed'); } catch {} }
  relink() { const g = this.meta('gen'); if (!g) return 0; this.meta('gen', g + 1); this.sql.exec('DELETE FROM subs'); this.hangUp(); return g + 1; }
  async endBoard() {
    if (!this.meta('board')) return;
    for (const t of ['items', 'subs', 'people', 'outbox']) this.sql.exec('DELETE FROM ' + t); this.meta('gen', 0); this.meta('digestAt', 0); this.hangUp(); await this.ctx.storage.deleteAlarm();
  }

  // ---- the owner's Google Calendar ----
  saveCalendar(g) { this.meta('gcal', g); this.gkey = null; this.gday = {}; }
  /** Events for some days in the saved time zone. Never throws: says what's wrong instead. */
  async calendar({ from, days = 7, fresh } = {}) {
    const g = this.meta('gcal'), base = { ready: ready(this.env), connected: !!g && !g.lost, lost: !!g?.lost, email: g?.email || '' }; if (!base.ready || !base.connected) return { ...base, events: [] };
    const { tz } = this.settings(), id = `${from}/${days}/${tz}`, had = (this.gday ||= {})[id]; if (!fresh && had && Date.now() - had.at < 3e5) return { ...base, events: had.list };
    try {
      if (!(this.gkey?.exp > Date.now())) this.gkey = await access(this.env, g.refresh);
      const list = await events(this.env, this.gkey.key, epochOf(from, '00:00', tz), epochOf(addDays(from, days), '00:00', tz)); if (Object.keys(this.gday).length > 12) this.gday = {}; this.gday[id] = { at: Date.now(), list }; return { ...base, events: list };
    } catch (e) {
      console.error('calendar', e.message); this.gkey = null; if (e.lost) { this.meta('gcal', { ...g, lost: 1 }); return { ...base, connected: false, lost: true, events: [] }; }
      return { ...base, events: had?.list || [], stale: true };
    }
  }

  /** One key for the whole server, because a browser can only subscribe with one. */
  async vapid() { if (this.board) return this.boardVapid ||= await this.env.STORE.get(this.env.STORE.idFromName('main')).vapid(); let v = this.meta('vapid'); if (!v) this.meta('vapid', v = await newVapid()); return v; }

  /** Merge changes in, bump the sequence, and wake other devices. */
  async apply(changes, { trusted, me } = {}) {
    const now = Date.now(); let seq = this.meta('seq') || 0, touched = false, retime = false, room = this.board ? 2000 - this.sql.exec('SELECT COUNT(*) n FROM items').one().n : Infinity; const rejected = [];
    this.ctx.storage.transactionSync(() => {
      for (let c of changes) {
        if (this.board && !trusted && !(c = cleanItem(c))) continue;
        if (me) { if (c.v.doneBy) c.v.doneBy = me; if (c.v.by) { if (this.get(c.id)?.item.v.by) { delete c.v.by; delete c.t.by; } else c.v.by = me; } } // signed in: no writing as someone else
        if (typeof c?.id !== 'string' || c.id.length > 120 || !c.v || !c.t) continue;
        for (const k in c.t) if (!(c.t[k] <= now)) c.t[k] = now; // no timestamps from the future
        if (Array.isArray(c.v.steps)) for (const s of c.v.steps) if (s?.u > now) s.u = now;
        const old = this.get(c.id), m = merge(old?.item, c), data = JSON.stringify(m);
        if (old && data === old.data) continue;
        if (data.length > 2e5 || (!old && room-- <= 0)) { rejected.push(c.id); continue; }
        this.sql.exec('INSERT INTO items(id,data,seq) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, seq=excluded.seq', c.id, data, ++seq);
        touched = true;
        if (c.id === (this.board ? 'board' : 'settings')) retime = true;
        else this.time(c.id, m.v, old?.fired || 0, now);
      }
      if (touched) this.meta('seq', seq);
      if (retime) {
        for (const r of this.sql.exec("SELECT id,data,fired FROM items WHERE id NOT IN ('settings','board')").toArray()) this.time(r.id, JSON.parse(r.data).v, r.fired, now);
        this.planDigest(now);
      }
    });
    if (touched) { await this.arm(); for (const ws of this.ctx.getWebSockets()) try { ws.send(String(seq)); } catch {} }
    return rejected;
  }
  time(id, v, fired, now) { this.sql.exec('UPDATE items SET next=? WHERE id=?', nextAlert(v, this.settings(), fired, now), id); }
  planDigest(now) {
    const s = this.settings(); if (!s.digest) return this.meta('digestAt', 0);
    const d = wall(now, s.tz).date; let t = epochOf(d, s.digest, s.tz); if (t <= now) t = epochOf(addDays(d, 1), s.digest, s.tz);
    this.meta('digestAt', t);
  }
  async arm() {
    const a = this.sql.exec('SELECT MIN(next) n FROM items').one().n, d = this.meta('digestAt') || null;
    const q = this.sql.exec('SELECT MIN(at) n FROM outbox').one().n, t = Math.min(a ?? Infinity, d ?? Infinity, q ?? Infinity);
    if (t < Infinity) await this.ctx.storage.setAlarm(Math.max(t, Date.now() + 50)); else await this.ctx.storage.deleteAlarm();
  }
  async alarm() {
    const now = Date.now(), s = this.settings(), n = this.board ? undefined : digest(this.live(), s, now)?.n || 0;
    if (this.board && !this.meta('gen')) return;
    const out = { push: ({ to, ...p }) => this.queue({ ...p, n }, to) }; // saved at once, so a crash can't lose a reminder
    for (const r of this.sql.exec('SELECT * FROM items WHERE next<=? ORDER BY next', now + 500).toArray()) {
      const { v } = JSON.parse(r.data), step = nextStep(v), planned = (v.slots || []).find(x => Math.abs(epochOf(x.d, x.s, s.tz) - now) < 9e4), chase = v.who && v.chase && !(v.due && v.time);
      this.sql.exec('UPDATE items SET fired=?, next=? WHERE id=?', now + 500, alertTimes(v, s).find(t => t > now + 500) ?? null, r.id);
      if (this.board) { if (v.to) out.push({ to: v.to, id: r.id, url: '/board?b=' + this.board, title: v.title, body: `${v.rem && v.due ? `${dueText(v, now, s.tz)}. ` : ''}From ${this.get('board')?.item.v.name}` }); continue; }
      out.push({ id: r.id, title: chase && !planned ? `Nudge ${v.who}` : v.title, body: planned ? `Planned for now, ${planned.m} min${step ? `. Start with: ${step}` : ''}` : chase ? v.title : [v.rem && v.due && v.time ? dueText(v, now, s.tz) : '', step ? `Start with: ${step}` : v.notes?.slice(0, 120)].filter(Boolean).join('. ') });
    }
    const at = this.meta('digestAt');
    if (this.board && at && at <= now + 500) { for (const d of boardDigests(this.live(), s.tz, now)) out.push({ ...d, id: 'digest-' + this.board, url: '/board?b=' + this.board, title: `${this.get('board')?.item.v.name}: ${d.title}` }); this.planDigest(now + 1000); }
    else if (at && at <= now + 500) {
      const d = digest(this.live(), s, now), ev = (await this.calendar({ from: wall(now, s.tz).date, days: 1, fresh: true })).events.filter(e => !e.day && e.end > now);
      if (d || ev.length) out.push({ id: '', title: [d?.title, ev.length && `${ev.length} event${ev.length > 1 ? 's' : ''}`].filter(Boolean).join(', '), body: [d?.body, ev.length && `First up: ${wall(ev[0].start, s.tz).time} ${ev[0].title}`].filter(Boolean).join('\n') });
      this.planDigest(now + 1000); }
    await this.deliver();
    await this.arm();
  }
  /** Who gets a message: every device, or on a board only the person it's for. */
  listeners(to) { return this.sql.exec('SELECT * FROM subs').toArray().filter(r => !to || JSON.parse(r.data).who?.toLowerCase() === to.toLowerCase()); }
  queue(payload, to) { const now = Date.now(); for (const r of this.listeners(to)) this.sql.exec('INSERT INTO outbox(endpoint,payload,at,made) VALUES(?,?,?,?)', r.endpoint, JSON.stringify(payload), now, now); }
  async send(endpoint, payload) {
    const sub = this.sql.exec('SELECT data FROM subs WHERE endpoint=?', endpoint).toArray()[0]; if (!sub) return { code: 410 };
    let r; try { r = await send(JSON.parse(sub.data), payload, await this.vapid(), this.meta('origin') || 'https://example.com'); } catch (e) { console.error('push', e.message); r = { code: 0 }; }
    if (r.code === 404 || r.code === 410) { // expired: remember it, so the device knows to sign up afresh
      this.sql.exec('DELETE FROM subs WHERE endpoint=?', endpoint); this.sql.exec('INSERT OR REPLACE INTO gone VALUES(?,?)', endpoint, Date.now());
      this.sql.exec('DELETE FROM gone WHERE endpoint NOT IN (SELECT endpoint FROM gone ORDER BY at DESC LIMIT 200)');
    }
    return r;
  }
  /** Send what's waiting. Devices go side by side, so one that hangs can't hold up the others. Failures are kept and retried for an hour. */
  async deliver() {
    const by = {}; for (const r of this.sql.exec('SELECT * FROM outbox WHERE at<=? ORDER BY n', Date.now() + 500).toArray()) (by[r.endpoint] ||= []).push(r);
    await Promise.all(Object.entries(by).map(async ([endpoint, rows]) => {
      for (const r of rows) {
        const p = JSON.parse(r.payload), drop = () => this.sql.exec('DELETE FROM outbox WHERE n=?', r.n);
        if (r.tries) { const v = p.id && this.get(p.id)?.item.v; if (v && (v.done || v.del)) { drop(); continue; } } // finished while we were retrying
        const { code, wait } = await this.send(endpoint, p);
        if (code === 404 || code === 410) { this.sql.exec('DELETE FROM outbox WHERE endpoint=?', endpoint); return; }
        if (code && code < 500 && code !== 429 && code !== 408) { drop(); continue; }
        const now = Date.now(), next = now + Math.max([30, 60, 120, 300][r.tries] || 600, Math.min(wait || 0, 900)) * 1000;
        if (next - r.made > 36e5) drop(); else this.sql.exec('UPDATE outbox SET tries=tries+1, at=? WHERE n=?', next, r.n);
        this.sql.exec('UPDATE outbox SET at=? WHERE endpoint=? AND at<?', next, endpoint, next); return; // the rest would fail the same way
      }
    }));
  }

  async fetch(req) {
    const url = new URL(req.url), origin = url.origin, board = req.headers.get('X-Tack-Board'), owner = !!req.headers.get('X-Tack-Owner'); let p = url.pathname, me = null;
    if (board) {
      if (!this.board || +req.headers.get('X-Tack-Gen') !== this.meta('gen')) return json({ error: 'This link was turned off', code: 'off' }, 403);
      if (!owner && this.signin()) {
        const w = req.headers.get('X-Tack-Who'); if (!w) return json({ error: 'Sign in with Google to open this board', code: 'signin' }, 401);
        me = this.person(JSON.parse(decodeURIComponent(w))); if (me.out) return json({ error: 'You were removed from this board', code: 'removed' }, 403);
      }
      p = '/api/' + p.split('/').slice(4).join('/');
      if (!['/api/ws', '/api/sync', '/api/push/key', '/api/push/sub', '/api/push/unsub'].includes(p)) return json({ error: 'Not found' }, 404);
    }
    if (p === '/api/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected a websocket' }, 426);
      const [client, server] = Object.values(new WebSocketPair()); this.ctx.acceptWebSocket(server, board && !owner ? [me ? 'p:' + me.sub : 'guest'] : []);
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'tack' } });
    }
    if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
    const b = await req.json().catch(() => ({}));

    if (p === '/api/claim') { // trade a one-time code for the sync key
      const c = this.meta('pair');
      if (!c || c.exp < Date.now() || c.tries >= 6) return json({ error: 'That code has expired. Make a new one.' }, 403);
      if (!same(String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), c.code)) { this.meta('pair', { ...c, tries: c.tries + 1 }); return json({ error: "That code doesn't match." }, 403); }
      this.meta('pair', null); return json({ key: this.env.SYNC_KEY });
    }
    if (this.meta('origin') !== origin) this.meta('origin', origin);

    if (p === '/api/calendar') return isDate(b.from) ? json(await this.calendar({ from: b.from, fresh: !!b.fresh })) : json({ error: 'Bad date' }, 400);
    if (p === '/api/google/disconnect') { const g = this.meta('gcal'); if (g) { await revoke(this.env, g.refresh); this.meta('gcal', null); this.gkey = null; this.gday = {}; } return json({ ok: true }); }
    if (p === '/api/job') { // one computer at a time works on an AI request
      const now = Date.now(), jobs = Object.fromEntries(Object.entries(this.meta('jobs') || {}).filter(([, j]) => j.until > now)), k = String(b.job).slice(0, 200), held = jobs[k];
      if (held && held.by !== b.by) return json({ mine: false, wait: held.until - now });
      jobs[k] = { by: String(b.by).slice(0, 60), until: now + 18e4 }; this.meta('jobs', jobs); return json({ mine: true });
    }
    if (p === '/api/pair') {
      const abc = 'ABCDEFGHJKMNPQRSTVWXYZ23456789', code = [...crypto.getRandomValues(new Uint8Array(8))].map(x => abc[x % abc.length]).join('');
      this.meta('pair', { code, exp: Date.now() + 6e5, tries: 0 }); return json({ code });
    }
    if (p === '/api/sync') {
      const rejected = Array.isArray(b.changes) && b.changes.length ? await this.apply(b.changes.slice(0, 500), { me: me?.name }) : [];
      if (owner && typeof b.me === 'string' && b.me && this.meta('ownerName') !== b.me) this.meta('ownerName', b.me.slice(0, 40));
      const rows = this.sql.exec('SELECT data,seq FROM items WHERE seq>? ORDER BY seq LIMIT 500', +b.since || 0).toArray();
      return json({ epoch: this.meta('epoch'), now: Date.now(), seq: rows.at(-1)?.seq ?? (+b.since || 0), more: rows.length === 500, rejected, ...(me ? { me: me.name } : {}), ...(board && this.signin() ? { people: [this.meta('ownerName'), ...this.people().filter(p => !p.out).map(p => p.name)].filter(Boolean) } : {}), items: rows.map(r => JSON.parse(r.data)) });
    }
    if (p === '/api/add') { // for Siri / Shortcuts
      const text = String(b.text || '').trim().slice(0, 1000); if (!text) return json({ error: 'No text' }, 400);
      const s = this.settings(), now = Date.now(), v = { ...parse(text, now, s.tz), created: now };
      if (s.autoPlan && !v.rep && v.title.split(/\s+/).length > 3) v.wPlan = now;
      await this.apply([{ id: crypto.randomUUID(), v, t: Object.fromEntries(Object.keys(v).map(k => [k, now])) }]);
      return json({ ok: true, said: `Added ${v.title}` + (v.due ? `, ${v.due}${v.time ? ' at ' + v.time : ''}` : '') });
    }
    if (p === '/api/push/key') return json({ key: (await this.vapid()).pub });
    if (p === '/api/push/sub') {
      // board links are handed around, so only real push services are allowed there
      const host = (() => { try { return new URL(b.endpoint).hostname; } catch { return ''; } })(), known = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(.+\.)?push\.apple\.com|(.+\.)?notify\.windows\.com)$/.test(host);
      const ok = (/^https:/.test(b.endpoint || '') && (!board || known)) || (this.env.TEST && b.endpoint);
      if (this.sql.exec('SELECT 1 FROM gone WHERE endpoint=?', String(b.endpoint)).toArray()[0]) return json({ error: 'This subscription has expired', code: 'gone' }, 410);
      if (board && this.sql.exec('SELECT COUNT(*) n FROM subs').one().n >= 100) return json({ error: 'Too many devices' }, 429);
      if (!ok || !b.keys?.p256dh || !b.keys?.auth) return json({ error: 'Bad subscription' }, 400);
      this.sql.exec('INSERT OR REPLACE INTO subs VALUES(?,?)', b.endpoint, JSON.stringify({ endpoint: b.endpoint, keys: b.keys, ...(board ? { who: me ? me.name : String(b.who || '').slice(0, 40), ...(me ? { sub: me.sub } : {}), ...(owner ? { owner: 1 } : {}) } : {}) })); return json({ ok: true });
    }
    if (p === '/api/push/unsub') { this.sql.exec('DELETE FROM subs WHERE endpoint=?', String(b.endpoint)); return json({ ok: true }); }
    if (p === '/api/push/test') return json({ codes: await Promise.all(this.listeners().map(async r => (await this.send(r.endpoint, { id: '', title: 'Reminders work', body: 'This is how Tack will reach you.' })).code)) });
    return json({ error: 'Not found' }, 404);
  }
  webSocketMessage() {}
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {} }
}
