"use client";

import { useEffect } from "react";
import { tocarCaching } from "./sonidoCaching";

// Va en el layout del panel (28-nov): con la app abierta, cuando el service
// worker recibe una venta nueva avisa a la página y suena el «caching». Si
// la persona ya activó las notificaciones, también deja el service worker
// registrado y al día.
export function SonidoVentas() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const alRecibir = (evento: MessageEvent) => {
      if (evento.data && evento.data.tipo === "venta_nueva") tocarCaching();
    };
    navigator.serviceWorker.addEventListener("message", alRecibir);
    return () => navigator.serviceWorker.removeEventListener("message", alRecibir);
  }, []);
  return null;
}
