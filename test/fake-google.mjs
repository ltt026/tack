// A stand-in for Google's sign-in and Calendar, for tests. Set g.user to choose who signs in.
import http from 'node:http';
export function fakeGoogle(port) {
  const g = { user: 'ana', partial: false, lost: false, revoked: 0, calls: [] }, codes = {}, b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const names = { ana: 'Ana Ruiz', leo: 'Leo Park', leo2: 'Leo Park', maya: 'Maya Lin' };
  const base = Math.floor(Date.now() / 6e4) * 6e4, soon = min => new Date(base + min * 6e4).toISOString();
  g.server = http.createServer((q, r) => {
    let b = ''; q.on('data', d => b += d).on('end', () => {
      const u = new URL(q.url, 'http://x'), send = (o, s = 200) => r.writeHead(s, { 'Content-Type': 'application/json' }).end(JSON.stringify(o)), f = new URLSearchParams(b); g.calls.push(u.pathname);
      if (u.pathname === '/o/oauth2/v2/auth') { const p = u.searchParams, c = 'c' + Math.random(), back = new URL(p.get('redirect_uri')); codes[c] = { user: g.user, scope: p.get('scope'), offline: p.get('access_type') === 'offline' }; back.searchParams.set('state', p.get('state')); if (g.user === 'none') back.searchParams.set('error', 'access_denied'); else back.searchParams.set('code', c); return r.writeHead(302, { Location: back.href }).end(); }
      if (u.pathname === '/token') {
        if (f.get('client_secret') !== 'shh') return send({ error: 'invalid_client' }, 401);
        if (f.get('grant_type') === 'refresh_token') return g.lost ? send({ error: 'invalid_grant' }, 400) : send({ access_token: 'acc', expires_in: 3600 });
        const c = codes[f.get('code')]; if (!c) return send({ error: 'invalid_grant' }, 400); delete codes[f.get('code')];
        return send({ access_token: 'acc', expires_in: 3600, scope: g.partial ? 'openid email' : c.scope, ...(c.offline ? { refresh_token: 'ref' } : {}), id_token: `h.${b64({ aud: 'id.apps.googleusercontent.com', iss: 'https://accounts.google.com', sub: 's-' + c.user, email: c.user + '@example.com', name: names[c.user] })}.s` });
      }
      if (u.pathname === '/revoke') { g.revoked++; return send({}); }
      if (q.headers.authorization !== 'Bearer acc') return send({}, 401);
      if (u.pathname.endsWith('/calendarList')) return send({ items: [{ id: 'me@x', primary: true, selected: true }, { id: 'class#1', selected: true }, { id: 'hidden' }] });
      if (u.pathname.includes('me%40x')) return send({ items: [{ iCalUID: '1', summary: 'Team sync', start: { dateTime: soon(30) }, end: { dateTime: soon(60) }, location: 'Room 4', htmlLink: 'https://calendar.google.com/x' }, { iCalUID: '2', summary: 'Said no', start: { dateTime: soon(40) }, end: { dateTime: soon(50) }, attendees: [{ self: true, responseStatus: 'declined' }] }, { iCalUID: '3', summary: 'Moving day', start: { date: new Date(Date.now() - 864e5).toISOString().slice(0, 10) }, end: { date: new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10) } }] });
      if (u.pathname.includes('class%231')) return send({ items: [{ iCalUID: '1', summary: 'Team sync', start: { dateTime: soon(30) }, end: { dateTime: soon(60) } }, { iCalUID: '4', summary: 'Study group', start: { dateTime: soon(-20) }, end: { dateTime: soon(20) } }] });
      send({}, 404);
    });
  }).listen(port); return g;
}
