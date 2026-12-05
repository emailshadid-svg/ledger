// Offline support: keeps the app's own files on the device. Never touches your data or Microsoft requests.
const VERSION = "ledger-0.13.5";
const FILES = [
  "./", "index.html", "manifest.webmanifest", "css/app.css",
  "js/main.js", "js/actions.js", "js/util.js", "js/crypto.js", "js/idb.js", "js/auth.js", "js/remote.js",
  "js/data.js", "js/session.js", "js/ui.js",
  "js/views/home.js", "js/views/txns.js", "js/views/accounts.js", "js/views/settings.js", "js/views/stocks.js", "js/views/budgets.js", "js/views/loans.js", "js/views/zakah.js", "js/views/reports.js", "js/views/recurring.js", "js/views/networth.js", "js/views/import.js", "js/views/xlimport.js", "js/views/tradeimport.js", "js/importer.js",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png"
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // Microsoft sign-in and OneDrive go straight to the network
  if (e.request.mode === "navigate") {
    // The sign-in reply arrives as ?code=…; always serve the app page.
    e.respondWith(fetch(e.request).catch(() => caches.match("index.html")));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
