// TaxiDesk driver app: shows job alerts pushed by the server, and opens the app when one is tapped.
// It only handles alerts; it doesn't cache pages, so the app is always the latest version.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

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
