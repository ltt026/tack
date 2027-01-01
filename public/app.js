import { html, render, useState, useEffect, useRef } from './vendor/ui.js';
import * as C from './core.js';
import { items, put, settings, state, onChange, open as openDb, sync, link, api, uid, local, emit, dirty, tooBig } from './store.js';
import { I, P, Text, Check, dayLabel, plural, copyText, isMobile, installed, signUp } from './parts.js';
import { boards, boardTasks, newBoard, boardAction, boardCall, boardLink, sendTo, finishBoardTask, startBoards, joinPush } from './boards.js';
import { suggest, findTime, slotsOn } from './plan.js';
import { Calendar } from './day.js';
import { cal, left, freeMinutes, eventsOn, startCalendar, loadCalendar, connectCalendar, disconnectCalendar } from './calendar.js';
import { home } from './sync.js';
import { ai, connect, start as startAi, want, pending, KINDS, fromSuggestion, BROWSER_MODEL } from './ai.js';

const mac = globalThis.TACK;
const ui = { view: 'now', list: '', sel: '', q: '', toast: null, settings: false, day: '', week: local.get('week', 0) };
const go = o => { Object.assign(ui, o); emit(); };
const today = () => C.wall(Date.now(), settings().tz).date;
const tasks = () => [...items.values()].filter(i => i.id !== 'settings' && !i.v.del && i.v.title);
let toastT;
const toast = (msg, undo) => { clearTimeout(toastT); go({ toast: { msg, undo } }); toastT = setTimeout(() => go({ toast: null }), 6000); };

// ---------- actions ----------
function add(text, skip, extra = {}) {
  const v = { ...C.parse(text, Date.now(), settings().tz, skip), created: Date.now(), ...extra };
  if (ui.list && !v.list) v.list = ui.list;
  if (settings().autoPlan && !v.rep && !v.steps && v.title.split(/\s+/).length > 3) v.wPlan = Date.now();
  const id = uid(); put(id, v); return id;
}
function toggle(id) {
  const v = items.get(id).v;
  if (v.done) { put(id, { done: 0, wNext: 0 }); const c = v.rolled && items.get(v.rolled); if (c && !c.v.done) put(v.rolled, { del: 1 }); return; }
  const ch = { done: Date.now() }; let back;
  if (v.rep) {
    const r = back = C.roll(v, today()), nid = `${id.split('~')[0]}~${r.on}`; // same id on every device, so no duplicates
    const { done, rolled, next, msg, slots, ...keep } = v, { on, ...dates } = r; for (const k of KINDS) delete keep[k];
    put(nid, { ...keep, ...dates, del: 0, done: 0, steps: C.steps(v).map(s => ({ ...s, d: 0 })), created: Date.now() }); ch.rolled = nid;
  } else if (settings().autoNext && !v.next) ch.wNext = Date.now();
  put(id, ch);
  toast(back ? `Done. Back ${dayName(back.on)}` : 'Done', () => toggle(id));
}
function remove(id) { put(id, { del: 1 }); if (ui.sel === id) ui.sel = ''; toast('Deleted', () => put(id, { del: 0 })); }
function snooze(id, how) {
  const v = items.get(id).v, tz = settings().tz, t = today();
  if (how === 'hour') { const w = C.wall(Date.now() + 36e5, tz); put(id, { due: w.date, time: w.time, rem: 0 }); }
  else if (how === 'tonight') put(id, { due: t, time: '20:00', rem: 0 });
  else put(id, { [v.who && v.chase && !v.due ? 'chase' : 'due']: how === 'tomorrow' ? C.addDays(t, 1) : C.addDays(t, (8 - C.dow(t)) % 7 || 7) });
  toast('Moved to ' + when(items.get(id).v), () => put(id, { due: v.due || '', time: v.time || '', chase: v.chase || '', rem: v.rem || 0 }));
}
function accept(id, s) {
  const v = items.get(id).v; put(id, { next: v.next.filter(x => x.id !== s.id) });
  put(uid(), { ...fromSuggestion(s.t), created: Date.now(), from: v.title, ...(v.list ? { list: v.list } : {}) });
}
const dismiss = (id, s) => put(id, { next: items.get(id).v.next.filter(x => x.id !== s.id) });

// ---------- finding time ----------
const skipped = d => local.get('skip', {})[d] || [];
const planFor = d => suggest(tasks(), eventsOn(d), { d, now: Date.now(), tz: settings().tz, from: settings().dayFrom, to: settings().dayTo, skip: skipped(d) });
const tidy = (v, d) => (v.slots || []).filter(s => s.d >= today() && (!d || s.d !== d)); // forget times that have passed
function acceptPlan(d, only) {
  const by = {}; for (const s of planFor(d).slots) if (!only || s.id === only) (by[s.id] ||= []).push({ d, s: s.s, m: s.m });
  const was = Object.keys(by).map(id => [id, items.get(id).v.slots || []]); for (const id in by) put(id, { slots: [...tidy(items.get(id).v, d), ...by[id]] });
  toast(only ? 'Planned' : `${plural(was.length, 'task')} planned`, () => was.forEach(([id, slots]) => put(id, { slots })));
}
const skipIdea = (d, id) => { const all = local.get('skip', {}); local.set('skip', { ...Object.fromEntries(Object.entries(all).filter(([k]) => k >= today())), [d]: [...(all[d] || []), id] }); emit(); };
function planOne(id) {
  const i = items.get(id), was = i.v.slots || [], s = settings(), found = findTime(i, tasks(), eventsOn, { now: Date.now(), tz: s.tz, from: s.dayFrom, to: s.dayTo });
  if (!found) return toast('No room for it in the next 7 days'); put(id, { slots: found }); toast(`Planned for ${dayName(found[0].d)} ${found[0].s}`, () => put(id, { slots: was }));
}
const setSlot = (id, n, o) => put(id, { slots: items.get(id).v.slots.map((s, k) => k === n ? { ...s, ...o } : s) });

// ---------- words ----------
const dayName = d => dayLabel(d, today());
const when = v => [v.due && dayName(v.due), v.time].filter(Boolean).join(' ') || (v.chase ? dayName(v.chase) : 'no date');
const mins = n => n < 60 ? `${n} min` : `${Math.round(n / 30) / 2} h`;
const copy = (t, m) => copyText(t, m, toast);

function BoardRow({ it }) {
  const { v, b } = it, t = today(), late = v.due && v.due < t;
  return html`<li class=${`row p${v.pri || 0}`}><span class=${`t ${late ? 'late' : ''}`}>${v.due && v.due !== t ? dayName(v.due) : v.time || ''}</span>
    <${Check} v=${v} onClick=${() => { const undo = finishBoardTask(it); toast('Done', undo); }} />
    <a class="body" href=${boardLink(b.id)}><span class="ti">${v.title}</span><span class="sub"><span>${b.name}</span></span></a></li>`;
}
function Row({ it }) {
  if (it.b) return html`<${BoardRow} it=${it} />`;
  const { id, v } = it, t = today(), late = !v.done && v.due && (v.due < t || (v.due === t && v.time && v.time < C.wall(Date.now(), settings().tz).time)), chase = !v.done && v.who && v.chase && !v.due;
  const step = C.nextStep(v), st = C.steps(v), waiting = KINDS.some(k => v[k]);
  const planned = !v.done && ui.view === 'now' && !(v.due === t && v.time) && slotsOn(v, t)[0];
  const time = v.done ? '' : planned ? planned.s : ui.view === 'ahead' && !ui.q ? v.time || '' : v.due === t ? v.time || (ui.view === 'now' && !ui.q ? '' : 'Today') : v.due ? dayName(v.due) : chase && !(ui.view === 'now' && v.chase === t) ? dayName(v.chase) : '';
  return html`<li class=${`row ${ui.sel === id ? 'sel' : ''} ${v.done ? 'done' : ''} p${v.pri || 0}`} data-id=${id}>
    <span class=${`t ${late ? 'late' : ''} ${chase ? 'chase' : ''}`}>${time}</span>
    <${Check} v=${v} onClick=${() => toggle(id)} />
    <button class="body" onClick=${() => go({ sel: id, settings: false })}>
      <span class="ti">${chase && v.chase <= t ? html`<b>Nudge ${v.who}</b> ` : ''}${v.title}</span>
      ${!v.done && (step || v.list || v.rep || (v.who && !(chase && v.chase <= t)) || waiting || st.length > 0) && html`<span class="sub">
        ${step && html`<span class="step">${step}</span>`}${st.length > 0 && html`<span>${st.filter(s => s.d).length}/${st.length}</span>`}
        ${v.who && !(chase && v.chase <= t) && html`<span class="chase">${v.who}</span>`}${v.rep && html`<span>${C.repLabel(v.rep)}</span>`}${v.list && !ui.list && html`<span>#${v.list}</span>`}${waiting && html`<span class="dot">planning</span>`}
      </span>`}
    </button>
  </li>${v.next?.length > 0 && html`<li class="sug"><${Suggest} id=${id} v=${v} /></li>`}`;
}
const Suggest = ({ id, v }) => html`<ul class="next">${v.next.map(s => html`<li key=${s.id}><button class="add" onClick=${() => accept(id, s)}><${I} d=${P.plus} /><span>${s.t}</span></button><button class="ic" aria-label="Dismiss" onClick=${() => dismiss(id, s)}><${I} d=${P.x} /></button></li>`)}</ul>`;

function Group({ name, list, tone, more }) {
  const [cap, setCap] = useState(100); if (!list.length) return null; // long lists draw in parts, to stay quick
  return html`<section><h2 class=${tone}>${name}<span>${more || list.length}</span></h2><ul class="rows">${list.slice(0, cap).map(it => html`<${Row} key=${it.id} it=${it} />`)}</ul>${list.length > cap && html`<button class="lnk more" onClick=${() => setCap(cap + 200)}>Show more</button>`}</section>`;
}

function Today() {
  const list = left(), free = freeMinutes(list), tz = settings().tz, need = tasks().filter(i => ['late', 'today'].includes(C.bucket(i.v, today()))).reduce((n, i) => n + (i.v.est || 0), 0), now = Date.now();
  if (cal.lost) return html`<p class="status">Google Calendar was disconnected. <button class="lnk" onClick=${() => go({ settings: true, sel: '' })}>Connect it again</button></p>`;
  const idea = planFor(today()).slots[0], pick = idea && items.get(idea.id)?.v, tip = pick && html`<p class="fit">Good time for <b>${pick.title}</b>: ${idea.s}, ${mins(idea.m)}. <button class="lnk" onClick=${() => acceptPlan(today(), idea.id)}>Plan it</button> <button class="lnk" onClick=${() => go({ view: 'day', day: '' })}>See the day</button></p>`;
  if (!cal.connected || (!list.length && !need)) return tip ? html`<section class="cal">${tip}</section>` : null;
  return html`<section class="cal">${list.length > 0 && html`<h2>Calendar<span>${list.length}</span></h2><ul class="rows">${list.map(e => html`<li class=${`ev ${!e.day && e.start <= now ? 'on' : ''}`}><span class="t">${e.day ? 'all day' : C.wall(e.start, tz).time}</span><a class="ti" href=${e.url || null} target="_blank" rel="noreferrer">${e.title}</a><span class="sub">${[!e.day && `until ${C.wall(e.end, tz).time}`, e.where].filter(Boolean).join(', ')}</span></li>`)}</ul>`}
    ${free !== null && html`<p class="fit">About ${mins(free)} free before ${settings().dayTo}.${need ? ` Today's planned tasks need about ${mins(need)}.` : ''}</p>`}${tip}</section>`;
}
function groups() {
  const t = today(), all = tasks(), q = ui.q.toLowerCase(), inList = all.filter(i => !ui.list || i.v.list === ui.list);
  if (q) return [['Results', all.filter(i => (i.v.title + ' ' + (i.v.notes || '') + ' ' + (i.v.who || '') + ' #' + (i.v.list || '')).toLowerCase().includes(q)).sort((a, b) => !!a.v.done - !!b.v.done || C.byWhen(a, b)).slice(0, 80)]];
  const mine = ui.list ? [] : boardTasks().sort(C.byWhen);
  const open = inList.filter(i => !i.v.done).sort(C.byWhen), recent = inList.filter(i => i.v.done && i.v.next?.length).sort((a, b) => b.v.done - a.v.done);
  if (ui.view === 'now') {
    const b = { late: [], today: [], chase: [], any: [] }; for (const i of open) b[C.bucket(i.v, t)]?.push(i);
    const now = Date.now(), any = b.any.sort((x, y) => C.score(y.v, now) - C.score(x.v, now));
    return [['Overdue', b.late, 'late'], ['Today', b.today], ['Your part on boards', mine.filter(i => !i.v.due || i.v.due <= t).slice(0, 20)], ['Chase', b.chase, 'chase'], ['Follow up', recent.slice(0, 5)], [b.late.length + b.today.length ? 'If you have time' : 'Good to start', any.slice(0, 3), '', any.length > 3 ? `3 of ${any.length}` : ''],
      ['Just added', any.slice(3).filter(i => now - (i.v.created || 0) < 6e5).sort((x, y) => y.v.created - x.v.created)]];
  }
  if (ui.view === 'ahead') {
    const by = {}; const at = i => i.v.due || (i.v.slots || []).map(s => s.d).filter(d => d > t).sort()[0]; for (const i of [...open, ...mine].filter(i => at(i) > t).sort((a, b) => at(a).localeCompare(at(b)) || C.byWhen(a, b))) (by[at(i)] ||= []).push(i);
    return [...Object.entries(by).map(([d, l]) => [dayName(d), l]), ['No date', open.filter(i => !at(i) && !(i.v.who && i.v.chase))]];
  }
  if (ui.view === 'waiting') {
    const by = {}; for (const i of open.filter(i => i.v.who).sort((a, b) => (a.v.chase || '9').localeCompare(b.v.chase || '9'))) (by[i.v.who] ||= []).push(i);
    return Object.entries(by).map(([w, l]) => [w, l, 'chase']);
  }
  if (ui.view === 'boards' || ui.view === 'day') return [];
  const by = {}; for (const i of inList.filter(i => i.v.done).sort((a, b) => b.v.done - a.v.done).slice(0, 200)) (by[dayName(C.wall(i.v.done, settings().tz).date)] ||= []).push(i);
  return Object.entries(by);
}
const EMPTY = { now: ["You're clear.", 'Add something below, or look at what’s ahead.'], ahead: ['Nothing scheduled.', 'Try "dentist next tuesday 3pm".'], waiting: ['Not waiting on anyone.', 'Type "contract @Priya friday" to be told to chase it.'], done: ['Nothing finished yet.', 'Completed tasks and their follow-ups land here.'] };

function QuickAdd() {
  const [s, setS] = useState(''), [skip, setSkip] = useState([]), ref = useRef();
  useEffect(() => { ui.focusAdd = () => ref.current?.focus(); }, []);
  const v = s.trim() ? C.parse(s, Date.now(), settings().tz, skip) : null;
  const chips = v ? [v.due && ['due', dayName(v.due)], v.time && ['time', v.time], v.rep && ['rep', C.repLabel(v.rep)], v.who && ['who', `${v.who}, nudge ${dayName(v.chase)}`], v.list && ['list', '#' + v.list], v.pri && ['pri', '!'.repeat(v.pri)], v.nag && ['nag', 'until done'], v.links && ['link', plural(v.links.length, 'link')]].filter(Boolean) : [];
  const submit = e => { e.preventDefault(); if (!s.trim()) return; const id = add(s, skip), nv = items.get(id).v; if (ui.view === 'now' && !C.bucket(nv, today())) toast(`Added for ${when(nv)}`, () => put(id, { del: 1 })); setS(''); setSkip([]); };
  const paste = e => { // several lines become several tasks
    const l = e.clipboardData.getData('text').split(/\r?\n/).map(x => x.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ x]?\])\s*/i, '').trim()).filter(Boolean);
    if (l.length > 1 && !s) { e.preventDefault(); const ids = l.slice(0, 100).map(x => add(x)); toast(plural(ids.length, 'task') + ' added', () => ids.forEach(id => put(id, { del: 1 }))); }
  };
  return html`<form class="add-bar" onSubmit=${submit}>
    ${chips.length > 0 && html`<div class="chips">${chips.map(([k, l]) => html`<button type="button" key=${k} title="Keep as plain text" onClick=${() => { setSkip([...skip, k]); ref.current.focus(); }}>${l}<${I} d=${P.x} /></button>`)}</div>`}
    <div class="in"><input ref=${ref} aria-label="Add a task" placeholder="Add a task" value=${s} onInput=${e => { setS(e.target.value); if (!e.target.value) setSkip([]); }} onPaste=${paste} onKeyDown=${e => { if (e.key === 'Escape') e.target.blur(); }} autocomplete="off" enterkeyhint="done" /><button aria-label="Add" disabled=${!s.trim()}><${I} d=${P.plus} /></button></div>
  </form>`;
}

const AiButton = ({ id, k, v, children }) => v[k] ? html`<span class="dot">${ai.ready ? 'Working on it' : 'Waiting for your Mac'}</span>` : html`<button class="lnk" onClick=${() => want(id, k)}>${children}</button>`;

function Detail({ it }) {
  const { id, v } = it, set = o => put(id, o), st = C.steps(v), [step, setStep] = useState(''), [url, setUrl] = useState('');
  const lists = [...new Set(tasks().map(i => i.v.list).filter(Boolean))].sort();
  const addStep = e => { e.preventDefault(); if (step.trim()) set({ steps: [...st, { id: uid().slice(0, 8), t: step.trim(), d: 0 }] }); setStep(''); };
  const addUrl = e => { e.preventDefault(); let u = url.trim(); if (!u) return; if (!/^https?:\/\//i.test(u)) u = 'https://' + u; try { new URL(u); set({ links: [...(v.links || []), { u }] }); setUrl(''); } catch { toast("That doesn't look like a link"); } };
  return html`<aside class="pane" aria-label="Task details" key=${id}>
    <header><button class="ic" aria-label="Close" onClick=${() => go({ sel: '' })}><${I} d=${P.back} /></button><span class="sp"></span><button class="lnk bad" onClick=${() => remove(id)}>Delete</button><button class="btn" onClick=${() => { toggle(id); if (!v.done) go({ sel: '' }); }}>${v.done ? 'Reopen' : 'Complete'}</button></header>
    <div class="scroll">
      <${Text} multi class="title" aria-label="Title" value=${v.title} save=${x => x.trim() && set({ title: x.replace(/\n/g, ' ').trim() })} />
      ${tooBig.has(id) && html`<p class="bad">Too long to sync, so it's only on this device. Shorten the notes to fix it.</p>`}
      ${v.from && html`<p class="hint">Follows from ${v.from}</p>`}
      ${!v.done && html`<div class="snz"><button onClick=${() => snooze(id, 'hour')}>In 1 hour</button><button onClick=${() => snooze(id, 'tonight')}>Tonight</button><button onClick=${() => snooze(id, 'tomorrow')}>Tomorrow</button><button onClick=${() => snooze(id, 'week')}>Next week</button></div>`}
      <div class="grid">
        <label>Date<input type="date" value=${v.due || ''} onChange=${e => set({ due: e.target.value })} /></label>
        <label>Time<input type="time" value=${v.time || ''} onChange=${e => set({ time: e.target.value, ...(e.target.value && !v.due ? { due: today() } : {}) })} /></label>
        <label>Remind<select value=${String(v.rem || 0)} disabled=${!v.time} onChange=${e => set({ rem: +e.target.value })}><option value="0">${v.time ? 'On time' : 'Morning summary'}</option><option value="10">10 min before</option><option value="30">30 min before</option><option value="60">1 hour before</option><option value="1440">1 day before</option><option value="-1">Don't</option></select></label>
        <label>Repeat<select value=${v.rep || ''} onChange=${e => set({ rep: e.target.value, ...(e.target.value && !v.due ? { due: today() } : {}) })}>${['', 'd1', 'wd', 'w1', 'w2', 'm1', 'y1'].concat(v.rep && !['d1', 'wd', 'w1', 'w2', 'm1', 'y1'].includes(v.rep) ? [v.rep] : []).map(r => html`<option value=${r}>${r ? C.repLabel(r) : 'Never'}</option>`)}</select></label>
        <label>List<${Text} list="lists" value=${v.list} placeholder="None" save=${x => set({ list: x.replace(/^#/, '').trim().toLowerCase().replace(/\s+/g, '-') })} /></label><datalist id="lists">${lists.map(l => html`<option value=${l} />`)}</datalist>
        <label>Priority<select value=${String(v.pri || 0)} onChange=${e => set({ pri: +e.target.value })}><option value="0">None</option><option value="1">Low</option><option value="2">Medium</option><option value="3">High</option></select></label>
        <label>Waiting on<${Text} value=${v.who} placeholder="Nobody" save=${x => set({ who: x.trim(), ...(x.trim() && !v.chase ? { chase: C.addDays(today(), 3) } : {}) })} /></label>
        <label>Nudge them<input type="date" value=${v.chase || ''} disabled=${!v.who} onChange=${e => set({ chase: e.target.value })} /></label>
      </div>
      ${v.time && v.rem !== -1 && html`<label class="chkl"><input type="checkbox" checked=${!!v.nag} onChange=${e => set({ nag: e.target.checked ? 1 : 0 })} />Keep reminding me until it's done</label>`}

      ${!v.done && html`<h3>Time for it</h3>${(v.slots || []).map((s, n) => html`<div class="slot"><input type="date" aria-label="Planned date" value=${s.d} onChange=${e => C.isDate(e.target.value) && setSlot(id, n, { d: e.target.value })} /><input type="time" aria-label="Planned start" value=${s.s} onChange=${e => e.target.value && setSlot(id, n, { s: e.target.value })} /><select aria-label="Length" value=${String(s.m)} onChange=${e => setSlot(id, n, { m: +e.target.value })}>${[...new Set([15, 30, 45, 60, 90, 120, 180, 240, s.m])].sort((a, b) => a - b).map(m => html`<option value=${m}>${mins(m)}</option>`)}</select><button class="ic" aria-label="Remove planned time" onClick=${() => set({ slots: v.slots.filter((_, k) => k !== n) })}><${I} d=${P.x} /></button></div>`)}
        <p class="acts"><button class="lnk" onClick=${() => planOne(id)}>${v.slots?.length ? 'Find another time' : 'Find a time'}</button><label class="needs">Takes <select value=${String(v.est || 0)} onChange=${e => set({ est: +e.target.value })}>${[...new Set([0, 15, 30, 45, 60, 90, 120, 180, 240, v.est || 0])].sort((a, b) => a - b).map(m => html`<option value=${m}>${m ? mins(m) : 'not sure'}</option>`)}</select></label></p>`}

      <h3>Plan${v.est ? html`<span>about ${mins(v.est)}</span>` : ''}</h3>
      <ul class="steps">${st.map((s, i) => html`<li key=${s.id} class=${s.d ? 'd' : ''}><input type="checkbox" checked=${!!s.d} aria-label=${s.t} onChange=${() => set({ steps: st.map(x => x.id === s.id ? { ...x, d: x.d ? 0 : 1 } : x) })} /><${Text} multi aria-label="Step" value=${s.t} save=${x => set({ steps: x.trim() ? st.map(y => y.id === s.id ? { ...y, t: x.trim() } : y) : st.filter(y => y.id !== s.id) })} /><button class="ic" aria-label="Remove step" onClick=${() => set({ steps: st.filter(x => x.id !== s.id) })}><${I} d=${P.x} /></button></li>`)}</ul>
      <form class="mini" onSubmit=${addStep}><input value=${step} placeholder="Add a step" aria-label="Add a step" onInput=${e => setStep(e.target.value)} /></form>
      <p class="acts"><${AiButton} id=${id} k="wPlan" v=${v}>${st.length ? 'Suggest more steps' : 'Draft a plan'}<//>${(v.notes || '').length > 40 && html`<${AiButton} id=${id} k="wSplit" v=${v}>Split notes into tasks<//>`}</p>

      <h3>Follow-ups</h3>
      ${v.next?.length > 0 && html`<${Suggest} id=${id} v=${v} />`}
      ${v.msg && html`<div class="msg"><${Text} multi aria-label="Message" value=${v.msg} save=${x => set({ msg: x })} /><button class="lnk" onClick=${() => copy(v.msg)}>Copy message</button></div>`}
      ${(v.leads || []).length > 0 && html`<ul class="links">${v.leads.map(q => html`<li key=${q}><a target="_blank" rel="noreferrer" href=${'https://www.google.com/search?q=' + encodeURIComponent(q)}>Search: ${q}</a></li>`)}</ul>`}
      ${(v.links || []).length > 0 && html`<ul class="links">${v.links.map(l => html`<li key=${l.u}><a target="_blank" rel="noreferrer" href=${/^https?:/i.test(l.u) ? l.u : '#'}>${l.t || l.u.replace(/^https?:\/\/(www\.)?/, '')}</a><button class="ic" aria-label="Remove link" onClick=${() => set({ links: v.links.filter(x => x !== l) })}><${I} d=${P.x} /></button></li>`)}</ul>`}
      <form class="mini" onSubmit=${addUrl}><input value=${url} inputmode="url" placeholder="Save a link" aria-label="Save a link" onInput=${e => setUrl(e.target.value)} /></form>
      <p class="acts"><${AiButton} id=${id} k="wNext" v=${v}>What comes next?<//><${AiButton} id=${id} k="wLeads" v=${v}>Research leads<//>${v.who && html`<${AiButton} id=${id} k="wMsg" v=${v}>Write a nudge to ${v.who}<//>`}</p>

      ${boards().length > 0 && !v.done && html`<h3>Share</h3><label class="line">Move to a board<select value="" onChange=${e => { const b = boards().find(x => x.id === e.target.value); if (!b) return; const undo = sendTo(b.id, id); go({ sel: '' }); toast(`Moved to ${b.name}`, undo); }}><option value="">Choose</option>${boards().map(b => html`<option value=${b.id}>${b.name}</option>`)}</select></label>`}
      <h3>Notes</h3>
      <${Text} multi class="notes" aria-label="Notes" placeholder="Anything worth keeping" value=${v.notes} save=${x => set({ notes: x })} />
    </div></aside>`;
}

// ---------- settings ----------
async function enablePush() {
  try {
    const { problem } = await signUp(api); if (problem) return toast(problem);
    local.set('push', 1); local.set('pushLost', 0); emit(); joinPush(true); await api('push/test');
  } catch (e) { console.error(e); toast("Couldn't turn on reminders. Check your connection and try again."); }
}
/** Each visit, make sure the server can still reach this device. If not, fix it or say so. */
let pushAt = 0;
async function checkPush() {
  if (mac || !local.get('push', 0) || state.status !== 'synced' || Date.now() - pushAt < 216e5) return; pushAt = Date.now();
  const lost = () => { local.set('push', 0); local.set('pushLost', 1); emit(); };
  if (globalThis.Notification?.permission !== 'granted') return lost();
  try { const { problem, renewed } = await signUp(api); if (problem) return lost(); if (renewed) joinPush(true); } catch (e) { if (e.name === 'NotAllowedError' || e.name === 'InvalidStateError') lost(); else pushAt = 0; }
}
async function disablePush() { const s = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); if (s) { await api('push/unsub', { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); } local.set('push', 0); local.set('pushLost', 0); local.set('boardPush', {}); emit(); }

function importFile(e) {
  const f = e.target.files[0]; if (!f) return; e.target.value = '';
  f.text().then(t => {
    const d = JSON.parse(t); let n = 0;
    if (d.tack) { for (const i of d.items) if (i.id !== 'settings') { put(i.id, i.v); n++; } }
    else for (const l of d.items || []) { // Google Takeout: lists of tasks, subtasks point at a parent
      const kids = {}, name = /^(my tasks|tasks)$/i.test(l.title || '') ? '' : (l.title || '').trim().toLowerCase().replace(/\s+/g, '-');
      const ids = new Set((l.items || []).map(x => x.id));
      for (const x of l.items || []) if (x.parent && ids.has(x.parent)) (kids[x.parent] ||= []).push(x);
      for (const x of l.items || []) {
        if (!x.title?.trim() || x.deleted || (x.parent && ids.has(x.parent))) continue;
        const v = { title: x.title.trim(), created: Date.parse(x.created || x.updated) || Date.now() };
        if (name) v.list = name; if (x.notes) v.notes = x.notes; if (x.due) v.due = x.due.slice(0, 10);
        const at = (x.scheduled_time || []).find(z => z.current)?.start; // newer exports carry a clock time here
        if (at && Date.parse(at) && !/T00:00:00(\.0+)?Z$/.test(at)) { const w = C.wall(Date.parse(at), settings().tz); v.due = w.date; v.time = w.time; }
        if (x.status === 'completed') v.done = Date.parse(x.completed || x.updated) || 1;
        if (kids[x.id]) v.steps = kids[x.id].map(k => ({ id: k.id.slice(-8), t: k.title || '', d: k.status === 'completed' ? 1 : 0 })).filter(k => k.t);
        put('g-' + x.id, v); n++;
      }
    }
    toast(n ? plural(n, 'task') + ' imported' : 'No tasks found in that file');
  }).catch(() => toast('That file isn’t a Tasks export'));
}
function exportFile() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ tack: 1, items: [...items.values()] })], { type: 'application/json' })); a.download = `tack-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

function Settings() {
  const s = settings(), [code, setCode] = useState(''), set = o => put('settings', o), on = local.get('push', 0) && globalThis.Notification?.permission === 'granted';
  const pair = async () => { const r = await api('pair').catch(() => null); if (!r?.ok) return toast("Couldn't reach the server"); const c = (await r.json()).code; setCode(c.slice(0, 4) + '-' + c.slice(4)); };
  return html`<aside class="pane" aria-label="Settings"><header><button class="ic" aria-label="Close" onClick=${() => go({ settings: false })}><${I} d=${P.back} /></button><strong>Settings</strong></header><div class="scroll set">
    <h3>Reminders on this device</h3>
    ${globalThis.TACK ? html`<p>${local.get('notify', 0) ? 'On. macOS shows them even when Tack is closed.' : 'Off in this app.'} If they are also on in Chrome, turn those off so you don\'t get two.</p>
      <p class="acts">${local.get('notify', 0) ? html`<button class="lnk" onClick=${() => { local.set('notify', 0); TACK.send('alerts', []); emit(); }}>Turn off</button>` : html`<button class="btn" onClick=${() => TACK.send('notify')}>Turn on reminders</button>`}</p>
      <label class="chkl"><input type="checkbox" checked=${!!local.get('login', 0)} onChange=${e => { local.set('login', e.target.checked ? 1 : 0); TACK.send('login', e.target.checked); emit(); }} />Open Tack when I log in</label>
      <p class="hint">Control Option T adds a task from anywhere.</p>` : html`<p>${on ? 'On. Timed tasks alert you here even when Tack is closed.' : local.get('pushLost', 0) ? 'They stopped working on this device. Turn them on again.' : 'Off on this device.'}</p>
    <p class="acts">${on ? html`<button class="lnk" onClick=${() => api('push/test')}>Send a test</button><button class="lnk" onClick=${disablePush}>Turn off</button>` : html`<button class="btn" onClick=${enablePush}>Turn on reminders</button>`}</p>`}
    <label class="line">Morning summary<input type="time" value=${s.digest} onChange=${e => set({ digest: e.target.value })} /></label>
    <p class="hint">What's due, what's late and who to chase. Clear the time to turn it off.</p>

    <h3>Your day</h3>
    <label class="line">Plan tasks from<input type="time" value=${s.dayFrom} onChange=${e => e.target.value && e.target.value < s.dayTo && set({ dayFrom: e.target.value })} /></label>
    <label class="line">until<input type="time" value=${s.dayTo} onChange=${e => e.target.value > s.dayFrom && set({ dayTo: e.target.value })} /></label>
    <p class="hint">Tack only suggests times between these.</p>

    <h3>Local AI</h3>
    ${isMobile ? html`<p>Plans and follow-ups you ask for here are written by your Mac the next time Tack is open on it.${pending().length ? ` ${plural(pending().length, 'request')} waiting.` : ''}</p>` : html`
      <p>${ai.ready ? `Running on this computer with ${ai.mode === 'browser' ? 'the built-in model' : ai.model}. Your other devices send their requests here.` : 'Runs on this computer only. Nothing is sent to an AI company.'}</p>
      ${ai.note && html`<p class="bad">${ai.note}</p>`}
      ${ai.progress != null && html`<progress value=${ai.progress} aria-label="Downloading model"></progress>`}
      ${ai.mode === 'lmstudio' && ai.models.length > 1 && html`<label class="line">Model<select value=${ai.model} onChange=${e => { ai.model = e.target.value; local.set('aiModel', ai.model); emit(); }}>${ai.models.map(m => html`<option value=${m}>${m}</option>`)}</select></label>`}
      <p class="acts">${ai.ready ? html`<button class="lnk" onClick=${() => connect('')}>Disconnect</button>` : html`<button class="btn" disabled=${!!ai.busy} onClick=${() => connect('lmstudio')}>${ai.busy === 'Connecting' ? 'Connecting' : 'Connect LM Studio'}</button>${!globalThis.TACK && html`<button class="lnk" disabled=${!!ai.busy} onClick=${() => connect('browser')}>Use a built-in model</button>`}`}</p>
      ${!ai.ready && globalThis.TACK && html`<p class="hint">Start the server in LM Studio, or run <code>lms server start</code>.</p>`}${!ai.ready && !globalThis.TACK && html`<p class="hint">LM Studio: run <code>lms server start --cors</code>. Built-in: downloads ${BROWSER_MODEL.split('-q')[0]} once, well over 1 GB, and runs in this window.</p>`}`}
    <label class="chkl"><input type="checkbox" checked=${!!s.autoPlan} onChange=${e => set({ autoPlan: e.target.checked ? 1 : 0 })} />Draft a plan for bigger new tasks</label>
    <label class="chkl"><input type="checkbox" checked=${!!s.autoNext} onChange=${e => set({ autoNext: e.target.checked ? 1 : 0 })} />Suggest follow-ups when I finish something</label>

    <h3>Google Calendar</h3>
    ${!cal.ready ? html`<p>Shows your events and plans tasks around them. It needs a one-time setup on your Mac: follow "Google setup" in the README.</p>` : cal.connected ? html`<p>Showing events from ${cal.email}. Tack can read your calendar but never change it.</p><p class="acts"><button class="lnk" onClick=${() => loadCalendar(true)}>Refresh</button><button class="lnk" onClick=${async () => toast(await disconnectCalendar() ? 'Disconnected' : "Couldn't reach the server")}>Disconnect</button></p>`
      : html`<p>${cal.lost ? 'Google ended the connection. Connect again to bring your events back.' : "Shows your events and plans tasks around them. Tack only reads your calendar."}</p><p class="acts"><button class="btn" onClick=${async () => { if (!await connectCalendar()) toast("Couldn't reach the server"); }}>Connect Google Calendar</button></p>`}

    <h3>Add a device</h3>
    ${code ? html`<p class="code">${code}</p><p class="hint">Open <b>${new URL(home).host}</b> on the other device and type this. It works once, for 10 minutes.</p>` : html`<p class="acts"><button class="btn" onClick=${pair}>Get a code</button></p>`}

    <h3>Add by voice</h3>
    <p>In the Shortcuts app, make a shortcut named "Add task": <b>Dictate Text</b>, then <b>Get Contents of URL</b> with method POST, a JSON field <code>text</code> set to the dictated text, and the header below.</p>
    <p class="acts"><button class="lnk" onClick=${() => copy(home + '/api/add', 'Address copied')}>Copy address</button><button class="lnk" onClick=${() => copy('Bearer ' + state.key, 'Header copied. Treat it like a password.')}>Copy Authorization header</button></p>

    <h3>Your data</h3>
    <p class="acts"><label class="lnk">Import from Google Tasks<input type="file" accept=".json,application/json" hidden onChange=${importFile} /></label><button class="lnk" onClick=${exportFile}>Export a backup</button></p>
    <p class="hint">For Google Tasks, go to takeout.google.com, choose only Tasks, and pick the Tasks.json file from the download. Backups import here too.</p>
  </div></aside>`;
}

function Link() {
  const [v, setV] = useState(''), [err, setErr] = useState(''), [busy, setB] = useState(false);
  const submit = async e => {
    e.preventDefault(); setB(true); setErr('');
    try {
      let key = v.trim();
      if (key.replace(/[^a-z0-9]/gi, '').length <= 10) { const r = await fetch('/api/claim', { method: 'POST', body: JSON.stringify({ code: key }) }), d = await r.json(); if (!r.ok) throw new Error(d.error); key = d.key; }
      if (!await link(key)) throw new Error("That didn't work. Check it and try again.");
    } catch (x) { setErr(x.name === 'TypeError' ? "Can't reach the server. Check your connection." : x.message); } setB(false);
  };
  return html`<main class="link"><h1>Tack</h1>${state.unsaved && html`<p class="bad" role="alert">This browser is blocking storage, often because the window is private. Tack can't remember anything here, so use a normal window.</p>`}<p>On a device that already has Tack, open Settings and choose <b>Get a code</b>.</p>
    <form onSubmit=${submit}><input aria-label="Code" placeholder="ABCD-2345" value=${v} onInput=${e => setV(e.target.value)} autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" /><button class="btn" disabled=${!v.trim() || busy}>Link device</button></form>
    ${err && html`<p class="bad" role="alert">${err}</p>`}${isMobile && !installed && html`<p class="hint">For reminders, first tap Share, then Add to Home Screen, and link from the Home Screen app.</p>`}</main>`;
}

// ---------- boards ----------
function Boards() {
  const [name, setName] = useState(''), [busy, setBusy] = useState(false), [signin, setSignin] = useState(true), [people, setPeople] = useState(null), all = boards(), me = settings().me || '';
  const make = async e => { e.preventDefault(); if (!name.trim() || !me) return; setBusy(true); const b = await newBoard(name.trim(), cal.ready && signin); setBusy(false); if (!b) return toast("Couldn't reach the server"); setName(''); share(b.id, name.trim()); };
  const share = (id, title) => { const url = boardLink(id); if (isMobile && navigator.share) navigator.share({ title, url }).catch(() => {}); else copy(url, 'Link copied. Send it to your group.'); };
  const act = async (b, what, ask, ok) => { if (!confirm(ask)) return; toast(await boardAction(b.id, what) ? ok : "Couldn't reach the server"); };
  const show = async b => { if (people?.id === b.id) return setPeople(null); const r = await boardCall(b.id, 'people'); r ? setPeople({ id: b.id, list: r.people }) : toast("Couldn't reach the server"); };
  const setOut = async (b, p) => { if (!p.out && !confirm(`Remove ${p.name} from "${b.name}"? They won't be able to open it, even with the link.`)) return; if (!await boardCall(b.id, 'person', { sub: p.sub, out: !p.out })) return toast("Couldn't reach the server"); setPeople({ id: b.id, list: people.list.map(x => x.sub === p.sub ? { ...x, out: p.out ? 0 : 1 } : x) }); };
  const require = async (b, on) => { if (!await boardCall(b.id, 'signin', { on })) toast("Couldn't reach the server"); };
  return html`<div class="boards">
    <label class="line">Your name on boards<${Text} value=${me} placeholder="Add your name" maxlength="40" save=${x => put('settings', { me: x.trim().slice(0, 40) })} /></label>
    ${all.map(b => html`<section key=${b.id}><a class="bname" href=${boardLink(b.id)}>${b.name}<span>${b.off ? 'Link is off' : `${b.open} open${b.mine ? `, ${b.mine} yours` : ''}`}</span></a>
      <p class="acts"><button class="lnk" onClick=${() => share(b.id, b.name)}>${isMobile ? 'Share link' : 'Copy link'}</button><button class="lnk" onClick=${() => act(b, 'relink', `Turn off the current link to "${b.name}"? Everyone will need the new one.`, 'New link ready. Copy it to share.')}>New link</button><button class="lnk bad" onClick=${() => act(b, 'delete', `Delete "${b.name}" and its tasks for everyone? This can't be undone.`, 'Board deleted')}>Delete</button></p>
      ${(cal.ready || b.signin) && html`<label class="chkl"><input type="checkbox" checked=${b.signin} onChange=${e => require(b, e.target.checked)} />People must sign in with Google</label>`}
      ${b.signin && html`<p class="acts"><button class="lnk" aria-expanded=${people?.id === b.id} onClick=${() => show(b)}>People</button></p>`}
      ${people?.id === b.id && html`<ul class="ppl">${people.list.length ? people.list.map(p => html`<li key=${p.sub}><span class=${p.out ? 'out' : ''}>${p.name}<small>${p.email}</small></span><button class="lnk" onClick=${() => setOut(b, p)}>${p.out ? 'Let back in' : 'Remove'}</button></li>`) : html`<li class="hint">Nobody has signed in yet.</li>`}</ul>`}</section>`)}
    <form class="mkb" onSubmit=${make}><input value=${name} maxlength="80" placeholder="New board name" aria-label="New board name" onInput=${e => setName(e.target.value)} /><button class="btn" disabled=${busy || !name.trim() || !me}>Create</button></form>
    ${cal.ready && html`<label class="chkl"><input type="checkbox" checked=${signin} onChange=${e => setSignin(e.target.checked)} />People must sign in with Google</label>`}
    <p class="hint">${me ? 'People with the link can see, add and change tasks on that board. They never see your own list.' : 'Add your name first, so your group knows who took what.'}</p>
  </div>`;
}

// ---------- shell ----------
function App() {
  const [, tick] = useState(0); useEffect(() => { const f = () => tick(n => n + 1), off = onChange(f), t = setInterval(f, 30000); return () => { off(); clearInterval(t); }; }, []);
  if (!state.key || state.pendingAuth) return html`<${Link} />`;
  const all = tasks().filter(i => !i.v.done), t = today(), n = { now: all.filter(i => ['late', 'today', 'chase'].includes(C.bucket(i.v, t))).length + boardTasks().filter(i => i.v.due && i.v.due <= t).length, waiting: all.filter(i => i.v.who).length };
  const lists = Object.entries(all.reduce((o, i) => (i.v.list && (o[i.v.list] = (o[i.v.list] || 0) + 1), o), {})).sort();
  if (ui.list && !lists.some(l => l[0] === ui.list)) ui.list = '';
  const gs = groups(), empty = gs.every(g => !g[1].length), sel = ui.sel && items.get(ui.sel), wait = pending().length;
  const status = state.unsaved ? "Can't save on this device. Keep Tack open until it has synced." : tooBig.size ? `${plural(tooBig.size, 'task')} too long to sync` : ai.busy && ai.busy !== 'Connecting' ? ai.busy : state.status === 'offline' ? (dirty.size ? 'Offline, saved here' : 'Offline') : wait && !ai.ready ? `${plural(wait, 'request')} for your Mac` : '';
  const wide = innerWidth > 900, week = ui.view === 'day' && ui.week && wide;
  return html`<div class=${`app ${sel || ui.settings ? 'has-pane' : ''} ${week ? 'wide' : ''}`}>
    <main>
      <header class="top"><nav>${[['now', 'Now'], ['day', 'Day'], ['ahead', 'Ahead'], ['waiting', 'Waiting'], ['boards', 'Boards'], ['done', 'Done']].map(([k, l]) => html`<button aria-current=${ui.view === k && !ui.q ? 'page' : null} onClick=${() => go({ view: k, q: '' })}>${l}${n[k] ? html`<i>${n[k]}</i>` : ''}</button>`)}</nav>
        <button class="ic" aria-label="Settings" onClick=${() => go({ settings: !ui.settings, sel: '' })}><${I} d=${P.gear} /></button></header>
      ${ui.view === 'day' && !ui.q ? html`<${Calendar} tz=${settings().tz} tasks=${tasks()} eventsOn=${eventsOn} plan=${planFor} day=${ui.day || t} week=${week} wide=${wide} on=${{ day: d => { go({ day: d === today() ? '' : d }); loadCalendar(false, d); }, week: w => { local.set('week', w ? 1 : 0); go({ week: w }); }, open: id => go({ sel: id, settings: false }), toggle, accept: acceptPlan, skip: skipIdea, move: (id, n, s) => { const was = items.get(id).v.slots; setSlot(id, n, { s }); toast(`Moved to ${s}`, () => put(id, { slots: was })); } }} />` : html`<div class="bar"><input type="search" class="search" aria-label="Search" placeholder="Search" value=${ui.q} onInput=${e => go({ q: e.target.value })} onKeyDown=${e => { if (e.key === 'Escape') { go({ q: '' }); e.target.blur(); } }} />
        ${lists.length > 0 && html`<div class="lists">${lists.map(([l, c]) => html`<button aria-pressed=${ui.list === l} onClick=${() => go({ list: ui.list === l ? '' : l })}>#${l} <i>${c}</i></button>`)}</div>`}</div>
      <div class="scroll" id="main">
        ${ui.view === 'boards' && !ui.q ? html`<${Boards} />` : html`${ui.view === 'now' && local.get('pushLost', 0) ? html`<p class="status" role="alert">Reminders stopped working on this device. <button class="lnk" onClick=${enablePush}>Turn them on again</button></p>` : ''}${ui.view === 'now' && !ui.q && !ui.list && html`<${Today} />`}${empty ? html`<div class="empty"><p>${ui.q ? 'No matches.' : EMPTY[ui.view][0]}</p><p>${ui.q ? 'Search looks at titles, notes, people and lists.' : EMPTY[ui.view][1]}</p></div>` : gs.map(([name, list, tone, more]) => html`<${Group} key=${name} name=${name} list=${list} tone=${tone} more=${more} />`)}`}
        ${status && html`<p class="status" role="status">${status}</p>`}
      </div>`}
      ${ui.view !== 'boards' && html`<${QuickAdd} />`}
    </main>
    ${ui.settings ? html`<${Settings} />` : sel && !sel.v.del ? html`<${Detail} key=${ui.sel} it=${sel} />` : ''}
    ${ui.toast && html`<div class="toast" role="status">${ui.toast.msg}${ui.toast.undo && html`<button onClick=${() => { const u = ui.toast.undo; go({ toast: null }); u(); }}>Undo</button>`}</div>`}
  </div>`;
}

addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  const ids = [...document.querySelectorAll('.row')].map(r => r.dataset.id), i = ids.indexOf(ui.sel), k = e.key;
  const act = { n: () => ui.focusAdd?.(), '/': () => document.querySelector('.search')?.focus(), j: () => ids.length && go({ sel: ids[Math.min(i + 1, ids.length - 1)] }), k: () => ids.length && go({ sel: ids[Math.max(i - 1, 0)] }), x: () => ui.sel && toggle(ui.sel), t: () => ui.sel && snooze(ui.sel, 'tomorrow'), p: () => ui.sel && want(ui.sel, 'wPlan'), Escape: () => go({ sel: '', settings: false }), 1: () => go({ view: 'now' }), 2: () => go({ view: 'day' }), 3: () => go({ view: 'ahead' }), 4: () => go({ view: 'waiting' }), 5: () => go({ view: 'boards' }), 6: () => go({ view: 'done' }) }[k];
  if (act) { e.preventDefault(); act(); }
});

// ---------- the Mac app ----------
let alertT;
/** Hand macOS the coming reminders, so they arrive even when the app is closed. */
function alerts() {
  if (!local.get('notify', 0)) return; const s = settings(), now = Date.now(), out = [], mine = boardTasks();
  for (const { id, v } of [...tasks(), ...mine.map(i => ({ id: '', v: { ...i.v, who: '' } }))]) for (const at of C.alertTimes(v, s)) if (at > now) { const step = C.nextStep(v), slot = (v.slots || []).find(x => C.epochOf(x.d, x.s, s.tz) === at); out.push({ id, at, title: v.title, body: [slot ? `Planned for now, ${mins(slot.m)}` : v.rem && v.due && v.time ? C.dueText(v, at, s.tz) : '', step ? `Start with: ${step}` : ''].filter(Boolean).join('. ') }); }
  if (s.digest) for (let k = 0; k < 3; k++) { const at = C.epochOf(C.addDays(today(), k), s.digest, s.tz), d = at > now && C.digest(tasks(), s, at); if (d) out.push({ id: '', at, title: d.title, body: d.body }); }
  mac.send('alerts', out.sort((a, b) => a.at - b.at).slice(0, 60));
}

const route = () => {
  const h = location.hash; if (h.length < 2) return; history.replaceState(null, '', '/');
  if (h.startsWith('#cal=')) { const m = { ok: 'Google Calendar connected', partial: 'Tack needs both calendar boxes ticked. Try again.', declined: 'Google Calendar was not connected', expired: 'That took too long. Try again.', failed: "Google didn't accept that. Try again." }[h.slice(5)]; if (m) toast(m); go({ settings: h !== '#cal=ok', view: 'now' }); }
  if (h === '#google') go({ settings: true, sel: '' });
  if (h.startsWith('#t=')) go({ sel: h.slice(3), settings: false }); if (h === '#new') setTimeout(() => ui.focusAdd?.(), 100); return h;
};
(async () => {
  await openDb();
  const k = location.hash.match(/^#k=(.+)$/)?.[1]; route();
  if (k) await link(k); else sync();
  render(html`<${App} />`, document.getElementById('app'));
  // Times follow you: when this device changes zone, "5pm" becomes 5pm there.
  const zone = () => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (state.status !== 'synced' || local.get('tz') === tz) return;
    local.set('tz', tz); if (items.get('settings')?.v.tz !== tz) put('settings', { tz, digest: settings().digest });
  };
  onChange(zone); zone(); onChange(checkPush); checkPush();
  const badge = () => { const n = tasks().filter(i => ['late', 'today', 'chase'].includes(C.bucket(i.v, today()))).length; if (mac) return mac.send('badge', n); n ? navigator.setAppBadge?.(n)?.catch?.(() => {}) : navigator.clearAppBadge?.()?.catch?.(() => {}); };
  onChange(badge); badge(); addEventListener('hashchange', route);
  if (mac) { mac.allowed = ok => { local.set('notify', ok ? 1 : 0); emit(); alerts(); if (!ok) toast('Allow Tack under System Settings, Notifications'); }; onChange(() => { clearTimeout(alertT); alertT = setTimeout(alerts, 1500); }); setInterval(alerts, 36e5); alerts(); }
  startBoards(); startCalendar(); if (!isMobile) startAi();
  if ('serviceWorker' in navigator && !mac) { navigator.serviceWorker.register('/sw.js'); navigator.serviceWorker.addEventListener('message', e => { if (e.data.url) location.href = e.data.url; else if (e.data.open !== undefined) go({ sel: e.data.open, view: 'now', settings: false }); }); }
})();
