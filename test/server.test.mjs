// Runs the real Worker locally, with a fake push service that decrypts what it receives.
import test, { before, after } from 'node:test'; import assert from 'node:assert/strict';
import { spawn } from 'node:child_process'; import http from 'node:http'; import crypto from 'node:crypto'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os';
import { fakeGoogle } from './fake-google.mjs';
let google, flaky = 0, busy = 0; const PORT = 8911, U = `http://127.0.0.1:${PORT}`, got = []; let proc, svc;
const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); const auth = crypto.randomBytes(16);
const api = (p, b, key = 'k') => fetch(U + '/api/' + p, { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: JSON.stringify(b || {}) });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const item = (id, v, t = Date.now()) => ({ id, v, t: Object.fromEntries(Object.keys(v).map(k => [k, t])) });
function decrypt(b) {
  const salt = b.subarray(0, 16), n = b[20], pub = b.subarray(21, 21 + n), ct = b.subarray(21 + n);
  const ikm = crypto.hkdfSync('sha256', ecdh.computeSecret(pub), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), pub]), 32);
  const k = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(ikm), salt, 'Content-Encoding: aes128gcm\0', 16)), iv = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(ikm), salt, 'Content-Encoding: nonce\0', 12));
  const d = crypto.createDecipheriv('aes-128-gcm', k, iv); d.setAuthTag(ct.subarray(-16));
  const p = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]); return JSON.parse(p.subarray(0, p.lastIndexOf(2)).toString());
}
before(async () => {
  google = fakeGoogle(8913);
  svc = http.createServer((q, r) => { const c = []; q.on('data', x => c.push(x)).on('end', () => { got.push({ url: q.url, h: q.headers, m: decrypt(Buffer.concat(c)), at: Date.now() }); if (q.url === '/hang') return; if (q.url === '/flaky' && !flaky++) return r.writeHead(503).end(); if (q.url === '/busy' && !busy++) return r.writeHead(429, { 'Retry-After': '1' }).end(); r.writeHead(/^\/gone/.test(q.url) ? 410 : 201).end(); }); }).listen(8912);
  proc = spawn('npx', ['wrangler', 'dev', '--port', PORT, '--var', 'SYNC_KEY:k', '--var', 'TEST:1', '--var', 'GOOGLE_ID:id.apps.googleusercontent.com', '--var', 'GOOGLE_SECRET:shh', '--var', 'GOOGLE_BASE:http://127.0.0.1:8913', '--persist-to', mkdtempSync(tmpdir() + '/tack-')], { stdio: 'pipe', detached: true });
  let log = ''; proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
  for (let i = 0; i < 120; i++) { try { if ((await api('sync')).ok) return; } catch {} await sleep(500); } throw new Error(log);
});
after(() => { svc.close(); google.server.close(); process.kill(-proc.pid); });

test('rejects a wrong key', async () => { assert.equal((await api('sync', {}, 'nope')).status, 401); assert.equal((await api('sync', {}, '')).status, 401); });
test('two devices editing different fields both win; socket wakes the other device', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/ws`, ['tack', 'k']); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const poke = new Promise(r => ws.onmessage = e => r(+e.data));
  const t = Date.now() - 1000;
  await api('sync', { changes: [item('a', { title: 'one', pri: 0 }, t)] }); assert.ok(await poke > 0); ws.close();
  await api('sync', { changes: [item('a', { title: 'one', pri: 3 }, t + 10)] }); await api('sync', { changes: [{ id: 'a', v: { title: 'two' }, t: { title: t + 5 } }] });
  const r = await (await api('sync', { since: 0 })).json(), a = r.items.find(i => i.id === 'a');
  assert.equal(a.v.pri, 3); assert.equal(a.v.title, 'one');
  assert.equal((await (await api('sync', { since: r.seq })).json()).items.length, 0);
});
test('pairing code works once, and locks after wrong guesses', async () => {
  let { code } = await (await api('pair')).json();
  assert.equal((await (await api('claim', { code: code.slice(0, 4) + '-' + code.slice(4).toLowerCase() }, '')).json()).key, 'k');
  assert.equal((await api('claim', { code }, '')).status, 403);
  ({ code } = await (await api('pair')).json()); for (let i = 0; i < 6; i++) await api('claim', { code: 'WRONG' }, '');
  assert.equal((await api('claim', { code }, '')).status, 403);
});
test('timed reminder arrives encrypted, once, and dead subscriptions are dropped', async () => {
  const keys = { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') };
  await api('push/sub', { endpoint: 'http://127.0.0.1:8912/ok', keys }); await api('push/sub', { endpoint: 'http://127.0.0.1:8912/gone', keys });
  // reminders have minute precision, so aim at the next minute boundary
  let at = Math.ceil((Date.now() + 2500) / 6e4) * 6e4; const d = new Date(at).toISOString();
  await api('sync', { changes: [item('settings', { tz: 'UTC', digest: '' }), item('r', { title: 'Call the bank', due: d.slice(0, 10), time: d.slice(11, 16), steps: [{ id: 1, t: 'find card', d: 0 }] }), item('done', { title: 'no', due: d.slice(0, 10), time: d.slice(11, 16), done: 1 })] });
  await sleep(at - Date.now() + 5000);
  const ok = got.filter(g => g.m.id === 'r'); assert.equal(ok.length, 2); // one per subscription
  assert.equal(ok[0].m.title, 'Call the bank'); assert.equal(ok[0].m.body, 'Start with: find card'); assert.ok(ok[0].at - at < 3000 && ok[0].at - at > -600, 'on time: ' + (ok[0].at - at));
  assert.equal(got.some(g => g.m.id === 'done'), false); assert.match(ok[0].h.authorization, /^vapid t=.+, k=.+/);
  got.length = 0; assert.deepEqual((await (await api('push/test')).json()).codes, [201]);
});
test('daily digest fires with overdue, today and people to chase', async () => {
  got.length = 0; const at = Math.ceil((Date.now() + 2500) / 6e4) * 6e4, d = new Date(at).toISOString(), day = d.slice(0, 10);
  await api('sync', { changes: [item('x', { title: 'Essay', due: day }), item('y', { title: 'Contract', who: 'Priya', chase: day }), item('settings', { digest: d.slice(11, 16) })] });
  await sleep(at - Date.now() + 4000);
  const g = got.filter(g => g.m.id === ''); assert.equal(g.length, 1); assert.match(g[0].m.title, /to chase/); assert.match(g[0].m.body, /Nudge Priya/);
});
test('Siri endpoint parses in the saved time zone', async () => {
  await api('sync', { changes: [item('settings', { tz: 'Asia/Bangkok' })] });
  const r = await (await api('add', { text: 'call mom tomorrow 5pm #family' })).json(); assert.match(r.said, /^Added call mom, \d{4}-\d\d-\d\d at 17:00$/);
});

const boardApi = (id, token) => (p, b) => fetch(`${U}/api/b/${id}/${p}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(b || {}) });
const newBoard = async () => { const { id, token } = await (await api('boards', { do: 'new', name: 'Trip', tz: 'UTC' })).json(); return { id, token, call: boardApi(id, token) }; };
test('boards: separate from the private list, and from each other', async () => {
  await api('sync', { changes: [item('secret', { title: 'private thing' })] });
  const a = await newBoard(), b = await newBoard();
  await a.call('sync', { changes: [item('t1', { title: 'buy cups', to: 'Leo' })] });
  const seen = await (await a.call('sync', { since: 0 })).text(); assert.match(seen, /buy cups/); assert.doesNotMatch(seen, /private thing/);
  assert.doesNotMatch(await (await b.call('sync', { since: 0 })).text(), /buy cups/); assert.doesNotMatch(await (await api('sync', { since: 0 })).text(), /buy cups/);
  assert.equal((await api('sync', {}, a.token)).status, 401); assert.equal((await api('boards', { do: 'delete', id: a.id }, a.token)).status, 401);
  assert.equal((await boardApi(b.id, a.token)('sync')).status, 401); assert.equal((await boardApi(a.id, a.token.replace('.1.', '.2.'))('sync')).status, 401);
  assert.equal((await a.call('pair')).status, 404); assert.equal((await a.call('add', { text: 'x' })).status, 404);
});
test('boards: bad data is dropped, not stored', async () => {
  const a = await newBoard(), t = Date.now();
  await a.call('sync', { changes: [item('x', { title: 'ok', due: '2027-13-45', time: '99:99', links: [{ u: 'javascript:alert(1)' }], evil: 1, pri: 9 }), item('bad id!', { title: 'no' }), item('board', { tz: 'Not/AZone' }, t + 5)] });
  const { items } = await (await a.call('sync', { since: 0 })).json(); assert.deepEqual(items.find(i => i.id === 'x').v, { title: 'ok' }); assert.equal(items.length, 2); assert.equal(items.find(i => i.id === 'board').v.tz, 'UTC');
  assert.equal((await a.call('sync', { changes: [item('y', { title: 'still works', due: '2030-01-01', time: '10:00' })] })).status, 200);
});
test('boards: a new link turns the old one off, deleting turns it off for good', async () => {
  const a = await newBoard(), { token } = await (await api('boards', { do: 'relink', id: a.id })).json();
  assert.equal((await a.call('sync')).status, 403); assert.equal((await boardApi(a.id, token)('sync')).status, 200);
  await api('boards', { do: 'delete', id: a.id }); assert.equal((await boardApi(a.id, token)('sync')).status, 403); assert.equal((await api('boards', { do: 'relink', id: a.id })).status, 404);
});
test('boards: only the person assigned is reminded', async () => {
  const a = await newBoard(), keys = { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') };
  await a.call('push/sub', { endpoint: 'http://127.0.0.1:8912/ok?leo', keys, who: 'leo' }); await a.call('push/sub', { endpoint: 'http://127.0.0.1:8912/ok?ana', keys, who: 'Ana' });
  got.length = 0; const at = Math.ceil((Date.now() + 2500) / 6e4) * 6e4, d = new Date(at).toISOString();
  await a.call('sync', { changes: [item('t1', { title: 'Bring ice', to: 'Leo', due: d.slice(0, 10), time: d.slice(11, 16) }), item('t2', { title: 'Nobody has this', due: d.slice(0, 10), time: d.slice(11, 16) })] });
  await sleep(at - Date.now() + 4000); const g = got.filter(x => x.m.url); assert.equal(g.length, 1); assert.deepEqual([g[0].m.title, g[0].m.url, g[0].m.body], ['Bring ice', '/board?b=' + a.id, 'From Trip']);
});
test('a task that is too long is refused out loud', async () => {
  const r = await (await api('sync', { changes: [item('huge', { title: 'h', notes: 'x'.repeat(210000) }), item('small', { title: 's' })] })).json();
  assert.deepEqual(r.rejected, ['huge']); assert.ok(r.items.some(i => i.id === 'small'));
});

/** Follows the redirects a browser would, keeping its cookies. */
async function browse(start, jar = {}) {
  const take = r => { for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); v ? jar[k] = c.split(';')[0].slice(k.length + 1) : delete jar[k]; } }, head = () => ({ Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') });
  const r0 = await start(head()); take(r0); const { url } = await r0.json(); const g = await fetch(url, { redirect: 'manual' }), back = g.headers.get('location'), r = await fetch(back, { redirect: 'manual', headers: head() }); take(r); return { jar, back, to: r.headers.get('location'), head };
}
const signIn = (b, user, jar) => { google.user = user; return browse(h => fetch(`${U}/api/b/${b.id}/signin`, { method: 'POST', headers: { ...h, Authorization: 'Bearer ' + b.link } }), jar); };
const as = (b, w) => (p, body) => fetch(`${U}/api/b/${b.id}/${p}`, { method: 'POST', headers: { ...w.head(), Authorization: 'Bearer ' + b.link }, body: JSON.stringify(body || {}) });
const locked = async () => { const { id, token } = await (await api('boards', { do: 'new', name: 'Club', tz: 'UTC', signin: true })).json(); return { id, token, link: token.split('.').slice(0, 3).join('.'), owner: boardApi(id, token) }; };

test('sign-in boards: the link alone is not enough, and names cannot be faked', async () => {
  const b = await locked(); const no = await boardApi(b.id, b.link)('sync'); assert.equal(no.status, 401); assert.equal((await no.json()).code, 'signin');
  assert.equal((await b.owner('sync', { me: 'Leo Park' })).status, 200); // the owner's devices don't sign in
  const ana = await signIn(b, 'ana'); assert.match(ana.to, /signin=ok/);
  const r = await (await as(b, ana)('sync', { changes: [item('t', { title: 'x', by: 'Leo Park', doneBy: 'Leo Park' })] })).json(); assert.equal(r.me, 'Ana Ruiz'); assert.deepEqual([r.items.find(i => i.id === 't').v.by, r.items.find(i => i.id === 't').v.doneBy], ['Ana Ruiz', 'Ana Ruiz']);
  const leo = await signIn(b, 'leo'); assert.equal((await (await as(b, leo)('sync')).json()).me, 'Leo Park 2'); // the owner is already Leo Park
  const l2 = await signIn(b, 'leo2'), r2 = await (await as(b, l2)('sync', { changes: [item('t', { by: 'Leo Park 3' })] })).json(); assert.equal(r2.me, 'Leo Park 3'); assert.equal(r2.items.find(i => i.id === 't').v.by, 'Ana Ruiz');
  await as(b, leo)('sync', { changes: [item('board', { signin: 0 })] }); assert.equal((await boardApi(b.id, b.link)('sync')).status, 401); // guests can't switch it off
});
test('sign-in boards: one person can be removed and let back in', async () => {
  const b = await locked(), ana = await signIn(b, 'ana'), leo = await signIn(b, 'leo'), A = as(b, ana), L = as(b, leo); await A('sync'); await L('sync');
  const { people } = await (await api('boards', { do: 'people', id: b.id })).json(); assert.deepEqual(people.map(p => p.email), ['ana@example.com', 'leo@example.com']);
  assert.equal((await api('boards', { do: 'people', id: b.id }, b.link)).status, 401); assert.doesNotMatch(await (await L('sync', { since: 0 })).text(), /@example/); // emails are for the owner only
  await api('boards', { do: 'person', id: b.id, sub: 's-ana', out: true }); const r = await A('sync'); assert.equal(r.status, 403); assert.equal((await r.json()).code, 'removed'); assert.equal((await L('sync')).status, 200);
  await api('boards', { do: 'person', id: b.id, sub: 's-ana', out: false }); assert.equal((await A('sync')).status, 200);
});
test('sign-in: forged, replayed and borrowed replies are refused', async () => {
  const b = await locked(), w = await signIn(b, 'ana');
  assert.match((await fetch(w.back, { redirect: 'manual' })).headers.get('location'), /=expired/); // someone else's browser
  assert.match((await fetch(U + '/api/google/callback?code=x&state=abc.def', { redirect: 'manual' })).headers.get('location'), /=expired/);
  const [p, m] = w.jar.tack_who.split('.'), forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), sub: 's-leo', name: 'Leo Park' })).toString('base64url');
  assert.equal((await as(b, { head: () => ({ Cookie: `tack_who=${forged}.${m}` }) })('sync')).status, 401);
  assert.match((await signIn(b, 'none')).to, /signin=declined/);
  assert.equal((await boardApi(b.id, b.link + '.' + '0'.repeat(40))('sync')).status, 401); // made-up owner part
});
test('calendar: connect, read, survive a lost permission, disconnect', async () => {
  const start = h => fetch(U + '/api/google/start', { method: 'POST', headers: { ...h, Authorization: 'Bearer k' } }), day = async f => (await api('calendar', { from: new Date().toISOString().slice(0, 10), fresh: f })).json();
  assert.equal((await api('google/start', {}, 'nope')).status, 401); assert.deepEqual((await day()).connected, false);
  google.user = 'maya'; google.partial = true; assert.equal((await browse(start)).to, '/#cal=partial'); google.partial = false; assert.equal((await browse(start)).to, '/#cal=ok');
  await api('sync', { changes: [item('settings', { tz: 'UTC' })] }); const d = await day(true); assert.equal(d.email, 'maya@example.com');
  assert.deepEqual(d.events.map(e => e.title), ['Moving day', 'Study group', 'Team sync']); // no declined, no duplicate
  assert.doesNotMatch(JSON.stringify(d) + await (await api('sync', { since: 0 })).text(), /"ref"/); // the permission never leaves the server
  const n = google.calls.length; await day(); assert.equal(google.calls.length, n); // cached
  google.lost = true; await api('google/disconnect'); google.lost = false; assert.equal(google.revoked, 1); assert.equal((await day(true)).connected, false);
  await browse(start); google.lost = true; const gone = await day(true); assert.deepEqual([gone.connected, gone.lost], [false, true]); google.lost = false;
});

test('reminders: a stuck service holds nobody up, and brief failures are retried', async () => {
  const keys = { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') }, sub = u => api('push/sub', { endpoint: 'http://127.0.0.1:8912' + u, keys }); for (const u of ['/hang', '/flaky', '/busy']) await sub(u);
  got.length = 0; const at = Math.ceil((Date.now() + 2500) / 6e4) * 6e4, when = k => { const d = new Date(at + k * 6e4).toISOString(); return { due: d.slice(0, 10), time: d.slice(11, 16) }; };
  await api('sync', { changes: [item('settings', { tz: 'UTC', digest: '' }), item('one', { title: 'One', ...when(0) }), item('two', { title: 'Two', ...when(0) }), item('next', { title: 'Next', ...when(1) })] });
  const seen = (u, id) => got.filter(g => g.url === u && g.m.id === id); await sleep(at - Date.now() + 5000); assert.ok(seen('/ok', 'one').length && seen('/ok', 'two').length, 'healthy device is on time');
  await sleep(at + 64000 - Date.now()); const n = seen('/ok', 'next')[0]; assert.ok(n && n.at - at - 6e4 < 3000, 'next reminder is on time too');
  for (const u of ['/flaky', '/busy']) for (const id of ['one', 'two']) assert.ok(seen(u, id).length >= 1, `${u} ${id} arrived after a retry`);
  await api('push/unsub', { endpoint: 'http://127.0.0.1:8912/hang' });
});
test('an expired subscription is refused, so the device signs up again', async () => {
  const keys = { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') }, endpoint = 'http://127.0.0.1:8912/gone2';
  assert.equal((await api('push/sub', { endpoint, keys })).status, 200); await api('push/test'); const r = await api('push/sub', { endpoint, keys }); assert.equal(r.status, 410); assert.equal((await r.json()).code, 'gone');
});
test('AI jobs: one computer at a time', async () => {
  const go = (job, by) => api('job', { job, by }).then(r => r.json()); assert.equal((await go('t/wPlan/1', 'mac')).mine, true); const b = await go('t/wPlan/1', 'chrome'); assert.equal(b.mine, false); assert.ok(b.wait > 1e5); assert.equal((await go('t/wPlan/1', 'mac')).mine, true); assert.equal((await go('t/wPlan/2', 'chrome')).mine, true);
});
test('timestamps from the future are brought back, also inside steps', async () => {
  const f = Date.now() + 864e5; await api('sync', { changes: [{ id: 'fut', v: { title: 'a', steps: [{ id: 's', t: 's', d: 0, u: f }] }, t: { title: f, steps: f } }] });
  const i = (await (await api('sync', { since: 0 })).json()).items.find(i => i.id === 'fut'); assert.ok(i.t.title <= Date.now() && i.v.steps[0].u <= Date.now());
});
