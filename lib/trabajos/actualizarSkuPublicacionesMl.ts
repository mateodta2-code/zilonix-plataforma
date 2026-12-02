// Issue #128 — «Actualizar SKU desde ML»: lee de Mercado Libre el SKU de
// las publicaciones (ítem y variaciones) y lo guarda en publicaciones.sku_ml
// y publicaciones_variaciones. Mismo patrón que rellenarImagenesPedidos:
//
// - Por cuenta ML y por empresa (dbComoEmpresa, empresa_id explícito).
// - Tope por corrida. Orden: primero las nunca intentadas (sin fecha y sin
//   error), después las que tienen error o se leyeron hace más tiempo,
//   desempate por id. Así una publicación con error permanente no ocupa
//   siempre el tope y corridas sucesivas recorren todo el catálogo.
// - Lotes de 20 por GET /items?ids=… (lib/ml/sku-publicacion.ts), cada
//   lote se guarda antes de pedir el siguiente: un corte no pierde lo hecho.
// - Idempotente: volver a leer reemplaza con el mismo dato.
// - 429 agotado o 401: la corrida corta, deja el código en las que faltan
//   de ese lote y la próxima retoma. Nunca escribe sku_id.

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasMl, publicaciones } from "@/db/schema";
import { LimiteMercadoLibreError, MlNoAutorizadoError } from "@/lib/ml/cliente";
import { obtenerAccessTokenVigente } from "@/lib/ml/cuentas";
import {
  codigoErrorSkuMl,
  type Esperar,
  guardarErrorSkuPublicacion,
  guardarSkuPublicacion,
  contarSkuSinLeer,
  leerSkusPublicacionesMl,
  TAMANO_LOTE_ITEMS_SKU,
} from "@/lib/ml/sku-publicacion";

export const TOPE_PUBLICACIONES_POR_CORRIDA = 500;

export type ResultadoActualizarSku = {
  revisadas: number;
  actualizadas: number;
  conError: number;
  cortada: "429" | "401" | null;
  // Publicaciones de cuentas activas que siguen sin SKU leído (solo lo
  // llena actualizarSkuPublicacionesEmpresa; 0 en la de una cuenta).
  pendientes: number;
};

export async function actualizarSkuPublicacionesMl(
  empresaId: string,
  cuentaMlId: string,
  opciones: { tope?: number; esperar?: Esperar; token?: string } = {}
): Promise<ResultadoActualizarSku> {
  const tope = opciones.tope ?? TOPE_PUBLICACIONES_POR_CORRIDA;
  const resultado: ResultadoActualizarSku = { revisadas: 0, actualizadas: 0, conError: 0, cortada: null, pendientes: 0 };

  const filas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ id: publicaciones.id, externo: publicaciones.publicacionIdExterno })
      .from(publicaciones)
      .where(and(eq(publicaciones.empresaId, empresaId), eq(publicaciones.cuentaMlId, cuentaMlId)))
      .orderBy(
        sql`case when ${publicaciones.skuMlSincronizadoTs} is null and ${publicaciones.ultimoErrorSkuMl} is null then 0 else 1 end`,
        sql`${publicaciones.skuMlSincronizadoTs} asc nulls first`,
        asc(publicaciones.id)
      )
      .limit(tope)
  );
  if (filas.length === 0) return resultado;
  const idPorExterno = new Map(filas.map((f) => [f.externo, f.id]));
  const externos = [...idPorExterno.keys()];

  const token = opciones.token ?? (await obtenerAccessTokenVigente(empresaId, cuentaMlId));
  for (let i = 0; i < externos.length; i += TAMANO_LOTE_ITEMS_SKU) {
    const lote = externos.slice(i, i + TAMANO_LOTE_ITEMS_SKU);
    resultado.revisadas += lote.length;
    let lectura;
    try {
      lectura = await leerSkusPublicacionesMl(token, lote, { esperar: opciones.esperar });
    } catch (error) {
      if (error instanceof LimiteMercadoLibreError || error instanceof MlNoAutorizadoError) {
        const codigo = codigoErrorSkuMl(error);
        for (const externo of lote) await guardarErrorSkuPublicacion(empresaId, idPorExterno.get(externo)!, codigo);
        resultado.conError += lote.length;
        resultado.cortada = codigo === "mp_401" ? "401" : "429";
        break;
      }
      throw error;
    }
    for (const externo of lote) {
      const publicacionId = idPorExterno.get(externo)!;
      const item = lectura.items.get(externo);
      if (item) {
        await guardarSkuPublicacion(empresaId, publicacionId, item);
        resultado.actualizadas += 1;
      } else {
        // Id con formato inválido o fila sin datos: mp_http.
        await guardarErrorSkuPublicacion(empresaId, publicacionId, lectura.errores.get(externo) ?? "mp_http");
        resultado.conError += 1;
      }
    }
  }
  return resultado;
}

// Todas las cuentas conectadas de la empresa, una tras otra. Un 401 de una
// cuenta no frena a las demás; un 429 sí corta (el límite es de la app).
export async function actualizarSkuPublicacionesEmpresa(empresaId: string, opciones: { tope?: number; esperar?: Esperar } = {}): Promise<ResultadoActualizarSku> {
  const cuentas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ id: cuentasMl.id })
      .from(cuentasMl)
      .where(and(eq(cuentasMl.empresaId, empresaId), isNull(cuentasMl.desconectadaTs)))
  );
  const total: ResultadoActualizarSku = { revisadas: 0, actualizadas: 0, conError: 0, cortada: null, pendientes: 0 };
  for (const cuenta of cuentas) {
    let r: ResultadoActualizarSku;
    try {
      r = await actualizarSkuPublicacionesMl(empresaId, cuenta.id, opciones);
    } catch (error) {
      // Token que no se pudo renovar u otro fallo de la cuenta: se sigue con las demás.
      console.warn("[actualizar-sku-ml] una cuenta no se pudo leer:", error instanceof Error ? error.name : "error");
      total.cortada = "401";
      continue;
    }
    total.revisadas += r.revisadas;
    total.actualizadas += r.actualizadas;
    total.conError += r.conError;
    if (r.cortada) total.cortada = r.cortada;
    if (r.cortada === "429") break;
  }
  total.pendientes = await contarSkuSinLeer(empresaId);
  return total;
}
