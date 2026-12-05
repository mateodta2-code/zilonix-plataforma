import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { conveniosBodega, costosSku, cuentasFalabella, despachosConvenio, pedidosFalabella } from "@/db/schema";
import { conveniosParaDecision, terceroPorSkuParaDecision, type Tx } from "./auto-despacho";
import { enviarPedidoFalabellaAConvenio } from "./despachos";
import { clasificarEstadoFalabella, lineasFalabellaConvenio, pedidoFalabellaParaRegla, skusFalabellaDeItems } from "./falabella-reglas";
import { decidirDespachoAutomatico, HORAS_VENTA_RECIENTE_AUTOMATICO, MENSAJE_SIN_DESPACHO_AUTOMATICO, type DecisionAutomatica } from "./reglas";

// Convenio de bodega con órdenes de Falabella (Refs #855). Mismas reglas que
// ML (decidirDespachoAutomatico) y misma creación (crearDespachoConvenioTx vía
// enviarPedidoFalabellaAConvenio): aquí solo se lee pedidos_falabella. Nada de
// este archivo llama a Falabella; todo corre con la sesión RLS de la vendedora
// y la empresa sale de la orden ya guardada, nunca de la petición.

// Alias de Falabella → código de la maestra (costos_sku.sku_falabella), solo
// para los SKU que no coinciden exacto con un sku_codigo (mismo criterio que
// la utilidad de Falabella: coincidencia exacta primero, el alias de respaldo).
async function skuMaestraDeAlias(tx: Tx, empresaId: string, crudos: string[]): Promise<Map<string, string>> {
  const codigos = [...new Set(crudos.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const salida = new Map<string, string>();
  if (codigos.length === 0) return salida;
  const filas = await tx
    .select({ sku: costosSku.skuCodigo, alias: costosSku.skuFalabella })
    .from(costosSku)
    .where(and(eq(costosSku.empresaId, empresaId), or(inArray(costosSku.skuCodigo, codigos), inArray(costosSku.skuFalabella, codigos))));
  const exactos = new Set(filas.map((f) => f.sku));
  for (const f of filas) if (f.alias && !exactos.has(f.alias)) salida.set(f.alias, f.sku);
  return salida;
}

type OrdenEvaluada = { pedidoId: string; numero: string; decision: DecisionAutomatica; conDespacho: boolean; skuMaestra: Map<string, string> };

async function evaluarFalabella(tx: Tx, empresaId: string, pedidoIds: string[], ahora: Date): Promise<OrdenEvaluada[]> {
  if (pedidoIds.length === 0) return [];
  const filas = await tx
    .select({ id: pedidosFalabella.id, numeroOrden: pedidosFalabella.numeroOrden, orderId: pedidosFalabella.pedidoIdExterno, estado: pedidosFalabella.estado, fecha: pedidosFalabella.fecha, items: pedidosFalabella.items })
    .from(pedidosFalabella)
    .where(and(eq(pedidosFalabella.empresaId, empresaId), inArray(pedidosFalabella.id, pedidoIds)));
  if (filas.length === 0) return [];
  const skuMaestra = await skuMaestraDeAlias(tx, empresaId, filas.flatMap((f) => skusFalabellaDeItems(f.items)));
  const lineasPor = new Map<string, { sku: string; cantidad: number }[]>();
  for (const f of filas) {
    try {
      lineasPor.set(f.id, lineasFalabellaConvenio(f.items, skuMaestra));
    } catch {
      // Ítem sin SKU u orden sin ítems vivos: la regla responde «sku_no_coincide».
      lineasPor.set(f.id, [{ sku: "", cantidad: 1 }]);
    }
  }
  const skusPedidos = [...lineasPor.values()].flat().map((l) => l.sku);
  const convenios = await conveniosParaDecision(tx, empresaId, skusPedidos);
  const terceroPorSku = await terceroPorSkuParaDecision(tx, empresaId, convenios, skusPedidos);
  const existentes = await tx
    .select({ pedidoId: despachosConvenio.pedidoId })
    .from(despachosConvenio)
    .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.marketplace, "falabella"), inArray(despachosConvenio.pedidoId, filas.map((f) => f.id))));
  const conDespacho = new Set(existentes.map((e) => e.pedidoId));
  return filas.map((f) => ({
    pedidoId: f.id,
    numero: f.numeroOrden ?? f.orderId,
    conDespacho: conDespacho.has(f.id),
    skuMaestra,
    decision: decidirDespachoAutomatico({
      pedido: pedidoFalabellaParaRegla(f.estado, f.fecha, f.items),
      lineas: lineasPor.get(f.id) ?? [],
      convenios,
      terceroPorSku,
      ahora,
    }),
  }));
}

// Gancho de importarPedidos. Idempotente: UNIQUE (vendedora, marketplace,
// pedido) + onConflictDoNothing → «ya existía» si la importación corre dos veces.
export async function despacharAutomaticoAConvenioFalabella(empresaId: string, pedidoFalabellaId: string, ahora = new Date()): Promise<{ creado: boolean; motivo?: string }> {
  const [evaluada] = await dbComoEmpresa(empresaId, (tx) => evaluarFalabella(tx, empresaId, [pedidoFalabellaId], ahora));
  if (!evaluada || evaluada.conDespacho) return { creado: false, motivo: "ya_existia" };
  if (!evaluada.decision.despachar) return { creado: false, motivo: evaluada.decision.motivo };
  const r = await enviarPedidoFalabellaAConvenio(empresaId, evaluada.pedidoId, evaluada.decision.convenioId, evaluada.skuMaestra);
  return { creado: !r.yaExistia, motivo: r.yaExistia ? "ya_existia" : undefined };
}

// Una orden de Falabella cancelada (canceled / failed) libera lo apartado y
// cancela el despacho si seguía pendiente; uno ya despachado no se toca. El
// estado se relee de la base: no se confía en el que manda el llamador.
export async function liberarConvenioDePedidoFalabellaCancelado(empresaId: string, pedidoFalabellaId: string): Promise<{ liberado: boolean }> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [orden] = await tx
      .select({ estado: pedidosFalabella.estado })
      .from(pedidosFalabella)
      .where(and(eq(pedidosFalabella.empresaId, empresaId), eq(pedidosFalabella.id, pedidoFalabellaId)));
    if (!orden || clasificarEstadoFalabella(orden.estado) !== "cancelada") return { liberado: false };
    const [despacho] = await tx
      .select({ id: despachosConvenio.id, estado: despachosConvenio.estado })
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.marketplace, "falabella"), eq(despachosConvenio.pedidoId, pedidoFalabellaId)));
    // Devuelto por la dueña (Refs #855): ya no tiene reserva, pero se cierra
    // igual, así la tienda ya no puede «Volver a enviar» una orden cancelada.
    if (!despacho || (despacho.estado !== "pendiente" && despacho.estado !== "devuelto")) return { liberado: false };
    const [{ liberar }] = (await tx.execute(sql`select liberar_stock_convenio(${despacho.id}::uuid) as liberar`)) as unknown as { liberar: string }[];
    return { liberado: liberar === "cancelado" };
  });
}

const TROZO = 500;

// Después de guardar las órdenes (importarPedidos). Filtra barato antes de
// evaluar: solo órdenes recientes que entran (si hay convenio activo) y
// canceladas que tienen un despacho pendiente. Best-effort por orden: un fallo
// se registra sin datos del comprador y la próxima sincronización lo reintenta.
export async function procesarConvenioFalabella(empresaId: string, ordenes: { id: string; estado: string; fecha: Date }[], ahora = new Date()): Promise<{ creados: number; liberados: number }> {
  const limite = ahora.getTime() - HORAS_VENTA_RECIENTE_AUTOMATICO * 3600_000;
  const candidatasEntrar = ordenes.filter((o) => clasificarEstadoFalabella(o.estado) === "entra" && o.fecha.getTime() >= limite);
  const candidatasCancelar = ordenes.filter((o) => clasificarEstadoFalabella(o.estado) === "cancelada");
  if (candidatasEntrar.length === 0 && candidatasCancelar.length === 0) return { creados: 0, liberados: 0 };

  const { hayConvenio, existentes, pendientes } = await dbComoEmpresa(empresaId, async (tx) => {
    const [convenio] = await tx
      .select({ id: conveniosBodega.id })
      .from(conveniosBodega)
      .where(and(eq(conveniosBodega.empresaVendedoraId, empresaId), eq(conveniosBodega.estado, "activo")))
      .limit(1);
    const ids = [...candidatasEntrar, ...candidatasCancelar].map((o) => o.id);
    const existentes = new Set<string>();
    const pendientes = new Set<string>();
    for (let i = 0; i < ids.length; i += TROZO) {
      const filas = await tx
        .select({ pedidoId: despachosConvenio.pedidoId, estado: despachosConvenio.estado })
        .from(despachosConvenio)
        .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.marketplace, "falabella"), inArray(despachosConvenio.pedidoId, ids.slice(i, i + TROZO))));
      for (const f of filas) {
        existentes.add(f.pedidoId);
        // Devuelto por la dueña (Refs #855) también se cierra si la orden se cancela.
        if (f.estado === "pendiente" || f.estado === "devuelto") pendientes.add(f.pedidoId);
      }
    }
    return { hayConvenio: !!convenio, existentes, pendientes };
  });

  let creados = 0;
  let liberados = 0;
  for (const o of candidatasCancelar.filter((x) => pendientes.has(x.id))) {
    try {
      if ((await liberarConvenioDePedidoFalabellaCancelado(empresaId, o.id)).liberado) liberados++;
    } catch (error) {
      console.error(`[convenios] no se pudo liberar el convenio de la orden de Falabella ${o.id}:`, error instanceof Error ? error.message : "error desconocido");
    }
  }
  if (!hayConvenio) return { creados, liberados };
  for (const o of candidatasEntrar.filter((x) => !existentes.has(x.id))) {
    try {
      if ((await despacharAutomaticoAConvenioFalabella(empresaId, o.id, ahora)).creado) creados++;
    } catch (error) {
      console.error(`[convenios] el despacho automático de la orden de Falabella ${o.id} no se pudo crear:`, error instanceof Error ? error.message : "error desconocido");
    }
  }
  return { creados, liberados };
}

// VENDEDORA, Despachos: sus órdenes de Falabella recientes que entran (o que ya
// están en el convenio), con el motivo si no entraron solas. Solo lectura.
export type OrdenFalabellaConvenio = {
  pedidoId: string;
  numero: string;
  cuenta: string;
  fecha: Date;
  lineas: { sku: string; cantidad: number; titulo: string | null }[];
  motivoSinDespacho: string | null;
};

const DIAS_ORDENES_FALABELLA = 7;
const TOPE_ORDENES_FALABELLA = 100;

export async function listarOrdenesFalabellaParaConvenio(empresaId: string, ahora = new Date()): Promise<OrdenFalabellaConvenio[]> {
  const desde = new Date(ahora.getTime() - DIAS_ORDENES_FALABELLA * 24 * 3600_000);
  return dbComoEmpresa(empresaId, async (tx) => {
    const filas = await tx
      .select({ id: pedidosFalabella.id, numeroOrden: pedidosFalabella.numeroOrden, orderId: pedidosFalabella.pedidoIdExterno, estado: pedidosFalabella.estado, fecha: pedidosFalabella.fecha, items: pedidosFalabella.items, cuenta: cuentasFalabella.nickname })
      .from(pedidosFalabella)
      .innerJoin(cuentasFalabella, and(eq(cuentasFalabella.id, pedidosFalabella.cuentaFalabellaId), eq(cuentasFalabella.empresaId, empresaId)))
      .where(and(eq(pedidosFalabella.empresaId, empresaId), gte(pedidosFalabella.fecha, desde)))
      .orderBy(desc(pedidosFalabella.fecha))
      .limit(TOPE_ORDENES_FALABELLA);
    const vivas = filas.filter((f) => clasificarEstadoFalabella(f.estado) === "entra");
    const evaluadas = await evaluarFalabella(tx, empresaId, vivas.map((f) => f.id), ahora);
    const porId = new Map(evaluadas.map((e) => [e.pedidoId, e]));
    return vivas.map((f) => {
      const e = porId.get(f.id);
      let lineas: OrdenFalabellaConvenio["lineas"] = [];
      try {
        lineas = lineasFalabellaConvenio(f.items, e?.skuMaestra ?? new Map()).map(({ sku, cantidad, titulo }) => ({ sku, cantidad, titulo }));
      } catch {
        lineas = [];
      }
      return {
        pedidoId: f.id,
        numero: f.numeroOrden ?? f.orderId,
        cuenta: f.cuenta,
        fecha: f.fecha,
        lineas,
        motivoSinDespacho: e && !e.conDespacho && !e.decision.despachar ? MENSAJE_SIN_DESPACHO_AUTOMATICO[e.decision.motivo] : null,
      };
    });
  });
}
