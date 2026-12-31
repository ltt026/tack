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
  const setMeta = (k, v) => db.transaction('meta', 'readwrite').objectStore('meta').put(v, k);

  async function open() {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    db = await wait(r);
    const t = db.transaction(['items', 'meta'], 'readonly');
    const [all, c, e, k] = await Promise.all([wait(t.objectStore('items').getAll()), ...['cursor', 'epoch', 'key'].map(x => wait(t.objectStore('meta').get(x)))]);
    for (const x of all) { items.set(x.id, merge(x.item, items.get(x.id) || { v: {}, t: {} })); if (x.dirty) dirty.add(x.id); }
    cursor = c || 0; epoch = e || ''; state.key ||= k || ''; emit();
  }
  function save(ids) {
    // merge with what's on disk so two open windows can't overwrite each other
    const s = db.transaction('items', 'readwrite').objectStore('items');
    for (const id of ids) { const g = s.get(id); g.onsuccess = () => s.put({ id, item: g.result ? merge(g.result.item, items.get(id)) : items.get(id), dirty: dirty.has(id) }); }
  }
  /** Change some fields of a record (creates it if new). */
  function put(id, fields) {
    const now = Date.now() + skew, old = items.get(id), t = {};
    for (const k in fields) t[k] = Math.max(now, (old?.t[k] || 0) + 1);
    if (fields.steps) fields = { ...fields, steps: stampSteps(old?.v.steps, fields.steps, t.steps) };
    items.set(id, merge(old, { id, v: fields, t })); dirty.add(id); save([id]); emit(); soon();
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
    if (!state.key || !db || closed) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      for (let more = true; more;) {
        const batch = nextBatch(), r = await api('sync', { since: cursor, changes: batch.map(b => b.it), ...state.hello?.() });
        if (r.status === 401 || r.status === 403) { state.why = (await r.json().catch(() => ({}))).code || 'off'; state.pendingAuth = true; state.status = 'unlinked'; emit(); return; }
        if (!r.ok) throw new Error(r.status);
        const d = await r.json(), refused = new Set(d.rejected); skew = d.now - Date.now(); if (d.me && d.me !== state.me) { state.me = d.me; emit(); } if (d.people) state.people = d.people;
        if (epoch && epoch !== d.epoch) { cursor = 0; epoch = d.epoch; for (const id of items.keys()) dirty.add(id); setMeta('epoch', epoch); continue; } // server was reset: send everything again
        if (epoch !== d.epoch) setMeta('epoch', epoch = d.epoch);
        const touched = new Set(batch.map(b => b.id));
        for (const { id, stamp } of batch) {
          if (refused.has(id)) { tooBig.set(id, stamp); emit(); continue; }
          if (tooBig.delete(id)) emit();
          if (JSON.stringify(items.get(id).t) === stamp) dirty.delete(id);
        }
        for (const it of d.items) { items.set(it.id, merge(items.get(it.id), it)); touched.add(it.id); }
        if (touched.size) save(touched);
        if (d.seq !== cursor) setMeta('cursor', cursor = d.seq);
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
  function setKey(key) { if (key === state.key) return; state.key = key; state.pendingAuth = false; if (db) setMeta('key', key); ws?.close(); soon(0); }
  async function link(key) {
    state.key = key; const r = await api('sync', { since: 0 }).catch(() => null);
    if (!r?.ok) { state.key = ''; return false; }
    await wait(setMeta('key', key)); await sync(); return true;
  }
  const wake = () => { if (document.visibilityState === 'visible') soon(0); };
  addEventListener('online', wake); addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
  function close() { closed = true; clearTimeout(timer); ws?.close(); removeEventListener('online', wake); removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); }
  return { items, dirty, tooBig, state, onChange, emit, open, put, sync, soon, api, link, setKey, close };
}
