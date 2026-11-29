// Service worker de Zilonix (28-nov): recibe las notificaciones de venta
// nueva aunque la app esté cerrada y las muestra. Si la app está abierta,
// además le avisa para que suene el «caching» (los navegadores no dejan
// poner un sonido propio a la notificación: suena el tono del celular).
// Sin caché ni interceptar pedidos: solo notificaciones.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (evento) => evento.waitUntil(self.clients.claim()));

self.addEventListener("push", (evento) => {
  let datos = {};
  try {
    datos = evento.data ? evento.data.json() : {};
  } catch (_) {
    datos = {};
  }
  const titulo = typeof datos.titulo === "string" ? datos.titulo : "Zilonix";
  const url = typeof datos.url === "string" && datos.url.startsWith("/") ? datos.url : "/panel";
  evento.waitUntil(
    (async () => {
      const tag = typeof datos.tag === "string" ? datos.tag : null;
      // renotify sin tag lanza TypeError en Chrome: solo va con tag.
      await self.registration.showNotification(titulo, {
        body: typeof datos.cuerpo === "string" ? datos.cuerpo : "",
        icon: "/iconos/icono-192.png",
        badge: "/iconos/insignia-96.png",
        data: { url },
        vibrate: [120, 60, 120],
        ...(tag ? { tag, renotify: true } : {}),
      });
      const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const ventana of ventanas) ventana.postMessage({ tipo: datos.tipo === "venta_nueva" ? "venta_nueva" : "aviso" });
    })()
  );
});

self.addEventListener("notificationclick", (evento) => {
  evento.notification.close();
  const url = (evento.notification.data && evento.notification.data.url) || "/panel";
  evento.waitUntil(
    (async () => {
      const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const ventana of ventanas) {
        if ("focus" in ventana) {
          await ventana.focus();
          if ("navigate" in ventana) await ventana.navigate(url);
          return;
        }
      }
      await self.clients.openWindow(url);
    })()
  );
});
