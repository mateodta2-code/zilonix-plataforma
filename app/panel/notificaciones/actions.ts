"use server";

import { and, eq } from "drizzle-orm";
import { dbComoEmpresaYUsuario } from "@/db/empresa-context";
import { suscripcionesPush } from "@/db/schema";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { usuarioYEmpresaActiva } from "@/lib/inventario/sesion";
import { enviarPruebaPush } from "@/lib/notificaciones/push";

// Notificaciones de venta nueva (28-nov): guardar o borrar la suscripción
// de ESTE navegador. Recibir avisos de ventas pide ventas.consultar (el
// mismo permiso que ver Pedidos); la base vuelve a filtrarlo al enviar.
export type ResultadoSuscripcion = { ok: true } | { ok: false; mensaje: string };

function suscripcionValida(entrada: { endpoint: unknown; p256dh: unknown; auth: unknown }): { endpoint: string; p256dh: string; auth: string } | null {
  const { endpoint, p256dh, auth } = entrada;
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://") || endpoint.length > 1000) return null;
  if (typeof p256dh !== "string" || p256dh.length < 10 || p256dh.length > 200) return null;
  if (typeof auth !== "string" || auth.length < 8 || auth.length > 100) return null;
  return { endpoint, p256dh, auth };
}

export async function guardarSuscripcionPushAction(entrada: { endpoint: unknown; p256dh: unknown; auth: unknown }): Promise<ResultadoSuscripcion> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  try {
    await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
  } catch (error) {
    if (error instanceof SinPermisoError) return { ok: false, mensaje: "Tu rol no puede ver ventas: no puede recibir avisos de ventas nuevas." };
    throw error;
  }
  const s = suscripcionValida(entrada);
  if (!s) return { ok: false, mensaje: "El navegador no entregó una suscripción válida. Intenta de nuevo." };
  try {
    await dbComoEmpresaYUsuario(empresaId, usuarioId, (tx) =>
      tx
        .insert(suscripcionesPush)
        .values({ empresaId, usuarioId, ...s })
        .onConflictDoUpdate({ target: [suscripcionesPush.empresaId, suscripcionesPush.endpoint], set: { p256dh: s.p256dh, auth: s.auth } })
    );
  } catch {
    // Mismo navegador ya suscrito por otra persona de la empresa: la RLS
    // no deja tocar su fila.
    return { ok: false, mensaje: "Este navegador ya está activado con otra cuenta de la empresa. Desactívalo desde esa cuenta primero." };
  }
  return { ok: true };
}

export async function borrarSuscripcionPushAction(endpoint: unknown): Promise<ResultadoSuscripcion> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  if (typeof endpoint !== "string" || endpoint.length > 1000) return { ok: false, mensaje: "Suscripción no válida." };
  await dbComoEmpresaYUsuario(empresaId, usuarioId, (tx) =>
    tx.delete(suscripcionesPush).where(and(eq(suscripcionesPush.empresaId, empresaId), eq(suscripcionesPush.endpoint, endpoint)))
  );
  return { ok: true };
}

// Enviar una notificación de prueba a ESTE navegador (28-nov). La fila se
// busca con la RLS de la persona: solo puede probar su propia suscripción,
// nunca el celular de otro.
export async function enviarPruebaPushAction(endpoint: unknown): Promise<ResultadoSuscripcion> {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  if (typeof endpoint !== "string" || endpoint.length > 1000) return { ok: false, mensaje: "Suscripción no válida." };
  try {
    await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
  } catch (error) {
    if (error instanceof SinPermisoError) return { ok: false, mensaje: "Tu rol no puede ver ventas: no puede recibir avisos de ventas nuevas." };
    throw error;
  }
  const [fila] = await dbComoEmpresaYUsuario(empresaId, usuarioId, (tx) =>
    tx
      .select({ endpoint: suscripcionesPush.endpoint, p256dh: suscripcionesPush.p256dh, auth: suscripcionesPush.auth })
      .from(suscripcionesPush)
      .where(and(eq(suscripcionesPush.empresaId, empresaId), eq(suscripcionesPush.usuarioId, usuarioId), eq(suscripcionesPush.endpoint, endpoint)))
  );
  if (!fila) return { ok: false, mensaje: "Este celular no está activado. Toca «Desactivar» y vuelve a activar las notificaciones." };
  const resultado = await enviarPruebaPush(fila);
  if (resultado === "enviada") return { ok: true };
  if (resultado === "sin_configurar") return { ok: false, mensaje: "Los avisos todavía no están configurados en el servidor." };
  if (resultado === "vencida") return { ok: false, mensaje: "La activación de este celular venció. Toca «Desactivar» y vuelve a activar las notificaciones." };
  return { ok: false, mensaje: "No se pudo enviar la prueba. Intenta de nuevo en un momento." };
}
