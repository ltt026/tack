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
