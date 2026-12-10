// TaxiCode / TaxiDesk driver app: shows job alerts pushed by the server, and opens the app when one is tapped.
// Pages always come fresh from the network, so the app is always the latest version. Only when there's no signal at
// all does it show a small "No signal" page (kept here), so the installed app never opens to a browser error.
const OFFLINE = "driver-offline-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(OFFLINE).then((c) => c.addAll(["driver-offline.html", "driver-icon-192.png"])).catch(() => {})); });
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== OFFLINE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;                       // everything else goes straight to the network
  e.respondWith(fetch(e.request).catch(async () => (await caches.match("driver-offline.html")) ?? Response.error()));
});

self.addEventListener("push", (e) => {
  let a = {};
  try { a = e.data ? e.data.json() : {}; } catch { a = { title: "TaxiDesk", body: e.data?.text() ?? "" }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(a.title || "TaxiDesk", {
      body: a.body || "", tag: a.tag, renotify: !!a.tag, requireInteraction: !!a.urgent,
      icon: "driver-icon-192.png", badge: "driver-icon-192.png", vibrate: [300, 120, 300, 120, 300],
    });
    for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage("refresh");
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const app = open.find((c) => c.url.includes("driver-app.html"));
    if (app) { app.postMessage("refresh"); return app.focus(); }
    return self.clients.openWindow("driver-app.html");
  })());
});
