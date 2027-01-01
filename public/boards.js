// Boards inside the private app: keeps one small store per board, so tasks you took show up in Now.
import { items, put, settings, api, emit, onChange, uid, local } from './store.js';
import { createStore, home } from './sync.js';
import { steps } from './core.js';
import { signUp } from './parts.js';

const open = new Map(); // board id -> its store
const records = () => [...items.values()].filter(i => i.v.board && !i.v.del);
const isMine = v => v.to && settings().me && v.to.toLowerCase() === settings().me.toLowerCase();
const tasksOf = s => [...s.items.values()].filter(i => i.id !== 'board' && i.v.title && !i.v.del);
const nameOf = r => open.get(r.v.board)?.items.get('board')?.v.name || r.v.bname;

export const boards = () => records().map(r => { const s = open.get(r.v.board), l = s ? tasksOf(s).filter(i => !i.v.done) : []; return { id: r.v.board, name: nameOf(r), signin: !!s?.items.get('board')?.v.signin, off: s?.state.pendingAuth, open: l.length, mine: l.filter(i => isMine(i.v)).length }; }).sort((a, b) => a.name.localeCompare(b.name));
export const boardLink = id => `${home}/board#${(items.get('board:' + id)?.v.token || '').split('.').slice(0, 3).join('.')}`; // never the owner's part
/** Unfinished tasks on any board with your name on them. */
export const boardTasks = () => records().flatMap(r => { const s = open.get(r.v.board); return s ? tasksOf(s).filter(i => !i.v.done && isMine(i.v)).map(i => ({ id: r.v.board + '/' + i.id, key: i.id, v: i.v, b: { id: r.v.board, name: nameOf(r) } })) : []; });

export function finishBoardTask(it) { const s = open.get(it.b.id); s.put(it.key, { done: Date.now(), doneBy: settings().me }); return () => s.put(it.key, { done: 0 }); }
/** Move a private task onto a board. Returns undo. */
export function sendTo(id, taskId) {
  const s = open.get(id), v = items.get(taskId).v, key = uid(), o = { title: v.title.slice(0, 500), created: Date.now(), by: settings().me || '' };
  for (const k of ['due', 'time', 'pri', 'rem', 'links']) if (v[k]) o[k] = v[k];
  if (v.notes) o.notes = v.notes.slice(0, 20000); if (steps(v).length) o.steps = steps(v).map(({ id, t, d }) => ({ id, t, d }));
  s.put(key, o); put(taskId, { del: 1 });
  return () => { put(taskId, { del: 0 }); s.put(key, { del: 1 }); };
}
export async function newBoard(name, signin) {
  const r = await api('boards', { do: 'new', name, signin, tz: settings().tz }).catch(() => null); if (!r?.ok) return null;
  const { id, token } = await r.json(); put('board:' + id, { board: id, token, bname: name, created: Date.now() }); refresh(); return { id };
}
export const boardCall = async (id, what, more) => { const r = await api('boards', { do: what, id, ...more }).catch(() => null); return r?.ok ? r.json() : null; };
export async function boardAction(id, what) {
  const r = await boardCall(id, what); if (!r) return false;
  if (what === 'delete') put('board:' + id, { del: 1 }); else { put('board:' + id, { token: r.token }); const p = local.get('boardPush', {}); delete p[id]; local.set('boardPush', p); }
  refresh(); return true;
}
/** Get reminders on this device for board tasks with your name on them. Checks once per visit, and again after a new link. */
const checked = new Set();
export async function joinPush(force) {
  const me = settings().me; if (!local.get('push', 0) || !me || !('serviceWorker' in navigator)) return;
  for (const [id, s] of open) {
    const now = `${me}|${s.state.key.split('.')[1]}`, known = checked.has(id + now) && local.get('boardPush', {})[id] === now; if ((!force && known) || s.state.status !== 'synced') continue;
    checked.add(id + now); try { const r = await signUp(s.api, { who: me }); if (!r.problem) local.set('boardPush', { ...local.get('boardPush', {}), [id]: now }); } catch { checked.delete(id + now); }
  }
}
let joining; const asked = new Set();
function refresh() {
  const want = new Map(records().map(r => [r.v.board, r.v.token]));
  for (const [id, s] of open) if (!want.has(id)) { s.close(); open.delete(id); }
  for (const [id, token] of want) {
    let s = open.get(id);
    if (!s) { s = createStore('tack-b-' + id, `/api/b/${id}/`); open.set(id, s); s.state.key = token; s.state.hello = () => ({ me: settings().me || '' }); s.open().then(() => { s.setKey(token); s.sync(); }); s.onChange(() => { emit(); clearTimeout(joining); joining = setTimeout(joinPush, 1500); }); }
    else if (s.state.key !== token) s.setKey(token);
    if (token.split('.').length === 3 && !asked.has(id)) { asked.add(id); boardCall(id, 'token').then(r => { if (r) put('board:' + id, { token: r.token }); }); } // boards made before owner links
    const saved = local.get('boards', {}); if (saved[id] !== token) local.set('boards', { ...saved, [id]: token }); // so the board page opens from a notification
  }
  if (settings().me && local.get('me') !== settings().me) local.set('me', settings().me);
}
export function startBoards() { local.set('owner', 1); refresh(); onChange(refresh); }
