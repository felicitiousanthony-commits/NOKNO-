self.addEventListener('install', e => {
  e.waitUntil(caches.open('nokno-v2').then(cache => cache.addAll(['/', '/app.js', '/logo.png'])));
});
self.addEventListener('fetch', e => {
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
self.addEventListener('push', e => {
  const data = e.data?.json() || { title: 'NOKNO', body: 'New activity' };
  e.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: '/logo.png' }));
});
