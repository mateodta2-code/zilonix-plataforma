import { and, eq, inArray, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { conveniosBodega, costosSku, despachosConvenio, despachosMl, pedidoItems, pedidos, pedidosFinanzas } from "@/db/schema";
import { decidirDespachoAutomatico, mensajeSinDespachoAutomatico, type ConvenioParaDecision, type DecisionAutomatica } from "./reglas";
import { enviarPedidoAConvenio } from "./despachos";
import { stockConvenioParaLineas } from "./stock-lineas";

// Despacho automático al convenio (2-dic, Refs #849). Cuando se confirma una
// venta de ML de la vendedora y todos sus SKU salen de un convenio activo, el
// despacho se crea solo, con la MISMA función que el botón manual
// (enviarPedidoAConvenio). Todo se decide en el servidor con la sesión RLS de
// la vendedora; la empresa sale del pedido ya guardado, nunca de la petición.
// Aquí, ventas de ML (tabla pedidos). Falabella (pedidos_falabella) usa la
// misma decisión y la misma creación desde auto-despacho-falabella.ts (Refs #855).
//
// Refs #855: al crearse el despacho el stock de la dueña se aparta (reserva)
// en la misma transacción; si la venta se cancela, se libera
// (liberarConvenioDePedidoCancelado); al marcar despachado la reserva pasa a
// salida sin descontar dos veces (marcarDespachadoConvenio).

export type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

// Convenios activos de la vendedora listos para decidirDespachoAutomatico, con
// el stock de la dueña para esos SKU (modo bodega). Compartido con Falabella.
export async function conveniosParaDecision(tx: Tx, empresaId: string, skusPedidos: string[]): Promise<ConvenioParaDecision[]> {
  const conveniosActivos = await tx
    .select()
    .from(conveniosBodega)
    .where(and(eq(conveniosBodega.empresaVendedoraId, empresaId), eq(conveniosBodega.estado, "activo")));
  const convenios: ConvenioParaDecision[] = [];
  for (const c of conveniosActivos) {
    convenios.push({
      id: c.id,
      estado: c.estado,
      modo: c.modo,
      creadoTs: c.creadoTs,
      decididoTs: c.decididoTs,
      terceroId: c.terceroId,
      duenaNombre: c.duenaNombre,
      stock: c.modo === "bodega" ? await stockConvenioParaLineas(tx, c.id, skusPedidos) : new Map(),
    });
  }
  return convenios;
}

// Maestra de la propia vendedora (tercero por SKU), solo si hay un convenio de proveedor.
export async function terceroPorSkuParaDecision(tx: Tx, empresaId: string, convenios: ConvenioParaDecision[], skusPedidos: string[]): Promise<Map<string, string | null>> {
  const terceroPorSku = new Map<string, string | null>();
  if (!convenios.some((c) => c.modo === "proveedor")) return terceroPorSku;
  const codigos = [...new Set(skusPedidos.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  if (codigos.length === 0) return terceroPorSku;
  const costos = await tx
    .select({ sku: costosSku.skuCodigo, tercero: costosSku.terceroId })
    .from(costosSku)
    .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, codigos)));
  for (const c of costos) terceroPorSku.set(c.sku, c.tercero);
  return terceroPorSku;
}

type PedidoEvaluado = { numero: string; pedidoId: string; decision: DecisionAutomatica; conDespacho: boolean };

async function evaluar(tx: Tx, empresaId: string, filtro: ReturnType<typeof and>, ahora: Date): Promise<PedidoEvaluado[]> {
  const filas = await tx
    .select({ id: pedidos.id, numero: pedidos.pedidoIdExterno, estado: pedidos.estado, fecha: pedidos.fecha })
    .from(pedidos)
    .where(and(eq(pedidos.empresaId, empresaId), filtro));
  if (filas.length === 0) return [];
  const ids = filas.map((f) => f.id);

  const items = await tx
    .select({ pedidoId: pedidoItems.pedidoId, sku: pedidoItems.skuCodigo, cantidad: pedidoItems.cantidad })
    .from(pedidoItems)
    .where(and(eq(pedidoItems.empresaId, empresaId), inArray(pedidoItems.pedidoId, ids)));

  // Refs #855 (orden 2000019998006962): el stock se busca por los SKU del
  // pedido directo en los skus de la dueña, no por stock_bodega_convenio()
  // (que solo trae lo que está en la maestra de la vendedora).
  const skusPedidos = items.map((i) => i.sku ?? "");
  const convenios = await conveniosParaDecision(tx, empresaId, skusPedidos);
  const envios = await tx
    .select({ pedidoId: despachosMl.pedidoId, tipo: despachosMl.logisticType, status: despachosMl.status, despachadoTs: despachosMl.despachadoTs })
    .from(despachosMl)
    .where(and(eq(despachosMl.empresaId, empresaId), inArray(despachosMl.pedidoId, ids)));
  // forma_entrega se guarda ANTES del gancho (guardarVentaFinanzas), mientras que
  // despachos_ml se escribe después: sin esto una venta Full nueva pasaba como no-Full.
  const formas = await tx
    .select({ pedidoId: pedidosFinanzas.pedidoId, forma: pedidosFinanzas.formaEntrega })
    .from(pedidosFinanzas)
    .where(and(eq(pedidosFinanzas.empresaId, empresaId), inArray(pedidosFinanzas.pedidoId, ids)));
  const existentes = await tx
    .select({ pedidoId: despachosConvenio.pedidoId })
    .from(despachosConvenio)
    .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.marketplace, "ml"), inArray(despachosConvenio.pedidoId, ids)));
  const conDespacho = new Set(existentes.map((e) => e.pedidoId));
  const terceroPorSku = await terceroPorSkuParaDecision(tx, empresaId, convenios, skusPedidos);

  return filas.map((f) => {
    const envio = envios.find((e) => e.pedidoId === f.id);
    const forma = formas.find((x) => x.pedidoId === f.id)?.forma;
    return {
      numero: f.numero,
      pedidoId: f.id,
      conDespacho: conDespacho.has(f.id),
      decision: decidirDespachoAutomatico({
        pedido: {
          estado: f.estado,
          fecha: f.fecha,
          esFull: envio?.tipo === "fulfillment" || forma === "full_ml",
          yaDespachado: !!envio && (envio.despachadoTs !== null || envio.status === "shipped" || envio.status === "delivered"),
        },
        lineas: items.filter((i) => i.pedidoId === f.id).map((i) => ({ sku: i.sku ?? "", cantidad: i.cantidad })),
        convenios,
        terceroPorSku,
        ahora,
      }),
    };
  });
}

// Gancho de guardarOrdenMl. Un despacho que la tienda canceló con «Lo
// despacho yo» (Refs #855) sigue existiendo, así que cuenta como
// conDespacho y nunca se reenvía. Idempotente: un pedido ya enviado devuelve «ya
// existía» (UNIQUE despachos_convenio_pedido_unico + onConflictDoNothing).
export async function despacharAutomaticoAConvenio(empresaId: string, pedidoId: string, ahora = new Date()): Promise<{ creado: boolean; motivo?: string }> {
  const [evaluado] = await dbComoEmpresa(empresaId, (tx) => evaluar(tx, empresaId, eq(pedidos.id, pedidoId), ahora));
  if (!evaluado || evaluado.conDespacho) return { creado: false, motivo: "ya_existia" };
  if (!evaluado.decision.despachar) return { creado: false, motivo: evaluado.decision.motivo };
  const r = await enviarPedidoAConvenio(empresaId, null, evaluado.numero, evaluado.decision.convenioId, { automatico: true });
  // Full no va al convenio (Refs #915). Sin stock el despacho se crea igual
  // (regla de Sharel, 4-dic): la dueña lo ve «Sin stock, escalar a la tienda».
  if (r.sinStock === "full") return { creado: false, motivo: "full" };
  return { creado: !r.yaExistia, motivo: r.yaExistia ? "ya_existia" : undefined };
}

// Tarjeta de Despachos de la vendedora: por qué un pedido pendiente sin
// despacho de convenio NO se despachó solo (se calcula al mostrar, no se guarda).
export async function motivosSinDespachoAutomatico(empresaId: string, numerosPedido: string[], ahora = new Date()): Promise<Map<string, string>> {
  const salida = new Map<string, string>();
  if (numerosPedido.length === 0) return salida;
  const evaluados = await dbComoEmpresa(empresaId, (tx) => evaluar(tx, empresaId, inArray(pedidos.pedidoIdExterno, numerosPedido), ahora));
  for (const e of evaluados) {
    if (!e.conDespacho && !e.decision.despachar) salida.set(e.numero, mensajeSinDespachoAutomatico(e.decision));
  }
  return salida;
}

// Gancho de guardarOrdenMl para ventas canceladas (Refs #855): libera el stock
// apartado y cancela el despacho si seguía pendiente. Idempotente (la función
// de base devuelve «ya_cancelado»); un despacho ya despachado no se toca.
export async function liberarConvenioDePedidoCancelado(empresaId: string, pedidoId: string): Promise<{ liberado: boolean }> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [cancelada] = await tx
      .select({ estado: pedidos.estado, cancelada: pedidosFinanzas.cancelada })
      .from(pedidos)
      .leftJoin(pedidosFinanzas, and(eq(pedidosFinanzas.empresaId, pedidos.empresaId), eq(pedidosFinanzas.pedidoId, pedidos.id)))
      .where(and(eq(pedidos.empresaId, empresaId), eq(pedidos.id, pedidoId)));
    if (!cancelada || !(cancelada.cancelada === true || cancelada.estado.toLowerCase() === "cancelled")) return { liberado: false };
    const [despacho] = await tx
      .select({ id: despachosConvenio.id, estado: despachosConvenio.estado })
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.marketplace, "ml"), eq(despachosConvenio.pedidoId, pedidoId)));
    // Devuelto por la dueña (Refs #855): ya no tiene reserva, pero se cierra igual.
    if (!despacho || (despacho.estado !== "pendiente" && despacho.estado !== "devuelto")) return { liberado: false };
    const [{ liberar }] = (await tx.execute(sql`select liberar_stock_convenio(${despacho.id}::uuid) as liberar`)) as unknown as { liberar: string }[];
    return { liberado: liberar === "cancelado" };
  });
}
