// The phone page's service worker (Phase 7, D3): it keeps the page's own files so the installed app opens, and says it cannot reach the
// machine, when the machine is off. Nothing else is kept: messages, tasks and proposals always come from the host.
"use strict";
const CACHE = "ikt-shell-1";
const SHELL = ["/", "/app.js", "/app.css", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // the host's data (/v1/*, /pair) goes to the network as it is, never through the cache
  if (e.request.method !== "GET" || url.origin !== self.location.origin || !SHELL.includes(url.pathname)) return;
  e.respondWith(
    (async () => {
      // the network first, so a host that was updated serves its new page; the kept copy when the host is off or answers an error
      // (behind `tailscale serve` a stopped host is likely an HTTP error, not a failed connection)
      const kept = () => caches.match(url.pathname);
      try {
        const r = await fetch(e.request);
        if (r.ok) {
          const c = await caches.open(CACHE);
          await c.put(url.pathname, r.clone());
          return r;
        }
        return (await kept()) ?? r;
      } catch (err) {
        const hit = await kept();
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});
