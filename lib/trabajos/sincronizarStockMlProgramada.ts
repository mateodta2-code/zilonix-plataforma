// Refs #855 — cron del stock a Mercado Libre. Lista las empresas con SKU
// pendientes (con stock_trabajador_user: solo empresa_id y las marcas de
// espera) y por cada una llama a sincronizarStockMlEmpresa, que ya respeta
// ESPERA_MS (debounce), el backoff de reintentos y los límites de ML. Una
// empresa que falla no corta a las demás, y su SKU sigue pendiente.
// Reposición, venta y cancelación solo marcan pendiente (movimientos.ts y las
// funciones de convenio): este trabajo es lo único que envía.

import { and, isNotNull, isNull, lte, or } from "drizzle-orm";
import { dbTrabajadorStock } from "@/db/trabajador-stock-context";
import { syncStockMl } from "@/db/schema";
import { empresaEstaSuspendida } from "@/lib/ml/cuentas";
import { ESPERA_MS, sincronizarStockMlEmpresa } from "@/lib/trabajos/sincronizarStockMl";

export type ResultadoStockProgramado = { empresas: number; omitidas: number; enviadas: number; fallidas: number; errores: number; cortadas: number };


export async function empresasConStockPendiente(ahora: Date): Promise<string[]> {
  const filas = await dbTrabajadorStock
    .selectDistinct({ empresaId: syncStockMl.empresaId })
    .from(syncStockMl)
    .where(
      and(
        isNotNull(syncStockMl.pendienteDesdeTs),
        lte(syncStockMl.pendienteDesdeTs, new Date(ahora.getTime() - ESPERA_MS)),
        or(isNull(syncStockMl.proximoIntentoTs), lte(syncStockMl.proximoIntentoTs, ahora))
      )
    )
    .limit(500);
  return filas.map((f) => f.empresaId);
}

export async function sincronizarStockMlProgramado(
  ahora = new Date(),
  deps: {
    listar?: (ahora: Date) => Promise<string[]>;
    sincronizar?: typeof sincronizarStockMlEmpresa;
    suspendida?: (empresaId: string) => Promise<boolean>;
  } = {}
): Promise<ResultadoStockProgramado> {
  const listar = deps.listar ?? empresasConStockPendiente;
  const sincronizar = deps.sincronizar ?? sincronizarStockMlEmpresa;
  const suspendida = deps.suspendida ?? empresaEstaSuspendida;
  const resultado: ResultadoStockProgramado = { empresas: 0, omitidas: 0, enviadas: 0, fallidas: 0, errores: 0, cortadas: 0 };
  for (const empresaId of await listar(ahora)) {
    resultado.empresas += 1;
    try {
      if (await suspendida(empresaId)) {
        resultado.omitidas += 1;
        continue;
      }
      const r = await sincronizar(empresaId, { ahora });
      resultado.enviadas += r.enviadas;
      resultado.fallidas += r.fallidas;
      if (r.estado === "cortado_por_limite") resultado.cortadas += 1;
    } catch (error) {
      // Sin datos de la empresa ni tokens en el log; el SKU sigue pendiente.
      resultado.errores += 1;
      console.error("[stock-ml] una empresa no se pudo sincronizar:", error instanceof Error ? error.name : "error desconocido");
    }
  }
  return resultado;
}
