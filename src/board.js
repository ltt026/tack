// Shared boards: anyone with the link can write, so every field is checked.
import { isDate, bucket, byWhen, wall } from '../public/core.js';
const text = n => x => typeof x === 'string' && x.length <= n, flag = x => x === 0 || x === 1, stamp = x => Number.isFinite(x) && x >= 0;
const zone = x => { try { new Intl.DateTimeFormat('en', { timeZone: x }); return typeof x === 'string'; } catch { return false; } };
const TASK = {
  title: text(500), notes: text(20000), to: text(40), by: text(40), doneBy: text(40), created: stamp, done: stamp, del: flag, pri: x => [0, 1, 2, 3].includes(x),
  due: x => x === '' || isDate(x), time: x => x === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(x), rem: x => [-1, 0, 10, 30, 60, 1440].includes(x),
  links: x => Array.isArray(x) && x.length <= 20 && x.every(l => l && typeof l.u === 'string' && /^https?:\/\//i.test(l.u) && l.u.length <= 2000),
  steps: x => Array.isArray(x) && x.length <= 200 && x.every(s => s && text(40)(s.id) && text(500)(s.t)),
};
const BOARD = { name: x => text(80)(x) && !!x.trim(), tz: zone };
/** The change with only valid, known fields, or null if nothing is left. */
export function cleanItem(c) {
  if (typeof c?.id !== 'string' || !/^[\w-]{1,60}$/.test(c.id) || !c.v || !c.t) return null;
  const rules = c.id === 'board' ? BOARD : TASK, v = {}, t = {};
  for (const k in rules) if (Object.hasOwn(c.v, k) && Number.isFinite(c.t[k]) && rules[k](c.v[k])) { v[k] = c.v[k]; t[k] = c.t[k]; }
  return Object.keys(v).length ? { id: c.id, v, t } : null;
}
/** One morning message per person with something due. */
export function boardDigests(items, tz, now) {
  const today = wall(now, tz).date, by = {};
  for (const i of items) { const b = i.v.to && bucket(i.v, today); if (b === 'late' || b === 'today') (by[i.v.to.toLowerCase()] ||= []).push(i); }
  return Object.values(by).map(l => { const late = l.filter(i => i.v.due < today).length; return { to: l[0].v.to, title: [l.length - late && `${l.length - late} due today`, late && `${late} overdue`].filter(Boolean).join(', '), body: l.sort(byWhen).slice(0, 3).map(i => i.v.title).join('\n') }; });
}
