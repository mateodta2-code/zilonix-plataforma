"use client";

import { useEffect } from "react";
import { desbloquearSonido, tocarCaching } from "./sonidoCaching";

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
    // 29-nov: al abrir o recargar la app el navegador deja el audio mudo
    // hasta que la persona toque la página; sin esto, una venta que llegaba
    // antes de tocar «Activar» o «Probar» mostraba el aviso pero sin
    // «caching». El primer toque en cualquier parte del panel lo desbloquea.
    const alPrimerToque = () => desbloquearSonido();
    window.addEventListener("pointerdown", alPrimerToque, { once: true });
    window.addEventListener("keydown", alPrimerToque, { once: true });
    navigator.serviceWorker.addEventListener("message", alRecibir);
    return () => {
      window.removeEventListener("pointerdown", alPrimerToque);
      window.removeEventListener("keydown", alPrimerToque);
      navigator.serviceWorker.removeEventListener("message", alRecibir);
    };
  }, []);
  return null;
}
