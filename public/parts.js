// Small pieces used by both the app and the board page.
import { html, useState, useEffect, useRef } from './vendor/ui.js';
import { daysBetween, dow } from './core.js';

const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dayLabel(d, today) {
  const n = daysBetween(today, d); if (n === 0) return 'Today'; if (n === 1) return 'Tomorrow'; if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return D[dow(d)]; const [y, m, x] = d.split('-'); return `${+x} ${M[m - 1]}${y !== today.slice(0, 4) && Math.abs(n) > 180 ? ' ' + y : ''}`;
}
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const copyText = async (t, m = 'Copied', toast) => { try { await navigator.clipboard.writeText(t); toast(m); } catch { prompt('Copy this', t); } };
export const isMobile = /iPhone|iPad|Android/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
export const Check = ({ v, onClick }) => html`<button class="chk" role="checkbox" aria-checked=${!!v.done} aria-label=${'Complete ' + v.title} onClick=${onClick}><svg viewBox="0 0 20 20"><path d="M5 10.5l3.5 3.5L15 6.5" /></svg></button>`;

/** Turn on push for this browser and hand the subscription to `register`. Returns a problem to show, or ''. */
export async function subscribe(key) {
  if (!('PushManager' in window)) return { problem: isMobile && !installed ? 'First use Share, then Add to Home Screen, and open it from there' : "This browser can't receive reminders" };
  if (await Notification.requestPermission() !== 'granted') return { problem: 'Notifications are blocked in your system or browser settings' };
  const reg = await navigator.serviceWorker.ready, raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), b = x => btoa(String.fromCharCode(...new Uint8Array(x)));
  let sub = await reg.pushManager.getSubscription();
  if (sub?.options.applicationServerKey && b(sub.options.applicationServerKey) !== b(raw)) { await sub.unsubscribe(); sub = null; }
  return { sub: sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }) };
}
/** Sign this browser up with a server, or confirm that it still is. Replaces an expired subscription. */
export async function signUp(call, extra) {
  const { key } = await (await call('push/key')).json(); let { sub, problem } = await subscribe(key), renewed = false; if (problem) return { problem };
  let r = await call('push/sub', { ...sub.toJSON(), ...extra });
  if (r.status === 410) { await sub.unsubscribe(); ({ sub, problem } = await subscribe(key)); if (problem) return { problem }; renewed = true; r = await call('push/sub', { ...sub.toJSON(), ...extra }); }
  if (!r.ok) throw new Error('push ' + r.status); return { renewed };
}

export const I = ({ d }) => html`<svg viewBox="0 0 20 20" aria-hidden="true"><path d=${d} /></svg>`;
export const P = { gear: 'M4 6h7M15 6h1M4 14h1M9 14h7M13 4v4M7 12v4', x: 'M5 5l10 10M15 5L5 15', plus: 'M10 4v12M4 10h12', back: 'M12 4l-6 6 6 6' };

/** Text box that keeps your typing safe while sync updates arrive. */
export function Text({ value, save, multi, ...p }) {
  const [v, setV] = useState(value || ''), f = useRef(false), t = useRef(), ref = useRef(), last = useRef(value || '');
  useEffect(() => { if (!f.current) { setV(value || ''); last.current = value || ''; } }, [value]);
  useEffect(() => { if (multi && ref.current) { ref.current.style.height = 'auto'; ref.current.style.height = ref.current.scrollHeight + 'px'; } }, [v]);
  const flush = x => { clearTimeout(t.current); if (x !== last.current) { last.current = x; save(x); } };
  const on = { ...p, ref, value: v, onFocus: () => { f.current = true; }, onBlur: e => { f.current = false; flush(e.target.value); }, onInput: e => { const x = e.target.value; setV(x); clearTimeout(t.current); t.current = setTimeout(() => flush(x), 700); } };
  return multi ? html`<textarea rows="1" ...${on}></textarea>` : html`<input ...${on} />`;
}

