// The private list, plus this device's own small settings.
import { DEFAULTS } from './core.js';
import { createStore } from './sync.js';
const main = createStore('tack', '/api/');
export const { items, dirty, tooBig, state, onChange, emit, put, sync, api, link } = main;
export const open = async () => { await main.open(); navigator.storage?.persist?.()?.catch?.(() => {}); };
export const local = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('tack.' + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('tack.' + k, JSON.stringify(v)); } catch {} } };
export const uid = () => crypto.randomUUID();
export const settings = () => ({ ...DEFAULTS, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...items.get('settings')?.v });
