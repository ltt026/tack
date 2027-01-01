const V = 'tack-5', SHELL = ['/', '/style.css', '/app.js', '/core.js', '/store.js', '/sync.js', '/parts.js', '/boards.js', '/calendar.js', '/plan.js', '/day.js', '/ai.js', '/board', '/board.js', '/vendor/ui.js', '/manifest.webmanifest', '/icons/180.png'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('tack-') && x !== V).map(x => caches.delete(x)))).then(() => clients.claim())));
addEventListener('fetch', e => { // instant from cache, refreshed in the background
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? (/^\/board/.test(u.pathname) ? '/board' : '/') : u.pathname;
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(key), net = fetch(e.request).then(r => { if (r.ok) c.put(key, r.clone()); return r; });
    if (!hit) return net;
    e.waitUntil(net.catch(() => {})); return hit;
  }));
});
addEventListener('push', e => {
  const p = e.data?.json() || { title: 'Tack' };
  e.waitUntil(Promise.all([registration.showNotification(p.title, { body: p.body, tag: p.id || 'digest', renotify: true, icon: '/icons/192.png', data: { id: p.id, url: p.url } }), p.n === undefined ? 0 : p.n ? navigator.setAppBadge?.(p.n) : navigator.clearAppBadge?.()]));
});
addEventListener('notificationclick', e => {
  e.notification.close(); const { id = '', url } = e.notification.data || {};
  e.waitUntil(clients.matchAll({ type: 'window' }).then(async w => { if (!w[0]) return clients.openWindow(url || '/#t=' + id); await w[0].focus(); w[0].postMessage({ open: id, url }); }));
});
