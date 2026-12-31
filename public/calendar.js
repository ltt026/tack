// Google Calendar events by week, kept on the device so they show offline too.
import { api, emit, local, settings, state } from './store.js';
import { wall, epochOf, addDays } from './core.js';
import { monday, onDay, gaps, toMin } from './plan.js';
export const cal = { ready: false, connected: false, email: '', weeks: {}, ...local.get('cal2', {}) };
const at = {};
export async function loadCalendar(fresh, day = today()) {
  const from = monday(day); if (!state.key || (!fresh && Date.now() - (at[from] || 0) < 3e5)) return; at[from] = Date.now();
  const r = await api('calendar', { from, fresh }).catch(() => null); if (!r?.ok) { at[from] = 0; return; }
  const { events, stale, ...rest } = await r.json(); Object.assign(cal, rest);
  if (!cal.connected) cal.weeks = {}; else if (!stale || !cal.weeks[from]) cal.weeks[from] = events;
  const keep = monday(today()); local.set('cal2', { ...cal, weeks: Object.fromEntries(Object.entries(cal.weeks).filter(([k]) => k === keep || k === addDays(keep, 7))) }); emit();
}
const home = () => globalThis.TACK?.server || '';
export async function connectCalendar() {
  if (home()) { window.open(home() + '/#google'); return true; } // Google refuses sign-in inside an app window
  const r = await api('google/start').catch(() => null); if (!r?.ok) return false; location.href = (await r.json()).url; return true;
}
export async function disconnectCalendar() { const r = await api('google/disconnect').catch(() => null); if (!r?.ok) return false; await loadCalendar(true); return true; }
export function startCalendar() { const go = () => { if (document.visibilityState === 'visible') { loadCalendar(); loadCalendar(false, addDays(today(), 7)); } }; go(); document.addEventListener('visibilitychange', go); addEventListener('focus', go); setInterval(go, 6e4); }

export const today = () => wall(Date.now(), settings().tz).date;
export const eventsOn = d => !cal.connected ? [] : (cal.weeks[monday(d)] || []).filter(e => e.day ? e.from <= d && d < e.to : onDay(e, d, settings().tz));
/** What's left of today. */
export const left = () => eventsOn(today()).filter(e => e.day || e.end > Date.now());
/** Free minutes from now until your day ends, or null when it's too late to matter. */
export function freeMinutes() {
  const s = settings(), w = wall(Date.now(), s.tz), now = toMin(w.time), end = toMin(s.dayTo); if (end - now < 30) return null;
  return gaps(left().filter(e => !e.free).map(e => onDay(e, w.date, s.tz)).filter(Boolean), Math.max(now, toMin(s.dayFrom)), end).reduce((n, g) => n + g.e - g.s, 0);
}
