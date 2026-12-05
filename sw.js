// Notifications de l'espace perso Chez Mimi nails (aucune mise en cache des pages).
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Chez Mimi nails", {
    body: d.body || "", icon: "/icon-192.png", badge: "/mimi-icone-32.png", tag: d.tag || "chezmimi",
    data: { url: d.url || "/espace-2ny389nhapcgkal4t79r" }
  }));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || "/espace-2ny389nhapcgkal4t79r";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if (list[i].url.indexOf("/espace-") >= 0 && "focus" in list[i]) { list[i].navigate(url); return list[i].focus(); }
    return self.clients.openWindow(url);
  }));
});
