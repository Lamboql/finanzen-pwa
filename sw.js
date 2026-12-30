// Service Worker: Oberfläche offline verfügbar machen.
// Bei Änderungen an den Dateien die VERSION erhöhen, damit alte Caches entfernt werden.
const VERSION = 'finanzen-v24';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './js/app.js',
  './js/parse.js',
  './js/config.js',
  './js/verlauf.js',
  './js/einstellungen.js',
  './js/einstellungen-ansicht.js',
  './js/ziel.js',
  './js/abgleich.js',
  './js/prognose.js',
  './js/kontrolle.js',
  './js/demo.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Netzwerk zuerst, Cache als Fallback. Anfragen an Google (Sheet) werden nie abgefangen.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    // Beim Server nachfragen, damit nicht alte und neue Dateien gemischt aus dem HTTP-Cache kommen.
    fetch(event.request, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request)),
  );
});
