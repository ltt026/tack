// Runs inside the real app window during the GitHub build.
const out = [], ok = (n, c) => out.push((c ? 'OK   ' : 'FAIL ') + n), wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(150); } return false; };
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)], btn = t => $$('button').find(b => b.textContent.trim() === t);
const add = async v => { const el = $('.in input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); await wait(150); $('.add-bar').requestSubmit(); await wait(150); };
const s = await import('/store.js');
ok('starts on the link screen', !!$('.link'));
ok('links to the server', await s.link(key)); if (!await until(() => $('nav'))) { ok('app opens', false); return '\n' + out.join('\n') + '\n' + document.body.innerText; }
ok('app opens', true); await add('Review the slides today !!!'); await add('Call Sam in 30 min');
ok('task reaches the server', await until(async () => (await (await s.api('sync', { since: 0 })).json()).items.some(i => i.v.title === 'Review the slides')));
let poked = false; const ws = new WebSocket(TACK.server.replace('http', 'ws') + '/api/ws', ['tack', key]); ws.onmessage = () => { poked = true; }; await wait(1500);
s.put('live', { title: 'Live check', created: Date.now() }); ok('live updates arrive', await until(() => poked)); ws.close();
ok('status is synced', s.state.status === 'synced');
const a = await import('/ai.js'); ok('LM Studio reached without CORS', await a.connect('lmstudio')); ok('picks the small model', /4b/.test(a.ai.model));
a.want('live', 'wPlan'); ok('plan written by the model', await until(() => s.items.get('live').v.steps?.length > 1, 15000));
btn('Day')?.click(); ok('day view opens', await until(() => $('.tl')));
$('[aria-label=Settings]').click(); await wait(400); ok('settings fit the app', !btn('Use a built-in model') && document.body.innerText.includes('Open Tack when I log in')); $('.pane [aria-label=Close]')?.click();
location.hash = 'new'; ok('quick add focuses the box', await until(() => document.activeElement === $('.in input'), 3000));
await wait(6500); return '\n' + out.join('\n');
