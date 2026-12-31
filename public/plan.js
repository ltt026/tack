// Finds time for tasks. Plain rules, no AI: the same day always gives the same plan.
import { epochOf, wall, addDays, daysBetween, score, bucket, dow } from './core.js';
export const toMin = t => +t.slice(0, 2) * 60 + +t.slice(3), toTime = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const monday = d => addDays(d, -((dow(d) + 6) % 7));
export const slotsOn = (v, d) => (v.slots || []).filter(s => s.d === d);
export const length = v => Math.min(240, Math.max(15, Math.ceil((v.est || 30) / 15) * 15));

/** An event's minutes on one day, or null. Events past midnight are cut at the day's edge. */
export function onDay(e, d, tz) {
  if (e.day) return null; const a = wall(e.start, tz), b = wall(e.end, tz); if (a.date > d || b.date < d) return null;
  const s = a.date < d ? 0 : toMin(a.time), end = b.date > d ? 1440 : toMin(b.time); return end > s ? { s, e: end } : null;
}
/** Free stretches of a day in minutes, given busy ones. */
export function gaps(busy, from, to) {
  const out = []; let t = from;
  for (const b of [...busy].sort((x, y) => x.s - y.s)) { if (b.s > t) out.push({ s: t, e: Math.min(b.s, to) }); t = Math.max(t, b.e); if (t >= to) break; }
  if (t < to) out.push({ s: t, e: to }); return out.filter(g => g.e > g.s);
}
/** What already fills a day: events, tasks with a set time, and times you've planned. */
export function busyOn(d, tasks, events, tz) {
  const out = events.filter(e => !e.free).map(e => onDay(e, d, tz)).filter(Boolean).map(b => ({ s: Math.max(0, b.s - 5), e: b.e + 5 }));
  for (const { v } of tasks) {
    if (v.done || v.del) continue; const mine = slotsOn(v, d); for (const s of mine) out.push({ s: toMin(s.s), e: toMin(s.s) + s.m });
    if (v.due === d && v.time && !v.est && !mine.length) out.push({ s: toMin(v.time), e: Math.min(1440, toMin(v.time) + 30) }); // an appointment; with an estimate it's a deadline
  }
  return out;
}
/**
 * Suggest times on day d. Urgent tasks go first and early, short ones fill small gaps,
 * long ones may split, and at least 40% of free time stays free of optional work.
 */
export function suggest(tasks, events, { d, now, tz, from = '09:00', to = '22:00', skip = [], only }) {
  const w = wall(now, tz); if (d < w.date) return { slots: [], left: [] };
  const start = d === w.date ? Math.max(toMin(from), Math.ceil((toMin(w.time) + 1) / 15) * 15) : toMin(from), free = gaps(busyOn(d, tasks, events, tz), start, toMin(to)).map(g => ({ s: Math.ceil(g.s / 5) * 5, e: g.e }));
  const total = free.reduce((n, g) => n + Math.max(0, g.e - g.s), 0); let used = 0, extras = 0; const slots = [], left = [];
  const list = tasks.filter(i => { const v = i.v; if (v.done || v.del || skip.includes(i.id) || (only && i.id !== only)) return false; if (only) return true;
    return !(v.slots || []).some(s => s.d > d || (s.d === d && (d > w.date || toMin(s.s) + s.m > toMin(w.time)))) && !(v.due === d && v.time && !v.est) && !(v.who && v.chase && !v.due) && !(v.rep && v.due !== d && !(v.due < d)); })
    .map(i => { const n = i.v.due ? daysBetween(d, i.v.due) : 99, must = n <= 0; return { i, n, must, rank: (n < 0 ? 105 : n === 0 ? 100 : n === 1 ? 60 : n <= 3 ? 40 : n <= 7 ? 20 : 0) + score(i.v, now) }; })
    .sort((a, b) => b.rank - a.rank || (a.i.v.time || '99').localeCompare(b.i.v.time || '99') || (a.i.v.created || 0) - (b.i.v.created || 0));
  for (const { i, n, must } of list) {
    const need = length(i.v), stop = n === 0 && i.v.time ? toMin(i.v.time) : 1440;
    if (!must && !only && (extras >= 3 || used + need > total * .6)) continue;
    const room = g => Math.min(g.e, stop) - g.s, take = (g, m) => { // a short pause after each block, and a longer one before optional work, so it spreads through the day
      const s = !must && !only && g.used && room(g) >= m + 30 ? g.s + 30 : g.s; g.used = true; g.s = Math.ceil((s + m + (m >= 60 ? 15 : m >= 30 ? 10 : 0)) / 5) * 5; return { id: i.id, s: toTime(s), m }; };
    const fits = free.filter(g => room(g) >= need); let got = [];
    if (fits.length) got = [take(need <= 15 ? fits.reduce((a, g) => room(g) < room(a) ? g : a) : fits[0], need)];
    else if (need > 45) { const was = free.map(g => g.s); let rest = need; for (const g of free) { const m = Math.floor(Math.min(room(g), rest) / 15) * 15; if (m >= 30 && got.length < 3) { got.push(take(g, m)); rest -= m; } if (rest <= 0) break; } if (rest > 0) { got = []; free.forEach((g, k) => { g.s = was[k]; }); } }
    if (!got.length) { if (must || only) left.push(i.id); continue; }
    const why = n < 0 ? 'overdue' : n === 0 ? (i.v.time ? `due ${i.v.time}` : 'due that day') : n === 1 ? 'due the next day' : n <= 7 ? `due in ${n} days` : i.v.pri === 3 ? 'high priority' : (i.v.steps || []).some(s => s.d) ? 'already started' : 'fits here';
    got.forEach((s, k) => slots.push({ ...s, why, ...(got.length > 1 ? { part: k + 1, of: got.length } : {}) })); used += need; if (!must) extras++;
  }
  return { slots: slots.sort((a, b) => a.s.localeCompare(b.s)), left };
}
/** The first day within a week that has room for one task. */
export function findTime(task, tasks, eventsOn, o) {
  const first = wall(o.now, o.tz).date;
  for (let k = 0; k < 7; k++) { const d = addDays(first, k), r = suggest(tasks, eventsOn(d), { ...o, d, only: task.id }); if (r.slots.length) return r.slots.map(({ s, m }) => ({ d, s, m })); }
  return null;
}
/** Side-by-side lanes for blocks that overlap. */
export function lanes(blocks) {
  const out = []; let group = [], end = -1; const flush = () => { const n = Math.max(1, ...group.map(b => b.lane + 1)); group.forEach(b => { b.lanes = n; }); group = []; };
  for (const b of [...blocks].sort((x, y) => x.s - y.s || y.e - x.e)) { if (b.s >= end) flush(); let k = 0; while (group.some(g => g.lane === k && g.e > b.s)) k++; const c = { ...b, lane: k }; group.push(c); out.push(c); end = group.length === 1 ? c.e : Math.max(end, c.e); }
  flush(); return out;
}
