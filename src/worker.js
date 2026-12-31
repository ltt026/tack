import { DurableObject } from 'cloudflare:workers';
import { merge, nextAlert, alertTimes, digest, wall, epochOf, addDays, parse, nextStep, DEFAULTS } from '../public/core.js';
import { newVapid, send } from './push.js';
import { cleanItem, boardDigests } from './board.js';

const json = (o, status = 200) => Response.json(o, { status, headers: { 'Cache-Control': 'no-store' } });
const same = (a, b) => { const e = new TextEncoder(), x = e.encode(a), y = e.encode(b); return x.length === y.length && crypto.subtle.timingSafeEqual(x, y); };

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
/** A board link is board.version.signature, so a made-up link is refused before any storage is touched. */
async function boardToken(env, id, gen) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SYNC_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${id}.${gen}.${hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`board:${id}:${gen}`))).slice(0, 40)}`;
}
const store = (env, name) => env.STORE.get(env.STORE.idFromName(name));
const pass = (req, board, gen) => { const r = new Request(req); r.headers.delete('X-Tack-Board'); r.headers.delete('X-Tack-Gen'); if (board) { r.headers.set('X-Tack-Board', board); r.headers.set('X-Tack-Gen', gen); } return r; };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (!env.SYNC_KEY) return json({ error: 'SYNC_KEY is not set. Run setup.sh.' }, 503);
    if (+(req.headers.get('Content-Length') || 0) > 2e6) return json({ error: 'Too large' }, 413);
    const key = req.headers.get('Authorization')?.replace(/^Bearer /, '') || req.headers.get('Sec-WebSocket-Protocol')?.split(',')[1]?.trim() || '';

    const b = /^\/api\/b\/([a-f0-9]{20})\//.exec(url.pathname);
    if (b) {
      const gen = key.split('.')[1] || '';
      if (!/^\d{1,6}$/.test(gen) || !same(key, await boardToken(env, b[1], gen))) return json({ error: 'Not a valid board link' }, 401);
      return store(env, 'board:' + b[1]).fetch(pass(req, b[1], gen));
    }
    if (url.pathname !== '/api/claim' && !same(key, env.SYNC_KEY)) return json({ error: 'Not linked' }, 401);
    if (url.pathname === '/api/boards' && req.method === 'POST') { // only the owner's own devices get here
      const q = await req.json().catch(() => ({}));
      if (q.do === 'new') {
        const id = hex(crypto.getRandomValues(new Uint8Array(10)));
        await store(env, 'board:' + id).startBoard(id, String(q.name || 'Board').trim().slice(0, 80) || 'Board', q.tz);
        return json({ id, token: await boardToken(env, id, 1) });
      }
      if (!/^[a-f0-9]{20}$/.test(q.id || '')) return json({ error: 'Unknown board' }, 404);
      if (q.do === 'relink') { const gen = await store(env, 'board:' + q.id).relink(); return gen ? json({ token: await boardToken(env, q.id, gen) }) : json({ error: 'Unknown board' }, 404); }
      if (q.do === 'delete') { await store(env, 'board:' + q.id).endBoard(); return json({ ok: true }); }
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
  async startBoard(id, name, tz) {
    if (this.meta('board')) return;
    this.meta('board', this.board = id); this.meta('gen', 1);
    const v = { name, tz: tz || 'UTC' }, t = Date.now(); await this.apply([{ id: 'board', v, t: { name: t, tz: t } }]);
  }
  hangUp() { for (const ws of this.ctx.getWebSockets()) try { ws.close(4001, 'link changed'); } catch {} }
  relink() { const g = this.meta('gen'); if (!g) return 0; this.meta('gen', g + 1); this.sql.exec('DELETE FROM subs'); this.hangUp(); return g + 1; }
  async endBoard() {
    if (!this.meta('board')) return;
    this.sql.exec('DELETE FROM items'); this.sql.exec('DELETE FROM subs'); this.meta('gen', 0); this.meta('digestAt', 0); this.hangUp(); await this.ctx.storage.deleteAlarm();
  }

  /** One key for the whole server, because a browser can only subscribe with one. */
  async vapid() { if (this.board) return this.boardVapid ||= await this.env.STORE.get(this.env.STORE.idFromName('main')).vapid(); let v = this.meta('vapid'); if (!v) this.meta('vapid', v = await newVapid()); return v; }

  /** Merge changes in, bump the sequence, and wake other devices. */
  async apply(changes) {
    const now = Date.now(); let seq = this.meta('seq') || 0, touched = false, retime = false, room = this.board ? 2000 - this.sql.exec('SELECT COUNT(*) n FROM items').one().n : Infinity; const rejected = [];
    this.ctx.storage.transactionSync(() => {
      for (let c of changes) {
        if (this.board && !(c = cleanItem(c))) continue;
        if (typeof c?.id !== 'string' || c.id.length > 120 || !c.v || !c.t) continue;
        for (const k in c.t) if (!(c.t[k] <= now)) c.t[k] = now; // no timestamps from the future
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
    const t = Math.min(a ?? Infinity, d ?? Infinity);
    if (t < Infinity) await this.ctx.storage.setAlarm(Math.max(t, Date.now() + 50)); else await this.ctx.storage.deleteAlarm();
  }
  async alarm() {
    const now = Date.now(), s = this.settings(), out = [];
    if (this.board && !this.meta('gen')) return;
    for (const r of this.sql.exec('SELECT * FROM items WHERE next<=? ORDER BY next', now + 500).toArray()) {
      const { v } = JSON.parse(r.data), step = nextStep(v), chase = v.who && v.chase && !(v.due && v.time);
      this.sql.exec('UPDATE items SET fired=?, next=? WHERE id=?', now + 500, alertTimes(v, s).find(t => t > now + 500) ?? null, r.id);
      if (this.board) { if (v.to) out.push({ to: v.to, id: r.id, url: '/board?b=' + this.board, title: v.title, body: `${v.rem ? `Due ${v.time}. ` : ''}From ${this.get('board')?.item.v.name}` }); continue; }
      out.push({ id: r.id, title: chase ? `Nudge ${v.who}` : v.title, body: chase ? v.title : [v.rem ? `Due ${v.time}` : '', step ? `Start with: ${step}` : v.notes?.slice(0, 120)].filter(Boolean).join('. ') });
    }
    const at = this.meta('digestAt');
    if (this.board && at && at <= now + 500) { for (const d of boardDigests(this.live(), s.tz, now)) out.push({ ...d, id: 'digest-' + this.board, url: '/board?b=' + this.board, title: `${this.get('board')?.item.v.name}: ${d.title}` }); this.planDigest(now + 1000); }
    else if (at && at <= now + 500) { const d = digest(this.live(), s, now); if (d) out.push({ id: '', title: d.title, body: d.body }); this.planDigest(now + 1000); }
    const n = this.board ? undefined : (digest(this.live(), s, now)?.n) || 0;
    for (const { to, ...p } of out) await this.push({ ...p, n }, to);
    await this.arm();
  }
  async push(payload, to) {
    const vapid = await this.vapid(), contact = this.meta('origin') || 'https://example.com';
    return Promise.all(this.sql.exec('SELECT * FROM subs').toArray().filter(r => !to || JSON.parse(r.data).who?.toLowerCase() === to.toLowerCase()).map(async r => {
      for (let i = 0; i < 2; i++) {
        let code = 0; try { code = await send(JSON.parse(r.data), payload, vapid, contact); } catch (e) { console.error('push', e.message); }
        if (code === 404 || code === 410) { this.sql.exec('DELETE FROM subs WHERE endpoint=?', r.endpoint); return code; }
        if (code && code < 500) return code;
        await new Promise(f => setTimeout(f, 1500));
      }
      return 0;
    }));
  }

  async fetch(req) {
    const url = new URL(req.url), origin = url.origin, board = req.headers.get('X-Tack-Board'); let p = url.pathname;
    if (board) {
      if (!this.board || +req.headers.get('X-Tack-Gen') !== this.meta('gen')) return json({ error: 'This link was turned off' }, 403);
      p = '/api/' + p.split('/').slice(4).join('/');
      if (!['/api/ws', '/api/sync', '/api/push/key', '/api/push/sub', '/api/push/unsub'].includes(p)) return json({ error: 'Not found' }, 404);
    }
    if (p === '/api/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected a websocket' }, 426);
      const [client, server] = Object.values(new WebSocketPair()); this.ctx.acceptWebSocket(server);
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

    if (p === '/api/pair') {
      const abc = 'ABCDEFGHJKMNPQRSTVWXYZ23456789', code = [...crypto.getRandomValues(new Uint8Array(8))].map(x => abc[x % abc.length]).join('');
      this.meta('pair', { code, exp: Date.now() + 6e5, tries: 0 }); return json({ code });
    }
    if (p === '/api/sync') {
      const rejected = Array.isArray(b.changes) && b.changes.length ? await this.apply(b.changes.slice(0, 500)) : [];
      const rows = this.sql.exec('SELECT data,seq FROM items WHERE seq>? ORDER BY seq LIMIT 500', +b.since || 0).toArray();
      return json({ epoch: this.meta('epoch'), now: Date.now(), seq: rows.at(-1)?.seq ?? (+b.since || 0), more: rows.length === 500, rejected, items: rows.map(r => JSON.parse(r.data)) });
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
      if (board && this.sql.exec('SELECT COUNT(*) n FROM subs').one().n >= 100) return json({ error: 'Too many devices' }, 429);
      if (!ok || !b.keys?.p256dh || !b.keys?.auth) return json({ error: 'Bad subscription' }, 400);
      this.sql.exec('INSERT OR REPLACE INTO subs VALUES(?,?)', b.endpoint, JSON.stringify({ endpoint: b.endpoint, keys: b.keys, ...(board ? { who: String(b.who || '').slice(0, 40) } : {}) })); return json({ ok: true });
    }
    if (p === '/api/push/unsub') { this.sql.exec('DELETE FROM subs WHERE endpoint=?', String(b.endpoint)); return json({ ok: true }); }
    if (p === '/api/push/test') return json({ codes: await this.push({ id: '', title: 'Reminders work', body: 'This is how Tack will reach you.' }) });
    return json({ error: 'Not found' }, 404);
  }
  webSocketMessage() {}
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {} }
}
