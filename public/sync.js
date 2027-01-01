// Sync engine: everything lives in IndexedDB and syncs when it can.
// The private list is one store; every shared board is another, with its own key.
import { merge, stampSteps } from './core.js';
const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const size = new TextEncoder(), MAX_ITEM = 2e5, MAX_BATCH = 1.5e6;

export const home = globalThis.TACK?.server || location.origin; // the Mac app keeps its own files and talks to your server

export function createStore(name, base) {
  const items = new Map(), dirty = new Set(), tooBig = new Map(), state = { key: '', status: 'offline', pendingAuth: false, why: '', me: '', people: [], hello: null };
  const subs = new Set(); let queued = false, db, cursor = 0, epoch = '', skew = 0, ws, busy = false, again = false, timer, backoff = 1000, closed = false;
  const onChange = f => (subs.add(f), () => subs.delete(f));
  const emit = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; subs.forEach(f => f()); }); };
  const setStatus = s => { if (state.status !== s) { state.status = s; emit(); } };

  // ---- storage: browsers can close the database at any time, so writes wait here until they're safely stored ----
  const todo = { ids: new Set(), exact: new Set(), meta: new Map() }; let loaded = false, fixing;
  const setMeta = (k, v) => persist([], { [k]: v });
  async function connect() {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    const d = await wait(r); d.onclose = () => { if (db === d) db = null; }; d.onversionchange = () => d.close(); return db = d;
  }
  /** Store these records and settings together. exact: replace what's stored instead of merging with it. */
  function persist(ids, meta = {}, exact = []) {
    for (const id of ids) todo.ids.add(id); for (const id of exact) { todo.ids.add(id); todo.exact.add(id); } for (const k in meta) todo.meta.set(k, meta[k]);
    return write();
  }
  function write() {
    if (!todo.ids.size && !todo.meta.size) return Promise.resolve(true);
    const ids = [...todo.ids], exact = new Set(todo.exact), meta = [...todo.meta];
    return new Promise(ok => {
      const failed = () => { for (const id of ids) todo.ids.add(id); for (const id of exact) todo.exact.add(id); for (const [k, v] of meta) if (!todo.meta.has(k)) todo.meta.set(k, v); repair(); ok(false); };
      try {
        const t = db.transaction(['items', 'meta'], 'readwrite'), s = t.objectStore('items'), m = t.objectStore('meta');
        todo.ids.clear(); todo.exact.clear(); todo.meta.clear();
        t.oncomplete = () => { if (state.unsaved) { state.unsaved = false; emit(); } ok(true); }; t.onabort = failed;
        // merge with what's on disk so two open windows can't overwrite each other
        for (const id of ids) { const g = s.get(id); g.onsuccess = () => s.put({ id, item: g.result && !exact.has(id) ? merge(g.result.item, items.get(id)) : items.get(id), dirty: dirty.has(id) }); }
        for (const [k, v] of meta) m.put(v, k);
      } catch { failed(); }
    });
  }
  function repair() { // reopen and try again, and say so if that keeps failing
    if (fixing || closed) return; let tries = 0;
    const go = async () => { try { db = null; await connect(); fixing = null; write(); } catch { if (++tries === 2) { state.unsaved = true; emit(); } fixing = setTimeout(go, Math.min(500 * 2 ** tries, 30000)); } };
    fixing = setTimeout(go, 50);
  }
  async function open() {
    try {
      await connect(); const t = db.transaction(['items', 'meta'], 'readonly');
      const [all, c, e, k] = await Promise.all([wait(t.objectStore('items').getAll()), ...['cursor', 'epoch', 'key'].map(x => wait(t.objectStore('meta').get(x)))]);
      for (const x of all) { items.set(x.id, merge(x.item, items.get(x.id) || { v: {}, t: {} })); if (x.dirty) dirty.add(x.id); }
      cursor = c || 0; epoch = e || ''; state.key ||= k || '';
    } catch { db = null; state.unsaved = true; } // no storage here: carry on in memory, and the page says so
    loaded = true; emit();
  }
  /** Change some fields of a record (creates it if new). */
  function put(id, fields) {
    const now = Date.now() + skew, old = items.get(id), t = {};
    for (const k in fields) t[k] = Math.max(now, (old?.t[k] || 0) + 1);
    if (fields.steps) fields = { ...fields, steps: stampSteps(old?.v.steps, fields.steps, t.steps) };
    items.set(id, merge(old, { id, v: fields, t })); dirty.add(id); emit(); soon(); persist([id]);
  }
  const soon = (ms = 250) => { clearTimeout(timer); if (!closed) timer = setTimeout(sync, ms); };
  const api = (path, body) => fetch(base + path, { method: 'POST', headers: { Authorization: 'Bearer ' + state.key }, body: JSON.stringify(body || {}) });

  /** What to send next: skips tasks the server can't take, and stays under its size limit. */
  function nextBatch() {
    const out = []; let bytes = 0;
    for (const id of dirty) {
      const it = items.get(id), stamp = JSON.stringify(it.t); if (tooBig.get(id) === stamp) continue;
      const text = JSON.stringify(it); if (text.length > MAX_ITEM) { tooBig.set(id, stamp); emit(); continue; }
      bytes += size.encode(text).length; if (out.length && (bytes > MAX_BATCH || out.length >= 200)) break;
      out.push({ id, it, stamp });
    }
    return out;
  }
  async function sync() {
    if (!state.key || !loaded || closed) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      for (let more = true; more;) {
        const batch = nextBatch(), r = await api('sync', { since: cursor, changes: batch.map(b => b.it), ...state.hello?.() });
        if (r.status === 401 || r.status === 403) { state.why = (await r.json().catch(() => ({}))).code || 'off'; state.pendingAuth = true; state.status = 'unlinked'; emit(); return; }
        if (!r.ok) throw new Error(r.status);
        const d = await r.json(), refused = new Set(d.rejected); skew = d.now - Date.now(); if (d.me && d.me !== state.me) { state.me = d.me; emit(); } if (d.people) state.people = d.people;
        if (epoch && epoch !== d.epoch) { cursor = 0; epoch = d.epoch; for (const id of items.keys()) dirty.add(id); setMeta('epoch', epoch); continue; } // server was reset: send everything again
        epoch = d.epoch;
        const touched = new Set(batch.map(b => b.id)), reset = new Set();
        for (const { id, stamp } of batch) {
          if (refused.has(id)) { tooBig.set(id, stamp); emit(); continue; }
          if (tooBig.delete(id)) emit();
          if (JSON.stringify(items.get(id).t) === stamp) dirty.delete(id);
        }
        // A clock that runs fast stamps edits in the future, and nothing newer would ever win. Take the server's stamp instead.
        const sent = new Map(batch.map(b => [b.id, b.it.t]));
        for (const it of d.items) {
          const mine = items.get(it.id);
          if (mine) { const c = { id: it.id, v: { ...mine.v }, t: { ...mine.t } }; let hit = false; for (const k in it.t) if (mine.t[k] > d.now && (mine.t[k] === sent.get(it.id)?.[k] || !dirty.has(it.id))) { c.v[k] = it.v[k]; c.t[k] = it.t[k]; hit = true; } if (hit) { items.set(it.id, c); reset.add(it.id); } }
          items.set(it.id, merge(items.get(it.id), it)); touched.add(it.id);
        }
        cursor = d.seq; persist(touched, { cursor, epoch }, reset); // together, so the bookmark can't get ahead of the data
        more = d.more || [...dirty].some(id => tooBig.get(id) !== JSON.stringify(items.get(id).t));
        if (d.items.length) emit();
      }
      state.pendingAuth = false; setStatus('synced'); listen();
    } catch { setStatus('offline'); soon(15000); }
    finally { busy = false; if (again) { again = false; soon(50); } }
  }
  function listen() {
    if (closed || (ws && ws.readyState < 2)) return;
    const me = ws = new WebSocket(home.replace(/^http/, 'ws') + base + 'ws', ['tack', state.key]); let beat, alive = true;
    me.onopen = () => { backoff = 1000; beat = setInterval(() => { if (!alive) return me.close(); alive = false; try { me.send('ping'); } catch {} }, 30000); };
    me.onmessage = e => { alive = true; if (+e.data > cursor) soon(30); };
    me.onclose = () => { clearInterval(beat); if (!closed && document.visibilityState === 'visible') setTimeout(sync, backoff); backoff = Math.min(backoff * 2, 60000); };
  }
  function setKey(key) { if (key === state.key) return; state.key = key; state.pendingAuth = false; state.status = 'offline'; if (loaded) setMeta('key', key); ws?.close(); soon(0); }
  async function link(key) {
    state.key = key; const r = await api('sync', { since: 0 }).catch(() => null);
    if (!r?.ok) { state.key = ''; return false; }
    setMeta('key', key); await sync(); return true;
  }
  const wake = () => { if (document.visibilityState === 'visible') soon(0); };
  addEventListener('online', wake); addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
  function close() { closed = true; clearTimeout(timer); clearTimeout(fixing); ws?.close(); removeEventListener('online', wake); removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); }
  return { items, dirty, tooBig, state, onChange, emit, open, put, sync, soon, api, link, setKey, close };
}
