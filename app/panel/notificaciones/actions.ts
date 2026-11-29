"use server";

import { and, eq } from "drizzle-orm";
import { dbComoEmpresaYUsuario } from "@/db/empresa-context";
import { suscripcionesPush } from "@/db/schema";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { usuarioYEmpresaActiva } from "@/lib/inventario/sesion";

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
