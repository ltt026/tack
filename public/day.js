// The calendar view: events, planned tasks and suggested times on one timeline.
import { html, useState, useEffect, useRef } from './vendor/ui.js';
import { wall, addDays, dow } from './core.js';
import { toMin, toTime, onDay, slotsOn, lanes, monday } from './plan.js';
import { I, P, Check, dayLabel } from './parts.js';
const H = 48, D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const px = m => m / 60 * H;

export function Calendar({ tz, tasks, eventsOn, plan, day, week: wk, wide, on }) {
  const week = !!wk;
  const ref = useRef(), [drag, setDrag] = useState(null), now = wall(Date.now(), tz), days = week ? Array.from({ length: 7 }, (_, k) => addDays(monday(day), k)) : [day];
  useEffect(() => { if (ref.current) ref.current.scrollTop = px(Math.max(0, (days.includes(now.date) ? toMin(now.time) : 9 * 60) - 60)); }, [day, week]);
  const all = days.map(d => eventsOn(d).filter(e => e.day)), r = plan(day);

  function blocks(d) {
    const out = eventsOn(d).filter(e => !e.day).map((e, k) => ({ k: 'e' + k + e.start, kind: 'ev', ...onDay(e, d, tz), title: e.title, url: e.url }));
    for (const i of tasks) {
      const mine = slotsOn(i.v, d); mine.forEach(s => { const n = i.v.slots.indexOf(s), a = drag?.id === i.id && drag.n === n ? drag.s : toMin(s.s); out.push({ k: i.id + n, kind: 'task', s: a, e: a + s.m, i, n, title: i.v.title }); });
      if (!mine.length && !i.v.done && i.v.due === d && i.v.time) { const a = toMin(i.v.time); out.push({ k: i.id + 'd', kind: 'due', s: a, e: a + 30, i, title: i.v.title }); }
    }
    for (const s of plan(d).slots) { const i = tasks.find(t => t.id === s.id); if (i && (!week || d === day)) out.push({ k: 's' + s.id + (s.part || ''), kind: 'idea', s: toMin(s.s), e: toMin(s.s) + s.m, i, title: i.v.title, why: s.why, part: s.part && `${s.part} of ${s.of}` }); }
    return lanes(out);
  }
  function grab(e, b) { // drag with a mouse; on touch a tap opens the task instead
    if (e.pointerType !== 'mouse' || e.button || e.target.closest('.chk')) return; const y = e.clientY, el = e.currentTarget; let to = b.s, moved = false;
    const move = m => { const s = Math.max(0, Math.min(1440 - (b.e - b.s), Math.round((b.s + (m.clientY - y) / H * 60) / 15) * 15)); if (Math.abs(m.clientY - y) > 4) moved = true; if (moved && s !== to) { to = s; setDrag({ id: b.i.id, n: b.n, s }); } };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); setDrag(null); if (moved) { el.dataset.moved = 1; setTimeout(() => { delete el.dataset.moved; }); if (to !== b.s) on.move(b.i.id, b.n, toTime(to)); } };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }
  const Block = ({ b }) => {
    const h = Math.max(17, px(b.e - b.s) - 2), style = `top:${px(b.s)}px;height:${h}px;left:${b.lane / b.lanes * 100}%;width:calc(${100 / b.lanes}% - 3px)`, time = `${toTime(b.s)} to ${toTime(b.e % 1440)}`, body = html`<span class="bt">${b.title}</span>${h > 32 && html`<span class="bs">${time}${b.part ? `, ${b.part}` : ''}${b.why ? `, ${b.why}` : ''}</span>`}`;
    if (b.kind === 'ev') return html`<a class="blk ev-b" style=${style} href=${b.url || null} target="_blank" rel="noreferrer" title=${`${b.title}, ${time}`}>${body}</a>`;
    if (b.kind === 'idea') return html`<div class="blk idea" style=${style}><button class="bmain" title=${`Plan ${b.title}, ${time}`} onClick=${() => on.accept(day, b.i.id)}>${body}</button><button class="ic" aria-label=${`Don't suggest ${b.title}`} onClick=${() => on.skip(day, b.i.id)}><${I} d=${P.x} /></button></div>`;
    return html`<div class=${`blk ${b.kind} ${b.i.v.done ? 'done' : ''}`} style=${style} onPointerDown=${b.kind === 'task' ? e => grab(e, b) : null}><${Check} v=${b.i.v} onClick=${() => on.toggle(b.i.id)} /><button class="bmain" title=${`${b.title}, ${time}`} onClick=${e => { if (!e.currentTarget.parentElement.dataset.moved) on.open(b.i.id); }}>${body}</button></div>`;
  };
  const short = d => `${+d.slice(8)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+d.slice(5, 7) - 1]}`;
  const label = week ? `${short(days[0])} to ${short(days[6])}` : `${dayLabel(day, now.date)}${Math.abs(new Date(day) - new Date(now.date)) < 6e8 ? `, ${+day.slice(8)}` : ''}`, step = week ? 7 : 1;
  return html`<div class=${`calv ${week ? 'wk' : ''}`}>
    <div class="cbar"><button class="ic" aria-label="Earlier" onClick=${() => on.day(addDays(day, -step))}><${I} d=${P.back} /></button><strong>${label}</strong><button class="ic flip" aria-label="Later" onClick=${() => on.day(addDays(day, step))}><${I} d=${P.back} /></button>
      ${day !== now.date && html`<button class="lnk" onClick=${() => on.day(now.date)}>Today</button>`}<span class="sp"></span>${wide && html`<button class="lnk" onClick=${() => on.week(!week)}>${week ? 'Day' : 'Week'}</button>`}
      ${r.slots.length > 0 && html`<button class="btn" onClick=${() => on.accept(day)}>${week ? `Plan ${dayLabel(day, now.date)}` : 'Use this plan'}</button>`}</div>
    ${r.left.length > 0 && html`<p class="nofit">No room for ${r.left.map(id => tasks.find(t => t.id === id)?.v.title).join(', ')}.</p>`}
    ${(week || all[0].length > 0) && html`<div class="ahead"><span></span>${days.map((d, k) => html`<div key=${d}>${week && html`<button class=${`dh ${d === now.date ? 'now' : ''}`} onClick=${() => { on.day(d); on.week(false); }}>${D[dow(d)]} ${+d.slice(8)}</button>`}${all[k].map(e => html`<a class="allday" href=${e.url || null} target="_blank" rel="noreferrer">${e.title}</a>`)}</div>`)}</div>`}
    <div class="scroll" ref=${ref}><div class="tl" style=${`height:${H * 24}px`}><div class="hrs">${Array.from({ length: 23 }, (_, h) => html`<span style=${`top:${(h + 1) * H}px`}>${toTime((h + 1) * 60)}</span>`)}</div>
      ${days.map(d => html`<div class="dcol" key=${d}>${blocks(d).map(b => html`<${Block} key=${b.k} b=${b} />`)}${d === now.date && html`<i class="nowl" style=${`top:${px(toMin(now.time))}px`}></i>`}</div>`)}</div></div>
  </div>`;
}
