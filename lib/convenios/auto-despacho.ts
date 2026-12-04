import { and, eq, inArray, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { conveniosBodega, costosSku, despachosConvenio, despachosMl, pedidoItems, pedidos, pedidosFinanzas } from "@/db/schema";
import { decidirDespachoAutomatico, MENSAJE_SIN_DESPACHO_AUTOMATICO, type ConvenioParaDecision, type DecisionAutomatica } from "./reglas";
import { enviarPedidoAConvenio } from "./despachos";

// Despacho automático al convenio (2-dic, Refs #849). Cuando se confirma una
// venta de ML de la vendedora y todos sus SKU salen de un convenio activo, el
// despacho se crea solo, con la MISMA función que el botón manual
// (enviarPedidoAConvenio). Todo se decide en el servidor con la sesión RLS de
// la vendedora; la empresa sale del pedido ya guardado, nunca de la petición.
// Solo ventas de ML (tabla pedidos): Falabella vive en pedidos_falabella y no
// pasa por despachos_convenio.
//
// Refs #855: al crearse el despacho el stock de la dueña se aparta (reserva)
// en la misma transacción; si la venta se cancela, se libera
// (liberarConvenioDePedidoCancelado); al marcar despachado la reserva pasa a
// salida sin descontar dos veces (marcarDespachadoConvenio).

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];
type FilaStock = { bodega_id: string; sku: string; disponible: number | string };

type PedidoEvaluado = { numero: string; pedidoId: string; decision: DecisionAutomatica; conDespacho: boolean };

async function evaluar(tx: Tx, empresaId: string, filtro: ReturnType<typeof and>, ahora: Date): Promise<PedidoEvaluado[]> {
  const filas = await tx
    .select({ id: pedidos.id, numero: pedidos.pedidoIdExterno, estado: pedidos.estado, fecha: pedidos.fecha })
    .from(pedidos)
    .where(and(eq(pedidos.empresaId, empresaId), filtro));
  if (filas.length === 0) return [];
  const ids = filas.map((f) => f.id);

  const conveniosActivos = await tx
    .select()
    .from(conveniosBodega)
    .where(and(eq(conveniosBodega.empresaVendedoraId, empresaId), eq(conveniosBodega.estado, "activo")));
  const stockFilas = conveniosActivos.some((c) => c.modo === "bodega")
    ? ((await tx.execute(sql`select bodega_id, sku, disponible from stock_bodega_convenio()`)) as unknown as FilaStock[])
    : [];
  const convenios: ConvenioParaDecision[] = conveniosActivos.map((c) => ({
    id: c.id,
    estado: c.estado,
    modo: c.modo,
    creadoTs: c.creadoTs,
    decididoTs: c.decididoTs,
    terceroId: c.terceroId,
    stock: new Map(stockFilas.filter((s) => s.bodega_id === c.bodegaId).map((s) => [s.sku.trim().toUpperCase(), Number(s.disponible)])),
  }));

  const items = await tx
    .select({ pedidoId: pedidoItems.pedidoId, sku: pedidoItems.skuCodigo, cantidad: pedidoItems.cantidad })
    .from(pedidoItems)
    .where(and(eq(pedidoItems.empresaId, empresaId), inArray(pedidoItems.pedidoId, ids)));
  const envios = await tx
    .select({ pedidoId: despachosMl.pedidoId, tipo: despachosMl.logisticType, status: despachosMl.status, despachadoTs: despachosMl.despachadoTs })
    .from(despachosMl)
    .where(and(eq(despachosMl.empresaId, empresaId), inArray(despachosMl.pedidoId, ids)));
  // forma_entrega ya está guardada cuando corre el gancho (despachos_ml aún no):
  // sin esto una venta Full nueva no se reconocía como Full (Refs #915).
  const formas = await tx
    .select({ pedidoId: pedidosFinanzas.pedidoId, forma: pedidosFinanzas.formaEntrega })
    .from(pedidosFinanzas)
    .where(and(eq(pedidosFinanzas.empresaId, empresaId), inArray(pedidosFinanzas.pedidoId, ids)));
  const existentes = await tx
    .select({ pedidoId: despachosConvenio.pedidoId })
    .from(despachosConvenio)
    .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), inArray(despachosConvenio.pedidoId, ids)));
  const conDespacho = new Set(existentes.map((e) => e.pedidoId));

  // Maestra de la propia vendedora, solo si hay un convenio de proveedor.
  const terceroPorSku = new Map<string, string | null>();
  if (conveniosActivos.some((c) => c.modo === "proveedor")) {
    const codigos = [...new Set(items.map((i) => (i.sku ?? "").trim().toUpperCase()).filter(Boolean))];
    if (codigos.length > 0) {
      const costos = await tx
        .select({ sku: costosSku.skuCodigo, tercero: costosSku.terceroId })
        .from(costosSku)
        .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, codigos)));
      for (const c of costos) terceroPorSku.set(c.sku, c.tercero);
    }
  }

  return filas.map((f) => {
    const envio = envios.find((e) => e.pedidoId === f.id);
    const formaEntrega = formas.find((x) => x.pedidoId === f.id)?.forma;
    return {
      numero: f.numero,
      pedidoId: f.id,
      conDespacho: conDespacho.has(f.id),
      decision: decidirDespachoAutomatico({
        pedido: {
          estado: f.estado,
          fecha: f.fecha,
          esFull: envio?.tipo === "fulfillment" || formaEntrega === "full_ml",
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

// Gancho de guardarOrdenMl. Idempotente: un pedido ya enviado devuelve «ya
// existía» (UNIQUE despachos_convenio_pedido_unico + onConflictDoNothing).
export async function despacharAutomaticoAConvenio(empresaId: string, pedidoId: string, ahora = new Date()): Promise<{ creado: boolean; motivo?: string }> {
  const [evaluado] = await dbComoEmpresa(empresaId, (tx) => evaluar(tx, empresaId, eq(pedidos.id, pedidoId), ahora));
  if (!evaluado || evaluado.conDespacho) return { creado: false, motivo: "ya_existia" };
  if (!evaluado.decision.despachar) return { creado: false, motivo: evaluado.decision.motivo };
  const r = await enviarPedidoAConvenio(empresaId, null, evaluado.numero, evaluado.decision.convenioId, { automatico: true });
  // La reserva bloqueada decide: sin stock no se crea el despacho (la venta sí queda).
  if (r.sinStock === "full") return { creado: false, motivo: "full" };
  if (r.sinStock) return { creado: false, motivo: "sin_stock" };
  return { creado: !r.yaExistia, motivo: r.yaExistia ? "ya_existia" : undefined };
}

// Tarjeta de Despachos de la vendedora: por qué un pedido pendiente sin
// despacho de convenio NO se despachó solo (se calcula al mostrar, no se guarda).
export async function motivosSinDespachoAutomatico(empresaId: string, numerosPedido: string[], ahora = new Date()): Promise<Map<string, string>> {
  const salida = new Map<string, string>();
  if (numerosPedido.length === 0) return salida;
  const evaluados = await dbComoEmpresa(empresaId, (tx) => evaluar(tx, empresaId, inArray(pedidos.pedidoIdExterno, numerosPedido), ahora));
  for (const e of evaluados) {
    if (!e.conDespacho && !e.decision.despachar) salida.set(e.numero, MENSAJE_SIN_DESPACHO_AUTOMATICO[e.decision.motivo]);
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
      .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.pedidoId, pedidoId)));
    if (!despacho || despacho.estado !== "pendiente") return { liberado: false };
    const [{ liberar }] = (await tx.execute(sql`select liberar_stock_convenio(${despacho.id}::uuid) as liberar`)) as unknown as { liberar: string }[];
    return { liberado: liberar === "cancelado" };
  });
}

// Autocorrección (Refs #915): si al sincronizar el envío resulta Full y el
// pedido ya tenía un despacho de convenio PENDIENTE (la carrera con
// despachos_ml), se cancela y se devuelve el stock apartado. Idempotente; un
// despacho ya despachado no se toca (liberar_stock_convenio lo respeta).
export async function liberarConvenioDePedidoFull(empresaId: string, pedidoId: string): Promise<{ liberado: boolean }> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [despacho] = await tx
      .select({ id: despachosConvenio.id, estado: despachosConvenio.estado })
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.pedidoId, pedidoId)));
    if (!despacho || despacho.estado !== "pendiente") return { liberado: false };
    const [{ liberar }] = (await tx.execute(sql`select liberar_stock_convenio(${despacho.id}::uuid) as liberar`)) as unknown as { liberar: string }[];
    return { liberado: liberar === "cancelado" };
  });
}
