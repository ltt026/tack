import test from 'node:test'; import assert from 'node:assert/strict';
import * as C from '../public/core.js';
const tz = 'Asia/Bangkok', now = Date.parse('2026-12-30T23:14:00+07:00'); // a Wednesday
const p = (s, k) => C.parse(s, now, tz, k);
const cases = [
  ['call mom tomorrow 5pm #family !!', { title: 'call mom', due: '2026-12-31', time: '17:00', list: 'family', pri: 2 }],
  ['SAT prep notes', { title: 'SAT prep notes' }],
  ['study for SAT sat', { title: 'study for SAT', due: '2027-01-02' }],
  ['sun hat for trip', { title: 'sun hat for trip' }],
  ['gym every monday 7am', { title: 'gym', rep: 'w1', due: '2027-01-04', time: '07:00' }],
  ['standup every weekday at 9:30', { title: 'standup', rep: 'wd', due: '2026-12-31', time: '09:30' }],
  ['stretch every day', { title: 'stretch', rep: 'd1', due: '2026-12-30' }],
  ['water plants every 3 days', { title: 'water plants', rep: 'd3', due: '2026-12-30' }],
  ['check oven in 20 min', { title: 'check oven', due: '2026-12-30', time: '23:34' }],
  ['check build in 2 hours', { title: 'check build', due: '2026-12-31', time: '01:14' }],
  ['pay rent jan 5', { title: 'pay rent', due: '2027-01-05' }],
  ['pay rent 5 january', { title: 'pay rent', due: '2027-01-05' }],
  ['grant essay due march 1 2027', { title: 'grant essay', due: '2027-03-01' }],
  ['I may go to the march', { title: 'I may go to the march' }],
  ['send contract @Priya friday', { title: 'send contract', who: 'Priya', chase: '2027-01-01' }],
  ['ref letter @Prof_Lee', { title: 'ref letter', who: 'Prof Lee', chase: '2027-01-02' }],
  ['email bob@x.com re: lease', { title: 'email bob@x.com re: lease' }],
  ['dinner at 7', { title: 'dinner', due: '2026-12-31', time: '19:00' }],
  ['read chapters 3 to 5', { title: 'read chapters 3 to 5' }],
  ['watch "next friday" tonight', { title: 'watch next friday', due: '2026-12-30', time: '20:00' }],
  ['read https://a.com/x?y=1 tomorrow', { title: 'read', due: '2026-12-31', links: [{ u: 'https://a.com/x?y=1' }] }],
  ['https://a.com/x', { title: 'a.com/x', links: [{ u: 'https://a.com/x' }] }],
  ['tomorrow', { title: 'tomorrow', due: '2026-12-31' }],
  ['renew visa 2027-02-10', { title: 'renew visa', due: '2027-02-10' }],
  ['take pills 8am nag me', { title: 'take pills', due: '2026-12-31', time: '08:00', nag: 1 }],
  ['call dentist next week', { title: 'call dentist', due: '2027-01-04' }],
  ['meet Al next friday', { title: 'meet Al', due: '2027-01-08' }],
];
for (const [s, want] of cases) test(s, () => assert.deepEqual(p(s), want));
test('skip keeps text', () => assert.equal(p('plan next friday', ['due']).title, 'plan next friday'));
test('timezone round trip, incl. DST', () => {
  assert.equal(C.epochOf('2026-12-31', '17:00', tz), Date.parse('2026-12-31T17:00+07:00'));
  assert.equal(C.epochOf('2027-07-01', '17:00', 'America/Chicago'), Date.parse('2027-07-01T17:00-05:00'));
  assert.equal(C.epochOf('2027-01-15', '17:00', 'America/Chicago'), Date.parse('2027-01-15T17:00-06:00'));
});
test('repeats', () => {
  assert.equal(C.nextDate('m1', '2027-01-31', '2027-01-31'), '2027-02-28');
  assert.equal(C.nextDate('m1', '2027-01-31', '2027-03-01'), '2027-03-31');
  assert.equal(C.nextDate('wd', '2027-01-01', '2027-01-01'), '2027-01-04');
  assert.equal(C.nextDate('d1', '2026-12-01', '2026-12-30'), '2026-12-31');
});
test('merge: per field, order independent', () => {
  const a = { id: '1', v: { title: 'a', pri: 1 }, t: { title: 5, pri: 9 } }, b = { id: '1', v: { title: 'b', pri: 2, due: 'x' }, t: { title: 7, pri: 3, due: 1 } };
  assert.deepEqual(C.merge(a, b).v, { title: 'b', pri: 1, due: 'x' }); assert.deepEqual(C.merge(b, a).v, { title: 'b', pri: 1, due: 'x' });
});

const none = t => [t, { title: t }];
for (const [t, want] of [none('write weekly report'), none('prep daily standup notes'), none('email tuesday newsletter'), none('buy hat for the sun'), none('pay rent feb 30'), none('SAT prep'),
  ['write report weekly', { title: 'write report', rep: 'w1', due: '2026-12-30' }], ['take pills daily 8am', { title: 'take pills', rep: 'd1', due: '2026-12-31', time: '08:00' }],
  ['call mom friday about rent', { title: 'call mom about rent', due: '2027-01-01' }], ['friday call mom', { title: 'call mom', due: '2027-01-01' }], ['fri 5pm call mom', { title: 'call mom', due: '2027-01-01', time: '17:00' }],
  ['lunch w/ Al fri 12:30', { title: 'lunch w/ Al', due: '2027-01-01', time: '12:30' }], ['leap day feb 29', { title: 'leap day', due: '2028-02-29' }], ['SAT prep 5pm', { title: 'SAT prep', due: '2026-12-31', time: '17:00' }]]) test('words, not dates: ' + t, () => assert.deepEqual(p(t), want));
test('on a board, @name assigns and keeps the date', () => assert.deepEqual(C.parse('buy cups @Leo friday', now, tz, [], true), { title: 'buy cups', to: 'Leo', due: '2027-01-01' }));
test('monthly on the 31st comes back to the 31st', () => {
  let v = { rep: 'm1', due: '2027-01-31' }; const seen = [];
  for (let i = 0; i < 4; i++) { const r = C.roll(v, v.due); v = { ...v, ...r }; seen.push(r.due); }
  assert.deepEqual(seen, ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  assert.equal(C.roll({ rep: 'm1', due: '2027-02-14', day: 31 }, '2027-02-14').due, '2027-03-14'); // moved by hand
  assert.equal(C.roll({ rep: 'm1', due: '2027-01-15' }, '2027-01-15').due, '2027-02-15');
});
test('a repeat moves its nudge date', () => {
  assert.equal(C.roll({ rep: 'w1', due: '2027-01-08', chase: '2027-01-06' }, '2027-01-08').chase, '2027-01-13');
  assert.equal(C.roll({ rep: 'w1', due: '2027-01-08', chase: '2020-01-01' }, '2027-01-08').chase, '2027-01-15');
  const r = C.roll({ rep: 'w1', chase: '2027-01-08' }, '2027-01-08'); assert.deepEqual([r.due, r.chase], ['', '2027-01-15']);
});
test('a reminder set too late falls back to the due time', () => {
  const s = { tz: 'UTC', digest: '08:00' }, n = Date.parse('2027-01-10T12:00Z'), v = { title: 'x', due: '2027-01-10', time: '14:00', rem: 1440 };
  assert.equal(C.nextAlert(v, s, 0, n), Date.parse('2027-01-10T14:00Z')); assert.equal(C.nextAlert(v, s, Date.parse('2027-01-09T14:00Z') + 500, n), null);
  assert.equal(C.nextAlert({ ...v, due: 'garbage' }, s, 0, n), null);
});
test('ticking, adding and removing steps on two devices keeps every change', () => {
  const mk = (old, l, t) => ({ id: 'x', v: { steps: C.stampSteps(old, l, t) }, t: { steps: t } }), S0 = [{ id: 'a', t: 'a', d: 0 }, { id: 'b', t: 'b', d: 0 }, { id: 'c', t: 'c', d: 0 }];
  const base = { id: 'x', v: { steps: S0 }, t: { steps: 1 } };
  const one = C.merge(base, mk(S0, [{ ...S0[0], d: 1 }, S0[1]], 5)), two = C.merge(base, mk(S0, [S0[0], { ...S0[1], d: 1 }, S0[2], { id: 'n', t: 'new', d: 0 }], 6));
  for (const m of [C.merge(one, two), C.merge(two, one)]) assert.deepEqual(C.steps(m.v).map(s => s.id + s.d).sort(), ['a1', 'b1', 'n0']);
});
test('early alert, then repeats from the due time, with the day spelled out', () => {
  const s = { tz: 'UTC', digest: '' }, v = { title: 'x', due: '2027-01-11', time: '17:00', rem: 1440, nag: 1 }, at = C.alertTimes(v, s).map(t => new Date(t).toISOString().slice(5, 16));
  assert.deepEqual(at, ['01-10T17:00', '01-11T17:00', '01-11T17:15', '01-11T17:30', '01-11T18:00', '01-11T19:00']);
  assert.equal(C.alertTimes({ ...v, rem: 0 }, s).length, 5);
  assert.equal(C.dueText(v, Date.parse('2027-01-10T17:00Z'), 'UTC'), 'Due tomorrow 17:00'); assert.equal(C.dueText(v, Date.parse('2027-01-11T16:00Z'), 'UTC'), 'Due 17:00'); assert.equal(C.dueText(v, Date.parse('2027-01-01T16:00Z'), 'UTC'), 'Due 11 Jan 17:00');
});
