// Runs inside the service worker, before the saved files are looked at.
// Opening the app always shows the newest version; the saved copy is for when there is no connection, or a very slow one.
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate' || e.request.method !== 'GET') return;
  e.stopImmediatePropagation();
  const saved = () => caches.match(new URL('index.html', self.registration.scope).href, { ignoreSearch: true });
  const net = fetch(e.request.url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r; });
  const late = new Promise((done) => setTimeout(done, 4000)).then(saved).then((r) => r ?? net);
  e.respondWith(Promise.race([net.catch(async (err) => (await saved()) ?? Promise.reject(err)), late]));
});
