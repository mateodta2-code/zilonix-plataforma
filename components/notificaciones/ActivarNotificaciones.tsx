"use client";

import { useEffect, useState } from "react";
import { Boton } from "@/components/marco/Boton";
import { borrarSuscripcionPushAction, enviarPruebaPushAction, guardarSuscripcionPushAction } from "@/app/panel/notificaciones/actions";
import { desbloquearSonido, tocarCaching } from "./sonidoCaching";

// Activar / desactivar los avisos de venta nueva en ESTE celular (28-nov).
type Estado = "cargando" | "sin_soporte" | "ios_sin_instalar" | "bloqueado" | "activo" | "inactivo";

function claveABytes(base64: string): Uint8Array {
  const relleno = "=".repeat((4 - (base64.length % 4)) % 4);
  const crudo = atob((base64 + relleno).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(crudo, (c) => c.charCodeAt(0));
}

function esIosSinInstalar(): boolean {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const instalada = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  return ios && !instalada;
}

export function ActivarNotificaciones({ clavePublica }: { clavePublica: string | null }) {
  const [estado, setEstado] = useState<Estado>("cargando");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
        setEstado(esIosSinInstalar() ? "ios_sin_instalar" : "sin_soporte");
        return;
      }
      if (Notification.permission === "denied") {
        setEstado("bloqueado");
        return;
      }
      const registro = await navigator.serviceWorker.getRegistration("/");
      const suscripcion = await registro?.pushManager.getSubscription();
      setEstado(suscripcion && Notification.permission === "granted" ? "activo" : "inactivo");
    })().catch(() => setEstado("sin_soporte"));
  }, []);

  async function activar() {
    if (!clavePublica) return;
    setOcupado(true);
    setMensaje(null);
    desbloquearSonido();
    try {
      const permiso = await Notification.requestPermission();
      if (permiso !== "granted") {
        setEstado(permiso === "denied" ? "bloqueado" : "inactivo");
        return;
      }
      const registro = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const suscripcion =
        (await registro.pushManager.getSubscription()) ??
        (await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveABytes(clavePublica) }));
      const json = suscripcion.toJSON();
      const resultado = await guardarSuscripcionPushAction({ endpoint: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth });
      if (!resultado.ok) {
        setMensaje(resultado.mensaje);
        return;
      }
      setEstado("activo");
      tocarCaching();
      setMensaje("Listo: este celular te avisará cada venta nueva.");
    } catch {
      setMensaje("No se pudo activar en este navegador. Prueba desde la app instalada o con Chrome.");
    } finally {
      setOcupado(false);
    }
  }

  async function enviarPrueba() {
    setOcupado(true);
    setMensaje(null);
    desbloquearSonido();
    try {
      const registro = await navigator.serviceWorker.getRegistration("/");
      const suscripcion = await registro?.pushManager.getSubscription();
      if (!suscripcion) {
        setEstado("inactivo");
        setMensaje("Este celular no está activado. Activa las notificaciones primero.");
        return;
      }
      const resultado = await enviarPruebaPushAction(suscripcion.endpoint);
      setMensaje(resultado.ok ? "Prueba enviada: en unos segundos debe llegar la notificación." : resultado.mensaje);
    } catch {
      setMensaje("No se pudo enviar la prueba. Intenta de nuevo en un momento.");
    } finally {
      setOcupado(false);
    }
  }

  async function desactivar() {
    setOcupado(true);
    setMensaje(null);
    try {
      const registro = await navigator.serviceWorker.getRegistration("/");
      const suscripcion = await registro?.pushManager.getSubscription();
      if (suscripcion) {
        await borrarSuscripcionPushAction(suscripcion.endpoint);
        await suscripcion.unsubscribe();
      }
      setEstado("inactivo");
      setMensaje("Este celular ya no recibirá avisos de ventas.");
    } finally {
      setOcupado(false);
    }
  }

  if (!clavePublica) {
    return <p>Los avisos de ventas todavía no están configurados en el servidor. Pídele al equipo de Zilonix que los active.</p>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
      {estado === "cargando" && <p>Revisando este celular…</p>}
      {estado === "sin_soporte" && <p>Este navegador no permite notificaciones. En Android usa Chrome; en iPhone, instala la app primero (abajo te decimos cómo).</p>}
      {estado === "ios_sin_instalar" && (
        <p>
          En iPhone primero instala la app: en Safari toca <strong>Compartir</strong> → <strong>Agregar a pantalla de inicio</strong>, ábrela desde el ícono y vuelve aquí.
        </p>
      )}
      {estado === "bloqueado" && <p>Bloqueaste las notificaciones para Zilonix. Actívalas en los ajustes del navegador o del celular (Notificaciones → Zilonix) y recarga esta página.</p>}
      {estado === "activo" && (
        <p>
          <strong>Activadas en este celular.</strong> Te llega un aviso con cada venta nueva de Mercado Libre o Falabella.
        </p>
      )}
      {estado === "inactivo" && <p>Activa los avisos para enterarte de cada venta nueva, aunque tengas la app cerrada.</p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {estado === "inactivo" && (
          <Boton type="button" onClick={activar} disabled={ocupado}>
            {ocupado ? "Activando…" : "Activar notificaciones de ventas"}
          </Boton>
        )}
        {estado === "activo" && (
          <Boton type="button" onClick={enviarPrueba} disabled={ocupado}>
            {ocupado ? "Enviando…" : "Enviar notificación de prueba"}
          </Boton>
        )}
        {estado === "activo" && (
          <Boton type="button" variante="fantasma" onClick={desactivar} disabled={ocupado}>
            Desactivar en este celular
          </Boton>
        )}
        <Boton
          type="button"
          variante="fantasma"
          onClick={() => {
            desbloquearSonido();
            tocarCaching();
          }}
        >
          Probar sonido
        </Boton>
      </div>
      {mensaje && <p role="status">{mensaje}</p>}
    </div>
  );
}
