import { eq, sql } from "drizzle-orm";
import webpush from "web-push";
import { db } from "@/db";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasFalabella, cuentasMl } from "@/db/schema";
import { armarAvisoVenta, esVentaReciente, type MarketplaceVenta } from "./venta-nueva";

// Notificación de venta nueva en el celular (28-nov). La app web
// instalable se suscribe (components/notificaciones/ActivarNotificaciones)
// y aquí se envía con la API de push del navegador (librería web-push,
// claves VAPID en Railway: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY y
// VAPID_SUBJECT). Sin las tres, no hace nada. Nunca lanza: una
// notificación fallida jamás puede tumbar el guardado de una venta.

// Solo el servidor del servicio (web.push.apple.com, fcm.googleapis.com…)
// para los logs: el endpoint completo identifica al navegador y no se loguea.
export function servicioPush(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "desconocido";
  }
}

export function pushConfigurado(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
}

let configurado = false;
function configurar(): boolean {
  if (!pushConfigurado()) return false;
  if (!configurado) {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT as string, process.env.VAPID_PUBLIC_KEY as string, process.env.VAPID_PRIVATE_KEY as string);
    configurado = true;
  }
  return true;
}

async function nombreTienda(empresaId: string, marketplace: MarketplaceVenta, cuentaId: string): Promise<string | null> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const tabla = marketplace === "ml" ? cuentasMl : cuentasFalabella;
    const [fila] = await tx.select({ nombre: tabla.nickname }).from(tabla).where(eq(tabla.id, cuentaId));
    return fila?.nombre ?? null;
  });
}

export async function notificarVentaNueva(datos: {
  empresaId: string;
  marketplace: MarketplaceVenta;
  cuentaId: string;
  pedido: string;
  total: string | null;
  moneda: string | null;
  fecha: Date;
}): Promise<void> {
  try {
    if (!esVentaReciente(datos.fecha, new Date()) || !configurar()) return;
    const suscripciones = (await db.execute(sql`select * from suscripciones_push_venta(${datos.empresaId}::uuid)`)) as unknown as { endpoint: string; p256dh: string; auth: string }[];
    if (suscripciones.length === 0) return;
    const aviso = armarAvisoVenta({ ...datos, tienda: await nombreTienda(datos.empresaId, datos.marketplace, datos.cuentaId) });
    const carga = JSON.stringify({ ...aviso, tipo: "venta_nueva" });
    await Promise.all(
      suscripciones.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, carga, { TTL: 60 * 60, urgency: "high" });
        } catch (error) {
          const estado = (error as { statusCode?: number })?.statusCode;
          // 404/410: la suscripción ya no existe (desinstalaron la app o
          // quitaron el permiso). Se borra para no reintentar.
          if (estado === 404 || estado === 410) {
            await db.execute(sql`select borrar_suscripcion_push_vencida(${s.endpoint})`);
            console.warn(`[lib/notificaciones/push] suscripción vencida borrada (${estado}, ${servicioPush(s.endpoint)})`);
          } else {
            console.warn(`[lib/notificaciones/push] no se pudo enviar un aviso: ${estado ?? (error instanceof Error ? error.name : "error")}`);
          }
        }
      })
    );
  } catch (error) {
    console.warn(`[lib/notificaciones/push] aviso de venta nueva falló: ${error instanceof Error ? error.name : "error"}`);
  }
}

// Notificación de prueba (28-nov): se manda SOLO a la suscripción de este
// navegador, que la acción ya leyó de la base con la RLS de la persona.
// Va con tipo «venta_nueva» para que se comporte igual que una venta real
// (con la app abierta suena el «caching»).
export type ResultadoPrueba = "enviada" | "sin_configurar" | "vencida" | "fallo";

export async function enviarPruebaPush(s: { endpoint: string; p256dh: string; auth: string }): Promise<ResultadoPrueba> {
  if (!configurar()) return "sin_configurar";
  const carga = JSON.stringify({
    tipo: "venta_nueva",
    titulo: "Prueba de Zilonix",
    cuerpo: "Así te llegará cada venta nueva.",
    url: "/panel/notificaciones",
    // Etiqueta única por prueba (29-nov): con una fija, el iPhone (que
    // ignora renotify) reemplazaba la anterior sin sonar.
    tag: `prueba-zilonix-${Date.now()}`,
  });
  try {
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, carga, { TTL: 60, urgency: "high" });
    return "enviada";
  } catch (error) {
    const estado = (error as { statusCode?: number })?.statusCode;
    if (estado === 404 || estado === 410) {
      await db.execute(sql`select borrar_suscripcion_push_vencida(${s.endpoint})`);
      console.warn(`[lib/notificaciones/push] suscripción vencida borrada en la prueba (${estado}, ${servicioPush(s.endpoint)})`);
      return "vencida";
    }
    console.warn(`[lib/notificaciones/push] prueba no enviada: ${estado ?? (error instanceof Error ? error.name : "error")}`);
    return "fallo";
  }
}
