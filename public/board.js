// The shared board page. Works for anyone with the link: no account, no access to the owner's list.
import { html, render, useState } from './vendor/ui.js';
import { parse, wall, byWhen, steps, epochOf } from './core.js';
import { createStore } from './sync.js';
import { I, P, Text, Check, dayLabel, copyText, isMobile, signUp } from './parts.js';

const ls = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('tack.' + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('tack.' + k, JSON.stringify(v)); } catch {} } };
const ui = { me: ls.get('me', ''), open: '', only: false, toast: null }; let store, id, toastT;
const link = t => t.split('.').slice(0, 3).join('.'); // the shareable part
const go = o => { Object.assign(ui, o); draw(); };
const toast = (msg, undo) => { clearTimeout(toastT); go({ toast: { msg, undo } }); toastT = setTimeout(() => go({ toast: null }), 6000); };
const tz = () => store.items.get('board')?.v.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
const today = () => wall(Date.now(), tz()).date, eq = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const tasks = () => [...store.items.values()].filter(i => i.id !== 'board' && i.v.title && !i.v.del);
const people = () => [...new Map([ui.me, ...store.state.people, ...tasks().flatMap(i => [i.v.to, i.v.by, i.v.doneBy])].filter(Boolean).map(n => [n.toLowerCase(), n])).values()].sort();

const finish = i => { const v = i.v; store.put(i.id, v.done ? { done: 0 } : { done: Date.now(), doneBy: ui.me, ...(v.to ? {} : { to: ui.me }) }); if (!v.done) toast('Done', () => store.put(i.id, { done: 0, to: v.to || '' })); };
const claim = i => { const was = i.v.to || ''; store.put(i.id, { to: eq(was, ui.me) ? '' : ui.me }); };

function Card({ i }) {
  const { v } = i, set = o => store.put(i.id, o), open = ui.open === i.id, t = today(), st = steps(v), mine = eq(v.to, ui.me);
  const late = !v.done && v.due && (v.due < t || (v.due === t && v.time && v.time < wall(Date.now(), tz()).time));
  const who = v.done ? `${v.doneBy || 'Someone'}, ${dayLabel(wall(v.done, tz()).date, t).toLowerCase()}` : v.to ? (mine ? 'You' : v.to) : '';
  return html`<li class=${`card p${v.pri || 0} ${v.done ? 'done' : ''} ${open ? 'open' : ''}`}>
    <${Check} v=${v} onClick=${() => finish(i)} />
    <button class="body" aria-expanded=${open} onClick=${() => go({ open: open ? '' : i.id })}><span class="ti">${v.title}</span>
      ${(who || v.due || st.length > 0) && html`<span class="sub">${who && html`<span class=${mine && !v.done ? 'you' : ''}>${who}</span>`}${!v.done && v.due && html`<span class=${late ? 'late' : ''}>${dayLabel(v.due, t)} ${v.time || ''}</span>`}${st.length > 0 && html`<span>${st.filter(s => s.d).length}/${st.length}</span>`}</span>`}</button>
    ${!v.done && !v.to && html`<button class="lnk take" onClick=${() => claim(i)}>Take it</button>`}
    ${open && html`<div class="edit">
      <${Text} multi aria-label="Title" class="etitle" maxlength="500" value=${v.title} save=${x => x.trim() && set({ title: x.replace(/\n/g, ' ').trim() })} />
      <div class="grid"><label>Assigned to<${Text} list="people" value=${v.to} placeholder="Nobody" maxlength="40" save=${x => set({ to: x.trim() })} /></label>
        <label>Priority<select value=${String(v.pri || 0)} onChange=${e => set({ pri: +e.target.value })}><option value="0">None</option><option value="1">Low</option><option value="2">Medium</option><option value="3">High</option></select></label>
        <label>Date<input type="date" value=${v.due || ''} onChange=${e => set({ due: e.target.value })} /></label>
        <label>Time<input type="time" value=${v.time || ''} onChange=${e => set({ time: e.target.value, ...(e.target.value && !v.due ? { due: today() } : {}) })} /></label></div>
      ${st.length > 0 && html`<ul class="steps">${st.map(s => html`<li key=${s.id} class=${s.d ? 'd' : ''}><label class="chkl"><input type="checkbox" checked=${!!s.d} onChange=${() => set({ steps: st.map(x => x.id === s.id ? { ...x, d: x.d ? 0 : 1 } : x) })} />${s.t}</label></li>`)}</ul>`}
      ${(v.links || []).length > 0 && html`<ul class="links">${v.links.map(l => html`<li><a target="_blank" rel="noreferrer" href=${/^https?:/i.test(l.u) ? l.u : '#'}>${l.u.replace(/^https?:\/\/(www\.)?/, '')}</a></li>`)}</ul>`}
      <${Text} multi aria-label="Notes" placeholder="Notes" maxlength="20000" value=${v.notes} save=${x => set({ notes: x })} />
      <p class="acts">${v.to && !v.done && html`<button class="lnk" onClick=${() => claim(i)}>${mine ? 'Give it back' : 'Take it instead'}</button>`}<button class="lnk bad" onClick=${() => { set({ del: 1 }); toast('Deleted', () => set({ del: 0 })); }}>Delete</button>${v.by && html`<span class="hint">Added by ${eq(v.by, ui.me) ? 'you' : v.by}</span>`}</p>
    </div>`}
  </li>`;
}
const Column = ({ name, list, empty, total }) => html`<section class="col"><h2>${name}<span>${total ?? list.length}</span></h2>${list.length ? html`<ul>${list.map(i => html`<${Card} key=${i.id} i=${i} />`)}</ul>` : html`<p class="hint">${empty}</p>`}</section>`;

function Add() {
  const [s, setS] = useState(''), read = () => parse(s, Date.now(), tz(), ['list', 'rep', 'nag'], true), v = s.trim() ? read() : null;
  const chips = v ? [v.to && `for ${v.to}`, v.due && dayLabel(v.due, today()), v.time, v.pri && '!'.repeat(v.pri)].filter(Boolean) : [];
  const submit = e => { e.preventDefault(); if (!v) return; store.put(crypto.randomUUID(), { ...v, title: v.title.slice(0, 500), by: ui.me, created: Date.now() }); setS(''); };
  return html`<form class="add-bar" onSubmit=${submit}>${chips.length > 0 && html`<div class="chips">${chips.map(c => html`<span>${c}</span>`)}</div>`}
    <div class="in"><input aria-label="Add a task" placeholder="Add a task, like: buy cups @Leo friday" maxlength="600" value=${s} onInput=${e => setS(e.target.value)} autocomplete="off" enterkeyhint="done" /><button aria-label="Add" disabled=${!s.trim()}><${I} d=${P.plus} /></button></div></form>`;
}
function Hello() {
  const [n, setN] = useState('');
  return html`<main class="link"><h1>${store.items.get('board').v.name}</h1><p>What should the group call you? It shows on tasks you add, take or finish.</p>
    <form onSubmit=${e => { e.preventDefault(); if (n.trim()) { ls.set('me', n.trim()); go({ me: n.trim() }); } }}><input aria-label="Your name" placeholder="Your name" maxlength="40" value=${n} onInput=${e => setN(e.target.value)} autocomplete="given-name" /><button class="btn" disabled=${!n.trim()}>Open board</button></form></main>`;
}
const signout = async () => { await store.api('signout').catch(() => {}); location.reload(); };
function SignIn() {
  const said = new URLSearchParams(ui.query).get('signin'), [err, setErr] = useState({ declined: 'You need to sign in to open this board.', expired: 'That took too long. Try again.', failed: "Google sign-in didn't work. Try again." }[said] || '');
  const start = async () => { save(); const r = await store.api('signin').catch(() => null); if (!r?.ok) return setErr(r?.status === 503 ? "Google sign-in isn't set up here. Tell the board's owner." : "Can't reach the board. Check your connection."); location.href = (await r.json()).url; };
  return html`<main class="link"><h1>Shared board</h1><p>The owner asks people to sign in, so everyone knows who took what. The board gets your name and email, nothing else.</p><p><button class="btn" onClick=${start}>Sign in with Google</button></p>${err && html`<p class="bad" role="alert">${err}</p>`}</main>`;
}
function Paste({ problem }) {
  const [v, setV] = useState(''), [err, setErr] = useState(problem || '');
  return html`<main class="link"><h1>Shared board</h1><p>Paste the board link you were sent.</p><form onSubmit=${e => { e.preventDefault(); const t = token(v); if (!t) return setErr("That isn't a board link."); location.hash = t; location.reload(); }}><input aria-label="Board link" value=${v} onInput=${e => setV(e.target.value)} autocomplete="off" /><button class="btn" disabled=${!v.trim()}>Open</button></form>${err && html`<p class="bad" role="alert">${err}</p>`}</main>`;
}
const signedAs = () => `${ui.me}|${store.state.key.split('.')[1]}`; // name and link version: a new link needs signing up again
const reminded = () => ls.get('boardPush', {})[id] === signedAs();
async function remind(quiet) {
  const save = v => { const { [id]: _, ...rest } = ls.get('boardPush', {}); ls.set('boardPush', v ? { ...rest, [id]: v } : rest); draw(); };
  try {
    const { problem } = await signUp(store.api, { who: ui.me }); if (problem) { save(); return quiet || toast(problem); }
    save(signedAs()); if (!quiet) toast("On. You'll be reminded about tasks with your name on them.");
  } catch (e) { console.error(e); if (!quiet) toast("Couldn't turn on reminders. Try again."); }
}
function Board() {
  const b = store.items.get('board');
  if (store.state.pendingAuth) return store.state.why === 'signin' ? html`<${SignIn} />` : html`<${Paste} problem=${store.state.why === 'removed' ? 'You were removed from this board.' : 'That link was turned off. Ask for the new one.'} />`;
  if (store.state.me && ui.me !== store.state.me) ui.me = store.state.me; // signed in: Google says who you are
  if (!b) return html`<main class="link"><p>${store.state.status === 'offline' && ui.tried ? "Can't reach the board. Check your connection." : 'Opening the board'}</p></main>`;
  if (!ui.me) return html`<${Hello} />`;
  document.title = b.v.name;
  const all = tasks().filter(i => !ui.only || eq(i.v.to, ui.me)), order = (a, c) => (c.v.pri || 0) * !c.v.due - (a.v.pri || 0) * !a.v.due || byWhen(a, c);
  const free = all.filter(i => !i.v.done && !i.v.to).sort(order), doing = all.filter(i => !i.v.done && i.v.to).sort((a, c) => eq(c.v.to, ui.me) - eq(a.v.to, ui.me) || order(a, c)), done = all.filter(i => i.v.done).sort((a, c) => c.v.done - a.v.done);
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone, share = () => { const url = location.origin + '/board#' + link(store.state.key); if (isMobile && navigator.share) navigator.share({ title: b.v.name, url }).catch(() => {}); else copyText(url, 'Link copied', toast); };
  return html`<div class="board"><header class="top">${ls.get('owner', 0) ? html`<a class="ic" href="/" aria-label="Back to Tack"><${I} d=${P.back} /></a>` : ''}<h1><${Text} aria-label="Board name" maxlength="80" value=${b.v.name} save=${x => x.trim() && store.put('board', { name: x.trim() })} /></h1><button class="lnk" onClick=${share}>Share</button></header>
    <div class="bbar"><button aria-pressed=${ui.only} onClick=${() => go({ only: !ui.only })}>Only mine</button>${store.state.me ? html`<button title="Sign out" onClick=${() => confirm('Sign out of this board?') && signout()}>${ui.me}</button>` : html`<button onClick=${() => { const n = prompt('Your name on this board', ui.me)?.trim().slice(0, 40); if (n) { ls.set('me', n); go({ me: n }); } }}>You're ${ui.me}</button>`}${!reminded() && html`<button onClick=${() => remind()}>Remind me</button>`}
      ${store.state.unsaved && html`<span class="bad">This browser is blocking storage. Keep this page open until your changes have synced.</span>`}${store.state.status === 'offline' && html`<span class="hint">Offline${store.dirty.size ? ', saved here' : ''}</span>`}${store.tooBig.size > 0 && html`<span class="bad">Board is full, or a task is too long to share</span>`}${epochOf(today(), '12:00', here) !== epochOf(today(), '12:00', tz()) && html`<span class="hint">Times are in ${tz().split('/').pop().replace(/_/g, ' ')} time</span>`}</div>
    <div class="scroll cols"><${Column} name="Up for grabs" list=${free} empty="Nothing waiting for an owner." /><${Column} name="In progress" list=${doing} empty="Nobody has taken anything yet." /><${Column} name="Done" list=${done.slice(0, 50)} total=${done.length} empty="Finished tasks land here." /></div>
    <${Add} /><datalist id="people">${people().map(p => html`<option value=${p} />`)}</datalist>
    ${ui.toast && html`<div class="toast" role="status">${ui.toast.msg}${ui.toast.undo && html`<button onClick=${() => { const u = ui.toast.undo; go({ toast: null }); u(); }}>Undo</button>`}</div>`}</div>`;
}
const token = s => s.match(/[a-f0-9]{20}\.\d{1,6}\.[a-f0-9]{40}(\.[a-f0-9]{40})?/)?.[0];
const save = () => { const { [id]: _, ...rest } = ls.get('boards', {}); ls.set('boards', { ...rest, [id]: store.state.key }); };
const root = document.getElementById('app'), draw = () => render(store ? html`<${Board} />` : html`<${Paste} />`, root);
(async () => {
  ui.query = location.search; const saved = ls.get('boards', {}); let t = token(location.hash) || saved[new URLSearchParams(location.search).get('b')] || Object.values(saved).at(-1);
  if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/sw.js'); navigator.serviceWorker.addEventListener('message', e => { if (e.data.url || e.data.open !== undefined) location.href = e.data.url || '/#t=' + e.data.open; }); }
  if (!t) return draw();
  id = t.split('.')[0]; if (saved[id]?.startsWith(link(t))) t = saved[id]; // the owner's own device
  history.replaceState(null, '', '/board#' + link(t)); addEventListener('hashchange', () => location.reload());
  store = createStore('tack-b-' + id, `/api/b/${id}/`); store.state.key = t; if (t !== link(t)) store.state.hello = () => ({ me: ui.me }); store.onChange(draw); await store.open(); store.setKey(t); draw();
  await store.sync(); ui.tried = true; if (!store.state.pendingAuth) { save(); if (ls.get('boardPush', {})[id] && globalThis.Notification?.permission === 'granted') remind(true); } draw(); setInterval(draw, 30000);
})();
