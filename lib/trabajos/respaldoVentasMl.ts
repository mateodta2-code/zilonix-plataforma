// Respaldo automático de ventas de Mercado Libre (issue #814).
//
// Bug real (30-nov, producción, cuenta RUYGOLD): una venta Full apareció
// en Zilonix OS y no en Seller. Seller solo se enteraba de una venta por
// los avisos (orders_v2 / shipments); si el aviso no llegaba, llegaba
// antes de aprobarse el pago o con un user_id aún no conectado, nadie
// volvía a buscar esa venta. Esto es la red de seguridad: los avisos
// siguen siendo el camino en tiempo real y SE PROCESAN PRIMERO; después,
// con el tiempo que sobre de la llamada, se revisa ML por cuenta.
//
// Sin estado y sin migración: el trabajador (trabajador_user) solo lee
// avisos_ml y el proceso del servicio es un curl cada ~60 s sin contador
// entre llamadas. La cadencia sale del reloj: cada cuenta cae en una
// franja fija (0-14) y se respalda cuando el minuto actual % 15 es su
// franja → una vez cada 15 min, repartidas, nunca todas juntas.
//
// Solo lecturas a ML (/orders/search y /orders/{id}, más lo que ya usa
// guardarOrdenMl), siempre vía lib/ml/cliente.ts. Los logs llevan solo
// conteos e ids de orden: nunca tokens, nicknames ni datos del comprador.

import { and, eq, gt, gte, isNull, lt } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { avisosMl, cuentasMl, pedidos, pedidosFinanzas } from "@/db/schema";
import { dbTrabajador } from "@/db/trabajador-context";
import type { OrdenMl } from "@/lib/finanzas/venta-ml";
import { LimiteMercadoLibreError, pedirLecturaMl } from "@/lib/ml/cliente";
import { CuentaDesconectadaError, CuentaMlNoEncontradaError, EmpresaSuspendidaError, empresaEstaSuspendida, obtenerAccessTokenVigente } from "@/lib/ml/cuentas";
import { sincronizarDespacho } from "@/lib/ml/despachos";
import { guardarOrdenMl, sincronizarVentasCuenta, type Esperar } from "@/lib/ml/ventas-finanzas";

export const FRANJAS_RESPALDO = 15;
const VENTANA_RESPALDO_MS = 3 * 3600_000;
const DIAS_SIN_FECHA_PAGO = 3;
const TOPE_SIN_FECHA_POR_CUENTA = 20;
const DIAS_PARES_EN_AVISOS = 7;
const PATRON_ID_NUMERICO = /^\d+$/;

export type ResultadoRespaldo = {
  respaldoCuentas: number;
  respaldoLeidas: number;
  respaldoGuardadas: number;
  respaldoSinFechaReintentadas: number;
  respaldoCortadas: number;
};

export function resultadoRespaldoVacio(): ResultadoRespaldo {
  return { respaldoCuentas: 0, respaldoLeidas: 0, respaldoGuardadas: 0, respaldoSinFechaReintentadas: 0, respaldoCortadas: 0 };
}

// Función pura: franja fija 0..14 de una cuenta. Se calcula sobre el id
// EXTERNO de la cuenta (lo único que trae avisos_ml) para filtrar antes
// de tocar cuentas_ml; es igual de estable y reparte igual.
export function franjaDeCuenta(cuentaIdExterna: string): number {
  let h = 0;
  for (let i = 0; i < cuentaIdExterna.length; i++) h = (Math.imul(h, 31) + cuentaIdExterna.charCodeAt(i)) >>> 0;
  return h % FRANJAS_RESPALDO;
}

// Función pura: franja que toca en este minuto (reloj inyectable).
export function minutoDeFranja(ahora: Date): number {
  return Math.floor(ahora.getTime() / 60_000) % FRANJAS_RESPALDO;
}

export type CuentaParaRespaldo = { empresaId: string; cuentaIdExterna: string };

// Pares (empresa, cuenta externa) vistos en avisos_ml los últimos 7 días
// cuya franja es la de este minuto. Una cuenta recién conectada que nunca
// recibió un aviso queda fuera: no importa, su importación inicial ya
// trae las ventas al conectar, y en cuanto reciba un aviso entra aquí.
export async function cuentasParaRespaldo(ahora: Date = new Date()): Promise<CuentaParaRespaldo[]> {
  const franja = minutoDeFranja(ahora);
  const pares = await dbTrabajador
    .selectDistinct({ empresaId: avisosMl.empresaId, cuentaIdExterna: avisosMl.cuentaIdExterna })
    .from(avisosMl)
    .where(gte(avisosMl.recibidoTs, new Date(ahora.getTime() - DIAS_PARES_EN_AVISOS * 86_400_000)));
  return pares.filter((p) => franjaDeCuenta(p.cuentaIdExterna) === franja);
}

// Mismas clases de error que motivoOmision del trabajador: suspendida,
// inexistente o desconectada se saltan SIN llamar a ML.
async function resolverCuentaActiva(par: CuentaParaRespaldo): Promise<{ cuentaId: string; token: string } | null> {
  try {
    if (await empresaEstaSuspendida(par.empresaId)) return null;
    const cuentaId = await dbComoEmpresa(par.empresaId, async (tx) => {
      const [cuenta] = await tx
        .select({ id: cuentasMl.id })
        .from(cuentasMl)
        .where(and(eq(cuentasMl.cuentaIdExterna, par.cuentaIdExterna), isNull(cuentasMl.desconectadaTs)));
      return cuenta?.id ?? null;
    });
    if (!cuentaId) return null;
    const token = await obtenerAccessTokenVigente(par.empresaId, cuentaId);
    return { cuentaId, token };
  } catch (error) {
    if (error instanceof EmpresaSuspendidaError || error instanceof CuentaDesconectadaError || error instanceof CuentaMlNoEncontradaError) return null;
    throw error;
  }
}

// Órdenes guardadas en los últimos 3 días sin fecha de pago aprobado y no
// canceladas, que esta vuelta NO haya vuelto a guardar ya
// (sincronizadoTs anterior al inicio de la vuelta).
async function ordenesSinFechaDePago(empresaId: string, cuentaId: string, inicioVuelta: Date, ahora: Date): Promise<string[]> {
  const filas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ id: pedidos.pedidoIdExterno })
      .from(pedidosFinanzas)
      .innerJoin(pedidos, and(eq(pedidos.id, pedidosFinanzas.pedidoId), eq(pedidos.empresaId, pedidosFinanzas.empresaId)))
      .where(
        and(
          eq(pedidosFinanzas.cuentaMlId, cuentaId),
          isNull(pedidosFinanzas.fechaPagoAprobado),
          eq(pedidosFinanzas.cancelada, false),
          gt(pedidos.fecha, new Date(ahora.getTime() - DIAS_SIN_FECHA_PAGO * 86_400_000)),
          lt(pedidosFinanzas.sincronizadoTs, inicioVuelta)
        )
      )
      .limit(TOPE_SIN_FECHA_POR_CUENTA)
  );
  return filas.map((f) => f.id).filter((id) => PATRON_ID_NUMERICO.test(id));
}

const esperarDeVerdad: Esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Respalda UNA cuenta: órdenes actualizadas en las últimas 3 h
// (sincronizarVentasCuenta, idempotente) y reintento de las que quedaron
// sin fecha de pago. Devuelve false si un 429 la cortó.
export async function respaldarVentasCuenta(
  par: CuentaParaRespaldo,
  acumulado: ResultadoRespaldo,
  limiteMs: number,
  esperar: Esperar = esperarDeVerdad,
  ahora: Date = new Date()
): Promise<boolean> {
  const cuenta = await resolverCuentaActiva(par);
  if (!cuenta) return true;
  acumulado.respaldoCuentas += 1;

  const inicioVuelta = new Date();
  const sync = await sincronizarVentasCuenta(par.empresaId, cuenta.cuentaId, par.cuentaIdExterna, { desde: new Date(ahora.getTime() - VENTANA_RESPALDO_MS) }, esperar, { auditoria: "si_hay_cambios", limiteMs });
  acumulado.respaldoLeidas += sync.leidas;
  acumulado.respaldoGuardadas += sync.guardadas;
  if (sync.cortadaPorLimite || sync.cortadaPorTiempo) {
    acumulado.respaldoCortadas += 1;
    return false;
  }

  const sinFecha = await ordenesSinFechaDePago(par.empresaId, cuenta.cuentaId, inicioVuelta, ahora);
  try {
    for (const orderId of sinFecha) {
      if (Date.now() >= limiteMs) break;
      const resp = await pedirLecturaMl<OrdenMl>(`/orders/${orderId}`, cuenta.token);
      if (!resp.ok) {
        console.warn(`[respaldoVentasMl] orden ${orderId} respondió ${resp.status}; no se actualizó.`);
        continue;
      }
      const guardada = await guardarOrdenMl(par.empresaId, cuenta.cuentaId, cuenta.token, resp.data, esperar);
      acumulado.respaldoSinFechaReintentadas += 1;
      if (guardada.shipmentIdExterno) await sincronizarDespacho(par.empresaId, cuenta.cuentaId, guardada.pedidoId, guardada.shipmentIdExterno);
    }
  } catch (error) {
    if (!(error instanceof LimiteMercadoLibreError)) throw error;
    acumulado.respaldoCortadas += 1;
    return false;
  }
  return true;
}

// Punto de entrada del trabajador: corre DESPUÉS de la cola de avisos y
// solo mientras quede tiempo. Un fallo de una cuenta no frena las demás.
export async function respaldarVentasMl(limiteMs: number, esperar: Esperar = esperarDeVerdad, ahora: Date = new Date()): Promise<ResultadoRespaldo> {
  const resultado = resultadoRespaldoVacio();
  if (Date.now() >= limiteMs) return resultado;
  let cuentas: CuentaParaRespaldo[];
  try {
    cuentas = await cuentasParaRespaldo(ahora);
  } catch (error) {
    console.error("[respaldoVentasMl] no se pudieron listar las cuentas:", error instanceof Error ? error.message : "error desconocido");
    return resultado;
  }
  for (const par of cuentas) {
    if (Date.now() >= limiteMs) break;
    try {
      const completa = await respaldarVentasCuenta(par, resultado, limiteMs, esperar, ahora);
      if (!completa) break; // límite de ML: se corta y la cuenta vuelve en su próxima franja.
    } catch (error) {
      console.error("[respaldoVentasMl] una cuenta falló en el respaldo:", error instanceof Error ? error.message : "error desconocido");
    }
  }
  return resultado;
}
