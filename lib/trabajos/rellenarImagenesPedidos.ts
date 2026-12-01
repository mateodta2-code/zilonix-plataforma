// Issue #805 — rellena la foto de las líneas de pedido de Mercado Libre que
// quedaron con imagen_url vacía (el webhook no pudo leer /items: 403, 5xx o
// fila con code !== 200). Va por cuenta ML y por empresa (dbComoEmpresa).
//
// - Tope por corrida (TOPE_LINEAS_POR_CORRIDA publicaciones distintas) y
//   lotes de 20 ids por GET /items?ids=…; lo que quede se toma en la próxima.
// - Idempotente: solo actualiza donde imagen_url SIGUE null; una foto ya
//   guardada nunca se cambia.
// - Toda llamada pasa por pedirLecturaMl (lib/ml/cliente.ts). Un 429 se
//   reintenta con msDeReintento429; si se agota, la corrida corta y la
//   próxima retoma. Un 403/5xx de un lote solo salta ese lote.
// - Los logs no llevan tokens ni datos del comprador.

import { and, eq, inArray, isNull } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { pedidoItems, pedidos } from "@/db/schema";
import { publicacionesDesdeItemsMl } from "@/lib/finanzas/venta-ml";
import { LimiteMercadoLibreError, MlNoDisponibleError, MlSinPermisoAppError, PATRON_ID_PRODUCTO_O_ITEM, pedirLecturaMl } from "@/lib/ml/cliente";
import { obtenerAccessTokenVigente } from "@/lib/ml/cuentas";
import { msDeReintento429 } from "@/lib/ml/reintento-429";

export const TOPE_LINEAS_POR_CORRIDA = 200;
const TAMANO_LOTE = 20;
const REINTENTOS_429 = 4;
const ESPERA_BASE_429_MS = 1_000;

export type EsperarRelleno = (ms: number) => Promise<void>;
const esperarDeVerdad: EsperarRelleno = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export type ResultadoRelleno = { revisadas: number; rellenadas: number; cortadaPorLimite: boolean };

export async function rellenarImagenesPedidos(
  empresaId: string,
  cuentaMlId: string,
  opciones: { tope?: number; esperar?: EsperarRelleno } = {}
): Promise<ResultadoRelleno> {
  const tope = opciones.tope ?? TOPE_LINEAS_POR_CORRIDA;
  const esperar = opciones.esperar ?? esperarDeVerdad;
  const resultado: ResultadoRelleno = { revisadas: 0, rellenadas: 0, cortadaPorLimite: false };

  const filas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ pedidoId: pedidoItems.pedidoId, itemIdExterno: pedidoItems.itemIdExterno })
      .from(pedidoItems)
      .innerJoin(pedidos, and(eq(pedidos.id, pedidoItems.pedidoId), eq(pedidos.empresaId, empresaId)))
      .where(and(eq(pedidoItems.empresaId, empresaId), eq(pedidos.cuentaMlId, cuentaMlId), isNull(pedidoItems.imagenUrl)))
      .limit(tope * 5)
  );
  const pedidosPorItem = new Map<string, Set<string>>();
  for (const f of filas) {
    if (!PATRON_ID_PRODUCTO_O_ITEM.test(f.itemIdExterno)) continue;
    if (!pedidosPorItem.has(f.itemIdExterno) && pedidosPorItem.size >= tope) continue;
    const set = pedidosPorItem.get(f.itemIdExterno) ?? new Set<string>();
    set.add(f.pedidoId);
    pedidosPorItem.set(f.itemIdExterno, set);
  }
  const ids = [...pedidosPorItem.keys()];
  if (ids.length === 0) return resultado;

  const token = await obtenerAccessTokenVigente(empresaId, cuentaMlId);
  for (let i = 0; i < ids.length; i += TAMANO_LOTE) {
    const lote = ids.slice(i, i + TAMANO_LOTE);
    resultado.revisadas += lote.length;
    let imagenes: Map<string, { imagenUrl: string | null }>;
    try {
      imagenes = await leerLote(token, lote, esperar);
    } catch (error) {
      if (error instanceof LimiteMercadoLibreError) {
        resultado.cortadaPorLimite = true;
        break;
      }
      if (error instanceof MlSinPermisoAppError || error instanceof MlNoDisponibleError) {
        console.warn("[rellenar-imagenes] un lote de publicaciones no se pudo leer; se reintenta en la próxima corrida:", error.message);
        continue;
      }
      throw error;
    }
    for (const id of lote) {
      const url = imagenes.get(id)?.imagenUrl;
      if (!url) continue;
      const pedidoIds = [...(pedidosPorItem.get(id) ?? [])];
      const actualizadas = await dbComoEmpresa(empresaId, (tx) =>
        tx
          .update(pedidoItems)
          .set({ imagenUrl: url })
          .where(and(eq(pedidoItems.empresaId, empresaId), inArray(pedidoItems.pedidoId, pedidoIds), eq(pedidoItems.itemIdExterno, id), isNull(pedidoItems.imagenUrl)))
          .returning({ id: pedidoItems.id })
      );
      resultado.rellenadas += actualizadas.length;
    }
  }
  return resultado;
}

async function leerLote(token: string, lote: string[], esperar: EsperarRelleno) {
  for (let intento = 0; ; intento++) {
    try {
      const resp = await pedirLecturaMl<unknown>("/items", token, { query: `?ids=${lote.join(",")}&attributes=id,secure_thumbnail,thumbnail,attributes` });
      return resp.ok ? publicacionesDesdeItemsMl(resp.data) : new Map();
    } catch (error) {
      if (!(error instanceof LimiteMercadoLibreError) || intento >= REINTENTOS_429) throw error;
      await esperar(msDeReintento429(ESPERA_BASE_429_MS * 2 ** intento, error.retryAfterMs ?? null));
    }
  }
}
