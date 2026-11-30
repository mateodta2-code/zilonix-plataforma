"use client";

import { useEffect } from "react";
import { guardarSuscripcionPushAction } from "@/app/panel/notificaciones/actions";
import { desbloquearSonido, tocarCaching } from "./sonidoCaching";

// Va en el layout del panel (28-nov): con la app abierta, cuando el service
// worker recibe una venta nueva avisa a la página y suena el «caching». Si
// la persona ya activó las notificaciones, también deja el service worker
// registrado y al día.
// 29-nov: un iPhone que sonaba en las pruebas no avisó una venta real que
// sí llegó a otro celular del mismo usuario. La activación vive en el
// servidor por empresa y podía faltar (activado en otra empresa, o borrada
// por un 404/410 del servicio de push) mientras la pantalla seguía diciendo
// «Activadas», porque solo le pregunta al navegador. Al abrir el panel se
// vuelve a guardar la suscripción de este navegador en la empresa abierta
// (upsert idempotente). Un fallo (sin permiso de ventas, navegador ya
// activado por otra persona de la empresa) se ignora: la pantalla de
// Notificaciones es la que explica.
async function resincronizarSuscripcion(): Promise<void> {
  try {
    const registro = await navigator.serviceWorker.register("/sw.js");
    const suscripcion = await registro.pushManager.getSubscription();
    if (!suscripcion) return;
    const json = suscripcion.toJSON();
    await guardarSuscripcionPushAction({ endpoint: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth });
  } catch {
    // Sin service worker o sin red: se reintenta la próxima vez que abra.
  }
}

export function SonidoVentas() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      void resincronizarSuscripcion();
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
