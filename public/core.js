// Shared by the browser and the server: dates, quick-add parsing, merging, reminders.

// ---------- dates ("wall clock" strings, so a 5pm task stays 5pm when you travel) ----------
const pad = n => String(n).padStart(2, '0');
export const ymd = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };
export const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(y, m, d + n); };
export const addMonths = (s, n) => {
  const [y, m, d] = s.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return ymd(y, m + n, Math.min(d, last));
};
export const isDate = s => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return !!m && ymd(+m[1], +m[2], +m[3]) === s; };
export const dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00Z') - Date.parse(a + 'T00:00Z')) / 864e5);

const fmts = {};
export function wall(epoch, tz) {
  const f = fmts[tz] ||= new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(epoch).map(x => [x.type, +x.value]));
  return { date: ymd(p.year, p.month, p.day), time: `${pad(p.hour)}:${pad(p.minute)}` };
}
export function epochOf(date, time, tz) {
  const want = Date.parse(`${date}T${time}:00Z`);
  let t = want; if (Number.isNaN(want)) return NaN;
  for (let i = 0; i < 3; i++) { const w = wall(t, tz), diff = want - Date.parse(`${w.date}T${w.time}:00Z`); if (!diff) break; t += diff; }
  return t;
}

// ---------- repeats: d2, w1, wd (weekdays), m1, y1 ----------
/** day = the day of the month it was first set for, so the 31st comes back after a short February. */
export function nextDate(rep, from, today, day) {
  let d = from || today, i = 0; const n = +rep.slice(1) || 1, start = d, sd = +d.slice(8), end = +addDays(addMonths(d.slice(0, 8) + '01', 1), -1).slice(8);
  const want = day > sd && sd === end ? day : sd;
  const months = k => { const first = addMonths(start.slice(0, 8) + '01', k), last = +addDays(addMonths(first, 1), -1).slice(8); return first.slice(0, 8) + pad(Math.min(want, last)); };
  do {
    i++;
    if (rep === 'wd') { do d = addDays(d, 1); while ([0, 6].includes(dow(d))); }
    else if (rep[0] === 'd') d = addDays(d, n);
    else if (rep[0] === 'w') d = addDays(d, 7 * n);
    else if (rep[0] === 'm') d = months(n * i);
    else if (rep[0] === 'y') d = months(12 * n * i);
    else return null;
  } while (d <= today && i < 5000);
  return d;
}
/** Dates for the next copy of a repeating task. The nudge date keeps its distance from the due date. */
export function roll(v, today) {
  const base = v.due || v.chase || today, next = nextDate(v.rep, base, today, v.day), sd = +base.slice(8);
  const o = { due: v.due || !v.chase ? next : '', on: next, day: v.day > sd && +nextDate(v.rep, base, base, v.day).slice(8) !== sd ? v.day : /^[my]/.test(v.rep) ? Math.max(sd, +next.slice(8)) : 0 };
  if (v.chase) { const c = v.due ? addDays(next, daysBetween(v.due, v.chase)) : next; o.chase = c < today ? next : c; }
  return o;
}
export const repLabel = r => !r ? '' : r === 'wd' ? 'Weekdays' : (n => (n === 1 ? 'Every ' : `Every ${n} `) + { d: 'day', w: 'week', m: 'month', y: 'year' }[r[0]] + (n > 1 ? 's' : ''))(+r.slice(1) || 1);

// ---------- quick add ----------
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYRE = '(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)';
const MONRE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = s => NUM[s.toLowerCase()] ?? +s;
const dayIx = s => DAYS.findIndex(d => d.startsWith(s.slice(0, 3).toLowerCase()));

/** Turn "email Sam the draft fri 5pm #work !!" into task fields. skip = kinds to leave as plain text. */
export function parse(text, now = Date.now(), tz = 'UTC', skip = [], assign = false) {
  const { date: today, time: nowT } = wall(now, tz);
  const out = {}, kept = [];
  let s = ' ' + text.replace(/"([^"]*)"/g, (_, q) => (kept.push(q), `\u0001${kept.length - 1}\u0001`)).trim() + ' ';
  const upcoming = (ix, next) => { const n = (ix - dow(today) + 7) % 7 || 7; return addDays(today, next && n < 7 && ix > dow(today) && dow(today) !== 0 ? n + 7 : n); };
  const eat = (kind, re, fn) => {
    if (skip.includes(kind)) return false;
    for (const m of s.matchAll(new RegExp(re.source, re.flags + 'g'))) {
      if (fn(m) === false) continue; // not really a match here; try further along
      s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); return true;
    }
    return false;
  };
  // "weekly report" and "tuesday newsletter" are names, "report weekly" and "call mom friday about rent" are dates:
  // after a date word there should be nothing, a time, or a joining word
  const clear = m => { const r = s.slice(m.index + m[0].length).replace(/^(\s*((at|by|@)\s*\d{1,2}(:\d{2})?\s?([ap]\.?m\.?)?|\d{1,2}(:\d{2})?\s?[ap]\.?m\.?|\d{1,2}:\d{2}|noon)(?=[\s,.;]|$))+/i, '').trim(); return !r || /^([,.;:&-]|(about|with|w\/|at|for|to|and|or|before|after|re|in|from|then|by|on|until|via|if|because|starting|morning|afternoon|evening|night|noon)\b|today|tomorrow|next\s)/i.test(r); };
  const R = (src, f = 'i') => new RegExp(`\\s${src}(?=[\\s,.;]|$)`, f);

  while (eat('link', /\shttps?:\/\/\S+/i, m => { (out.links ||= []).push({ u: m[0].trim() }); }));
  eat('list', /\s#([\p{L}\p{N}_/-]+)/u, m => { out.list = m[1].toLowerCase(); });
  eat('pri', /\s(!{1,3})(?=\s)/, m => { out.pri = m[1].length; });
  eat('who', /\s@([\p{L}\p{N}_.-]+)/u, m => { out.who = m[1].replace(/[_.]+/g, ' ').trim(); });
  eat('nag', R('(?:nag(?: me)?|until done)'), () => { out.nag = 1; });

  // repeats
  eat('rep', R('(?:every\\s?day|daily)'), m => { if (/daily|everyday/i.test(m[0]) && !clear(m)) return false; out.rep = 'd1'; })
    || eat('rep', R('(?:every\\s+weekday|weekdays)'), m => { if (!/every/i.test(m[0]) && !clear(m)) return false; out.rep = 'wd'; })
    || eat('rep', R('every\\s+' + DAYRE + 's?'), m => { out.rep = 'w1'; const i = dayIx(m[1]); out.due = i === dow(today) ? today : upcoming(i); })
    || eat('rep', R('every\\s+(?:(\\d+|other|two|three|four)\\s+)?(day|week|month|year)s?'), m => { out.rep = m[2][0].toLowerCase() + (!m[1] ? 1 : m[1].toLowerCase() === 'other' ? 2 : num(m[1])); })
    || eat('rep', R('(weekly|monthly|yearly)'), m => { if (!clear(m)) return false; out.rep = m[1][0].toLowerCase() + 1; });

  // relative time: "in 20 min", "in 2 hours"
  const rel = eat('due', R('in\\s+(\\d+|an?|one|two|three|four|five|ten)\\s*(m|mins?|minutes?|h|hrs?|hours?)'), m => {
    const w = wall(now + num(m[1]) * (/^h/i.test(m[2]) ? 36e5 : 6e4), tz); out.due = w.date; out.time = w.time;
  });
  // clock time
  const clock = (h, mi, ap) => {
    h = +h; mi = +(mi || 0); if (h > 23 || mi > 59 || (ap && (h > 12 || !h))) return false;
    if (ap) h = h % 12 + (/p/i.test(ap) ? 12 : 0);
    out.time = `${pad(h)}:${pad(mi)}`;
  };
  if (!rel) {
    eat('time', R('(?:at\\s+|by\\s+|@\\s*)?(\\d{1,2})(?::(\\d{2}))?\\s?([ap])\\.?m\\.?'), m => clock(m[1], m[2], m[3]))
      || eat('time', R('(?:at\\s+|by\\s+)?(\\d{1,2}):(\\d{2})'), m => clock(m[1], m[2]))
      || eat('time', R('at\\s+(\\d{1,2})'), m => clock(+m[1] < 8 && +m[1] > 0 ? +m[1] + 12 : m[1]))
      || eat('time', R('(?:at\\s+)?noon'), () => { out.time = '12:00'; });
    const P = '(?:on\\s+|by\\s+|due\\s+)?';
    const abbr = { sun: 1, mon: 1, sat: 1, wed: 1, fri: 1, tue: 1, thu: 1 };
    eat('due', R(P + '(\\d{4})-(\\d{1,2})-(\\d{1,2})'), m => { const d = `${m[1]}-${pad(m[2])}-${pad(m[3])}`; if (!isDate(d)) return false; out.due = d; })
      || eat('due', R(P + 'today'), () => { out.due = today; })
      || eat('due', R(P + 'tonight'), () => { out.due = today; out.time ||= '20:00'; })
      || eat('due', R(P + '(?:tomorrow|tmrw?|tmw)(?:\\s+(morning|afternoon|evening|night))?'), m => { out.due = addDays(today, 1); if (m[1]) out.time ||= { m: '09:00', a: '14:00', e: '18:00', n: '20:00' }[m[1][0].toLowerCase()]; })
      || eat('due', R(P + 'next\\s+(week|month)'), m => { out.due = /w/i.test(m[1][0]) ? upcoming(1) : addMonths(today, 1); })
      || eat('due', R('in\\s+(\\d+|an?|one|two|three|four|five|six|ten)\\s+(day|week|month)s?'), m => { const n = num(m[1]); out.due = m[2][0].toLowerCase() === 'm' ? addMonths(today, n) : addDays(today, n * (m[2][0].toLowerCase() === 'w' ? 7 : 1)); })
      || eat('due', R(P + MONRE + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?'), m => monthDay(m[1], m[2], m[3]))
      || eat('due', R(P + '(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MONRE + '(?:\\s+(20\\d{2}))?'), m => monthDay(m[2], m[1], m[3]))
      || eat('due', R('((?:on|by|due|this|next)\\s+)?' + DAYRE), m => {
        // short names are often ordinary words ("SAT prep", "the sun"), so they need a stronger cue
        const first = !s.slice(0, m.index).trim(), short = abbr[m[2].toLowerCase()];
        if (!m[1] && short && (/\b(the|a|an|my|your)$/i.test(s.slice(0, m.index).trimEnd()) || !(clear(m) && (out.time || !s.slice(m.index + m[0].length).replace(/[\s,.;]/g, ''))) && !(first && out.time && m[2] !== m[2].toUpperCase()))) return false;
        if (!m[1] && !short && !first && !clear(m)) return false;
        out.due = upcoming(dayIx(m[2]), /next/i.test(m[1] || ''));
      });
    if (out.time && !out.due) out.due = out.time > nowT ? today : addDays(today, 1);
  }
  function monthDay(mon, d, y) {
    const m = MONTHS.indexOf(mon.slice(0, 3).toLowerCase()) + 1, ty = +today.slice(0, 4);
    for (let i = y ? +y : ty; i <= (y ? +y : ty + 8); i++) { const r = `${i}-${pad(m)}-${pad(d)}`; if (isDate(r) && (y || r >= today)) { out.due = r; return; } }
    return false;
  }
  if (out.rep && !out.due) out.due = out.rep === 'wd' && [0, 6].includes(dow(today)) ? nextDate('wd', today, today) : today;
  if (out.who && assign) { out.to = out.who; delete out.who; }
  if (out.who) { out.chase = out.due || addDays(today, 3); if (!out.time) delete out.due; }
  out.title = s.replace(/\u0001(\d+)\u0001/g, (_, i) => kept[i]).replace(/\s+/g, ' ').replace(/\s+([,.;])/g, '$1').trim();
  if (!out.title) out.title = out.links ? out.links[0].u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 80) : text.trim();
  return out;
}

// ---------- records: every field carries its own timestamp, newest wins ----------
export function merge(a, b) {
  if (!a) return { id: b.id, v: { ...b.v }, t: { ...b.t } };
  const r = { id: a.id, v: { ...a.v }, t: { ...a.t } };
  for (const k in b.t) {
    const x = r.t[k] ?? -1, y = b.t[k], wins = y > x || (y === x && (JSON.stringify(b.v[k]) ?? '') > (JSON.stringify(r.v[k]) ?? ''));
    if (k === 'steps' && Array.isArray(r.v.steps) && Array.isArray(b.v.steps)) { r.v.steps = wins ? joinSteps(b.v.steps, r.v.steps) : joinSteps(r.v.steps, b.v.steps); r.t[k] = Math.max(x, y); }
    else if (wins) { r.t[k] = y; r.v[k] = b.v[k]; }
  }
  return r;
}
// Steps merge one by one: u = when that step last changed, x = removed.
function joinSteps(a, b) {
  const old = new Map(b.map(s => [s.id, s])), ids = new Set(a.map(s => s.id));
  return [...a.map(s => { const o = old.get(s.id); return o && (o.u || 0) > (s.u || 0) ? o : s; }), ...b.filter(s => s.u && !ids.has(s.id))];
}
export const steps = v => (v.steps || []).filter(s => !s.x);
/** Turn an edited list of visible steps into one that merges safely. */
export function stampSteps(old = [], list, now) {
  const was = new Map(old.map(s => [s.id, s])), keep = new Set(list.map(s => s.id));
  return [...list.map(({ u, x, ...s }) => { const o = was.get(s.id); return o && !o.x && o.t === s.t && !!o.d === !!s.d ? o : { ...s, u: now }; }),
    ...old.filter(s => !keep.has(s.id)).map(s => s.x ? s : { id: s.id, t: '', x: 1, u: now })];
}

// ---------- reminders ----------
export const DEFAULTS = { tz: 'UTC', digest: '08:00', autoPlan: 1, autoNext: 1, dayFrom: '09:00', dayTo: '22:00' };
/** Every moment this task should alert, oldest first. */
export function alertTimes(v, s) {
  if (v.del || v.done || !v.title) return [];
  const o = [];
  if (v.due && v.time && v.rem !== -1) {
    const due = epochOf(v.due, v.time, s.tz);
    o.push(due - (v.rem || 0) * 6e4); if (v.nag) for (const m of [0, 15, 30, 60, 120]) if (m || v.rem) o.push(due + m * 6e4); // repeats follow the due time, not the early alert
  }
  for (const x of v.slots || []) o.push(epochOf(x.d, x.s, s.tz)); // times you planned to work on it
  if (v.who && v.chase && !s.digest) o.push(epochOf(v.chase, '09:00', s.tz));
  return o.filter(Number.isFinite).sort((a, b) => a - b);
}
/** "Due 17:00", "Due tomorrow 17:00" or "Due 5 Jan 17:00", as read at a given moment. */
export function dueText(v, at, tz) {
  const n = daysBetween(wall(at, tz).date, v.due), [, m, d] = v.due.split('-');
  return `Due ${n === 0 ? '' : n === 1 ? 'tomorrow ' : n === -1 ? 'yesterday ' : `${+d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} `}${v.time}`;
}
export function nextAlert(v, s, fired, now) {
  const all = alertTimes(v, s), ok = t => t > fired && t > now - 6e5;
  // the early reminder was already in the past when it was set: remind at the due time instead
  if (all.length && v.rem > 0 && v.due && v.time) { const due = epochOf(v.due, v.time, s.tz), early = due - v.rem * 6e4; if (early > fired && !ok(early) && ok(due)) return Math.min(due, all.find(ok) ?? Infinity); }
  return all.find(ok) ?? null;
}

/** Bucket for the Now view, or null if it can wait. */
export function bucket(v, today) {
  if (v.del || v.done) return null;
  if (v.who && v.chase) { if (v.chase <= today) return 'chase'; if (!v.due || v.due > today) return null; }
  if (v.due && v.due <= today) return v.due < today ? 'late' : 'today';
  if ((v.slots || []).some(x => x.d === today)) return 'today';
  if (v.due || (v.slots || []).some(x => x.d > today)) return null;
  return 'any';
}
export const nextStep = v => steps(v).find(s => !s.d)?.t;
/** Higher = better pick when nothing is due. */
export function score(v, now) {
  const st = steps(v), begun = st.some(s => s.d);
  return (v.pri || 0) * 10 + (begun ? 12 : 0) + (st.length ? 3 : 0) + (v.est && v.est <= 15 ? 4 : 0) + Math.min(10, (now - (v.created || now)) / 864e5 / 3);
}
export const byWhen = (a, b) => (a.v.due || '9').localeCompare(b.v.due || '9') || (a.v.time || '99').localeCompare(b.v.time || '99') || (b.v.pri || 0) - (a.v.pri || 0) || (a.v.created || 0) - (b.v.created || 0);

export function digest(items, s, now) {
  const today = wall(now, s.tz).date, g = { late: [], today: [], chase: [] };
  for (const it of items) { const b = bucket(it.v, today); if (g[b]) g[b].push(it); }
  const n = g.late.length + g.today.length + g.chase.length;
  if (!n) return null;
  const top = [...g.late.sort(byWhen), ...g.today.sort(byWhen)].slice(0, 3).map(i => (i.v.time && i.v.due === today ? i.v.time + ' ' : '') + i.v.title);
  if (g.chase.length) top.push('Nudge ' + [...new Set(g.chase.map(i => i.v.who))].slice(0, 3).join(', '));
  const bits = [g.today.length && `${g.today.length} today`, g.late.length && `${g.late.length} overdue`, g.chase.length && `${g.chase.length} to chase`].filter(Boolean);
  return { title: bits.join(', '), body: top.join('\n'), n };
}
