// Today's Google Calendar events, kept on the device so they show offline too.
import { api, emit, local, settings, state } from './store.js';
import { wall, epochOf } from './core.js';
export const cal = { ready: false, connected: false, events: [], ...local.get('cal', {}) };
let at = 0;
export async function loadCalendar(fresh) {
  if (!state.key || (!fresh && Date.now() - at < 3e5)) return; at = Date.now();
  const r = await api('calendar', { fresh }).catch(() => null); if (!r?.ok) { at = 0; return; }
  Object.assign(cal, await r.json()); local.set('cal', cal); emit();
}
export async function connectCalendar() { const r = await api('google/start').catch(() => null); if (!r?.ok) return false; location.href = (await r.json()).url; return true; }
export async function disconnectCalendar() { const r = await api('google/disconnect').catch(() => null); if (!r?.ok) return false; await loadCalendar(true); return true; }
export function startCalendar() { loadCalendar(); const go = () => { if (document.visibilityState === 'visible') loadCalendar(); }; document.addEventListener('visibilitychange', go); addEventListener('focus', go); setInterval(go, 6e4); }

const today = () => wall(Date.now(), settings().tz).date;
/** What's left of today. */
export const left = () => !cal.connected || cal.date !== today() ? [] : cal.events.filter(e => e.day || e.end > Date.now());
/** Free minutes from now until 10 pm, or null when it's too late to matter. */
export function freeMinutes(list = left(), now = Date.now(), tz = settings().tz) {
  const end = epochOf(wall(now, tz).date, '22:00', tz); if (end - now < 18e5) return null; let free = 0, t = now;
  for (const e of list.filter(e => !e.day && !e.free).sort((a, b) => a.start - b.start)) { if (e.start > t) free += Math.min(e.start, end) - t; t = Math.max(t, e.end); if (t >= end) break; }
  return Math.round((free + Math.max(0, end - t)) / 6e4);
}
