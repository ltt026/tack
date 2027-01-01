// Local AI. Runs only on a device you connect (your Mac). Other devices leave a request
// on the task (a "want" field) and the result reaches them through normal sync.
import { items, put, settings, local, emit, onChange, uid, api } from './store.js';
import { parse, steps } from './core.js';

export const BROWSER_MODEL = 'Qwen3.5-2B-q4f16_1-MLC';
export const ai = { mode: local.get('ai', ''), url: globalThis.TACK ? '/lm' : local.get('aiUrl', 'http://localhost:1234'), model: local.get('aiModel', ''), models: [], ready: false, busy: '', note: '', progress: null };
const set = o => { Object.assign(ai, o); emit(); };

const S = (props) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
const list = (min, max) => ({ type: 'array', items: { type: 'string' }, minItems: min, maxItems: max });
const about = v => [`Task: ${v.title}`, v.notes && `Notes: ${v.notes.slice(0, 1200)}`, v.list && `List: ${v.list}`, v.due && `Due: ${v.due}`, v.who && `Waiting on: ${v.who}`, steps(v).length && `Steps: ${steps(v).map(s => (s.d ? '[done] ' : '') + s.t).join('; ')}`].filter(Boolean).join('\n');
const clean = (a, v, max) => [...new Map((a || []).map(s => String(s).replace(/^\s*(?:[-*•]|\d+[.)]|step \d+:?)\s*/i, '').replace(/\.$/, '').trim().slice(0, 140)).filter(s => s && s.toLowerCase() !== v.title.toLowerCase()).map(s => [s.toLowerCase(), s])).values()].slice(0, max);

const JOBS = {
  wPlan: {
    label: 'Drafting a plan', schema: S({ steps: list(1, 6), minutes: { type: 'integer' } }),
    ask: v => `Break this task into 2 to 5 short, physical next actions, in order. The first must be doable in under 5 minutes. Start each with a verb, under 10 words. Use only facts given; do not invent names, dates or links. If the task is already a single simple action, return just one step. Also estimate total minutes.\n\n${about(v)}`,
    done: (v, r) => { const s = clean(r.steps, v, 6); return { ...(s.length > 1 ? { steps: [...steps(v), ...s.map(t => ({ id: uid().slice(0, 8), t, d: 0 }))] } : {}), ...(r.minutes > 0 && r.minutes < 6000 ? { est: r.minutes } : {}) }; },
  },
  wNext: {
    label: 'Finding follow-ups', schema: S({ next: list(0, 3) }),
    ask: v => `This task was just completed. List up to 3 follow-up tasks that genuinely come next because of it, each under 10 words and starting with a verb. If nothing clearly follows, return an empty list. Do not repeat finished work or invent facts.\n\n${about(v)}`,
    done: (v, r) => ({ next: clean(r.next, v, 3).map(t => ({ id: uid().slice(0, 8), t })) }),
  },
  wLeads: {
    label: 'Finding leads', schema: S({ searches: list(2, 4) }),
    ask: v => `Write 2 to 4 web search queries that would most help someone do this task. Each should cover a different angle and be under 9 words.\n\n${about(v)}`,
    done: (v, r) => ({ leads: clean(r.searches, v, 4) }),
  },
  wMsg: {
    label: 'Writing a nudge', schema: S({ message: { type: 'string' } }),
    ask: v => `Write a short, friendly message to ${v.who || 'them'} checking in on this. Two sentences at most, casual, no subject line, no placeholders, no invented facts. The user is the sender.\n\n${about(v)}`,
    done: (v, r) => ({ msg: String(r.message || '').trim().slice(0, 600) }),
  },
  wSplit: {
    label: 'Splitting into tasks', schema: S({ tasks: list(1, 12) }),
    ask: v => `Pull every separate to-do out of this text. One short line each, starting with a verb. Keep any day, date or time words exactly as written. Do not add anything that isn't there.\n\n${v.title}\n${v.notes || ''}`,
    done: (v, r) => ({ next: clean(r.tasks, { title: '' }, 12).map(t => ({ id: uid().slice(0, 8), t })) }),
  },
};
export const KINDS = Object.keys(JOBS);
export const pending = () => [...items.values()].flatMap(i => i.v.del ? [] : KINDS.filter(k => i.v[k]).map(k => ({ i, k }))).sort((a, b) => a.i.v[a.k] - b.i.v[b.k]);

// ---------- engines ----------
const post = (path, body, ms) => fetch(ai.url + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms), targetAddressSpace: 'loopback' });
const size = id => +(id.match(/(\d+(?:\.\d+)?)\s*b(?![a-z])/i)?.[1] ?? 99);
/** Smallest model that is still dependable at following instructions. */
export const pick = ids => [...ids].filter(x => !/embed|whisper|rerank/i.test(x)).sort((a, b) => (size(a) < 1.5) - (size(b) < 1.5) || size(a) - size(b))[0];

let engine, idle;
async function browserEngine() {
  clearTimeout(idle); idle = setTimeout(() => { engine?.then(e => e.unload()).catch(() => {}); engine = null; }, 5 * 60e3); // give the memory back
  return engine ||= import('./vendor/web-llm.js').then(m => m.CreateMLCEngine(BROWSER_MODEL, { initProgressCallback: p => set({ progress: p.progress < 1 ? p.progress : null }) })).catch(e => { engine = null; throw e; });
}
async function ask(prompt, schema) {
  const messages = [{ role: 'system', content: 'You are a precise planning assistant inside a to-do app. Reply only with JSON matching the schema, in the language of the task.' }, { role: 'user', content: prompt }];
  let text;
  if (ai.mode === 'lmstudio') {
    const r = await post('/v1/chat/completions', { model: ai.model, messages, temperature: 0.3, max_tokens: 1200, ttl: 600, chat_template_kwargs: { enable_thinking: false }, response_format: { type: 'json_schema', json_schema: { name: 'out', strict: true, schema } } }, 120000);
    if (!r.ok) throw Object.assign(new Error((await r.text()).slice(0, 160)), { model: true });
    text = (await r.json()).choices[0].message.content;
  } else {
    const e = await browserEngine();
    const r = await e.chat.completions.create({ messages, temperature: 0.3, max_tokens: 700, extra_body: { enable_thinking: false }, response_format: { type: 'json_object', schema: JSON.stringify(schema) } });
    text = r.choices[0].message.content;
  }
  const m = String(text).replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
  if (!m) throw Object.assign(new Error('The model returned no usable answer'), { model: true });
  try { return JSON.parse(m[0]); } catch { throw Object.assign(new Error('The model returned broken JSON'), { model: true }); }
}

export async function connect(mode) {
  set({ note: '', busy: mode ? 'Connecting' : '', ready: false });
  try {
    if (mode === 'lmstudio') {
      const r = await post('/v1/models', null, 8000), ids = ((await r.json()).data || []).map(m => m.id).filter(x => !/embed/i.test(x));
      if (!ids.length) throw new Error('LM Studio is running but has no models. Download a small one first.');
      set({ models: ids, model: ids.includes(ai.model) ? ai.model : pick(ids) });
    } else if (mode === 'browser') {
      if (!navigator.gpu) throw new Error("This browser can't run a model itself. Use Chrome, or connect LM Studio.");
      ai.mode = mode; await browserEngine();
    }
    ai.mode = mode; local.set('ai', mode); local.set('aiModel', ai.model); local.set('aiUrl', ai.url);
    set({ ready: !!mode, busy: '', progress: null }); run();
    return true;
  } catch (e) {
    set({ busy: '', progress: null, note: e.name === 'TypeError' || e.name === 'TimeoutError' ? "Couldn't reach LM Studio. " + (globalThis.TACK ? 'Start its server and try again.' : 'Start its server with CORS on, and allow local network access if the browser asks.') : e.message });
    return false;
  }
}

// ---------- queue ----------
let running = false, later; const fails = {}, taken = {}, self = local.get('dev') || uid(); local.set('dev', self);
const name = ({ i, k }) => `${i.id}/${k}/${i.v[k]}`, free = () => pending().find(j => !(taken[name(j)] > Date.now()));
/** Ask the server whether another computer already has this job. Offline, just do it. */
async function claim(j) {
  const r = await api('job', { job: name(j), by: self }).then(r => r.ok ? r.json() : { mine: true }).catch(() => ({ mine: true })); if (r.mine) return true;
  taken[name(j)] = Date.now() + Math.min(r.wait, 18e4); clearTimeout(later); later = setTimeout(run, r.wait + 500); return false;
}
export async function run() {
  if (running || !ai.ready || !free()) return;
  running = true;
  // one window at a time, even with several open
  const go = async lock => {
    if (!lock) return;
    for (let j; ai.ready && (j = free());) {
      const { i, k } = j, job = JOBS[k], tag = i.id + k;
      if (!await claim(j)) continue; if (items.get(i.id).v[k] !== i.v[k]) continue; // answered meanwhile
      set({ busy: job.label });
      try {
        const out = await ask(job.ask(i.v), job.schema), v = items.get(i.id).v;
        put(i.id, { ...job.done(v, out), [k]: 0 });
      } catch (e) {
        if (!e.model && ai.mode === 'lmstudio') { set({ ready: false, note: 'LM Studio stopped answering. Requests will wait.' }); break; }
        if ((fails[tag] = (fails[tag] || 0) + 1) >= 2) { put(i.id, { [k]: 0 }); set({ note: `${job.label} didn't work: ${e.message}` }); }
      }
    }
  };
  try { await (navigator.locks ? navigator.locks.request('tack-ai', { ifAvailable: true }, go) : go(true)); } finally { running = false; set({ busy: '' }); }
}
export function start() {
  onChange(run);
  if (ai.mode === 'lmstudio') connect('lmstudio');
  else if (ai.mode === 'browser') set({ ready: true });
  setInterval(() => { if (ai.mode === 'lmstudio' && !ai.ready && document.visibilityState === 'visible') connect('lmstudio'); }, 60000);
}
/** Ask for a job; runs here if possible, otherwise waits for the Mac. */
export const want = (id, k) => { delete fails[id + k]; put(id, { [k]: Date.now() }); };
export const fromSuggestion = t => parse(t, Date.now(), settings().tz);
