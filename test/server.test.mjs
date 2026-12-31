// Runs the real Worker locally, with a fake push service that decrypts what it receives.
import test, { before, after } from 'node:test'; import assert from 'node:assert/strict';
import { spawn } from 'node:child_process'; import http from 'node:http'; import crypto from 'node:crypto'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os';
const PORT = 8911, U = `http://127.0.0.1:${PORT}`, got = []; let proc, svc;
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
  svc = http.createServer((q, r) => { const c = []; q.on('data', x => c.push(x)).on('end', () => { got.push({ h: q.headers, m: decrypt(Buffer.concat(c)), at: Date.now() }); r.writeHead(q.url === '/gone' ? 410 : 201).end(); }); }).listen(8912);
  proc = spawn('npx', ['wrangler', 'dev', '--port', PORT, '--var', 'SYNC_KEY:k', '--var', 'TEST:1', '--persist-to', mkdtempSync(tmpdir() + '/tack-')], { stdio: 'pipe', detached: true });
  let log = ''; proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
  for (let i = 0; i < 120; i++) { try { if ((await api('sync')).ok) return; } catch {} await sleep(500); } throw new Error(log);
});
after(() => { svc.close(); process.kill(-proc.pid); });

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
