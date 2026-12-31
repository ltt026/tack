// Local-first store: everything lives in IndexedDB, syncs when it can.
import { merge, DEFAULTS } from './core.js';
export const items = new Map(), dirty = new Set();
export const state = { key: '', status: 'offline', pendingAuth: false };
const subs = new Set(); let queued = false;
export const onChange = f => (subs.add(f), () => subs.delete(f));
export const emit = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; subs.forEach(f => f()); }); };
export const local = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('tack.' + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('tack.' + k, JSON.stringify(v)); } catch {} } };

let db, cursor = 0, epoch = '', skew = 0, ws, busy = false, again = false, timer, backoff = 1000;
const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = (mode, ...s) => db.transaction(s, mode);

export async function open() {
  const r = indexedDB.open('tack', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
  db = await wait(r);
  const t = tx('readonly', 'items', 'meta');
  const [all, c, e, k] = await Promise.all([wait(t.objectStore('items').getAll()), ...['cursor', 'epoch', 'key'].map(x => wait(t.objectStore('meta').get(x)))]);
  for (const x of all) { items.set(x.id, x.item); if (x.dirty) dirty.add(x.id); }
  cursor = c || 0; epoch = e || ''; state.key = k || '';
  navigator.storage?.persist?.();
}
const setMeta = (k, v) => tx('readwrite', 'meta').objectStore('meta').put(v, k);
function save(ids) {
  // merge with what's on disk so two open windows can't overwrite each other
  const s = tx('readwrite', 'items').objectStore('items');
  for (const id of ids) { const g = s.get(id); g.onsuccess = () => s.put({ id, item: g.result ? merge(g.result.item, items.get(id)) : items.get(id), dirty: dirty.has(id) }); }
}
export const uid = () => crypto.randomUUID();
export const settings = () => ({ ...DEFAULTS, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...items.get('settings')?.v });

/** Change some fields of a record (creates it if new). */
export function put(id, fields) {
  const now = Date.now() + skew, old = items.get(id), t = {};
  for (const k in fields) t[k] = Math.max(now, (old?.t[k] || 0) + 1);
  items.set(id, merge(old, { id, v: fields, t })); dirty.add(id); save([id]); emit(); soon();
}
export const soon = (ms = 250) => { clearTimeout(timer); timer = setTimeout(sync, ms); };

export const api = (path, body) => fetch('/api/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + state.key }, body: JSON.stringify(body || {}) });
const setStatus = s => { if (state.status !== s) { state.status = s; emit(); } };

export async function sync() {
  if (!state.key || !db) return;
  if (busy) { again = true; return; }
  busy = true;
  try {
    for (let more = true; more;) {
      const batch = [...dirty].slice(0, 200), sent = batch.map(id => items.get(id)), before = sent.map(x => JSON.stringify(x.t));
      const r = await api('sync', { since: cursor, changes: sent });
      if (r.status === 401) { state.pendingAuth = true; setStatus('unlinked'); return; }
      if (!r.ok) throw new Error(r.status);
      const d = await r.json(); skew = d.now - Date.now();
      if (epoch && epoch !== d.epoch) { cursor = 0; epoch = d.epoch; for (const id of items.keys()) dirty.add(id); setMeta('epoch', epoch); continue; } // server was reset: send everything again
      if (epoch !== d.epoch) setMeta('epoch', epoch = d.epoch);
      const touched = new Set(batch);
      batch.forEach((id, i) => { if (JSON.stringify(items.get(id).t) === before[i]) dirty.delete(id); });
      for (const it of d.items) { items.set(it.id, merge(items.get(it.id), it)); touched.add(it.id); }
      if (touched.size) save(touched);
      if (d.seq !== cursor) setMeta('cursor', cursor = d.seq);
      more = d.more || dirty.size > 0;
      if (d.items.length) emit();
    }
    state.pendingAuth = false; setStatus('synced'); listen();
  } catch { setStatus('offline'); clearTimeout(timer); timer = setTimeout(sync, 15000); }
  finally { busy = false; if (again) { again = false; soon(50); } }
}
function listen() {
  if (ws && ws.readyState < 2) return;
  ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/api/ws', ['tack', state.key]);
  const me = ws; let beat, alive = true;
  ws.onopen = () => { backoff = 1000; beat = setInterval(() => { if (!alive) return me.close(); alive = false; try { me.send('ping'); } catch {} }, 30000); };
  ws.onmessage = e => { alive = true; if (+e.data > cursor) soon(30); };
  ws.onclose = () => { clearInterval(beat); if (document.visibilityState === 'visible') setTimeout(sync, backoff); backoff = Math.min(backoff * 2, 60000); };
}
export async function link(key) {
  state.key = key; const r = await api('sync', { since: 0 }).catch(() => null);
  if (!r?.ok) { state.key = ''; return false; }
  await wait(setMeta('key', key)); await sync(); return true;
}
addEventListener('online', () => soon(0)); addEventListener('focus', () => soon(0));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon(0); });
