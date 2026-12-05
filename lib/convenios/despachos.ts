import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { conveniosBodega, cuentasFalabella, cuentasMl, despachoConvenioItems, despachosConvenio, despachosMl, kitComponentes, pedidoItems, pedidos, pedidosFalabella, pedidosFinanzas, skus } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { requierePermiso } from "@/lib/permisos";
import { claveSkuFoto, fotosPorCodigoSku } from "@/lib/pedidos/fotos-sku";
import { esUuid } from "@/lib/inventario/calculos";
import { aplicarMovimientosTx } from "@/lib/inventario/movimientos";
import type { DespachoParaGuia } from "@/lib/ml/despachos";
import { ConvenioError } from "./bodegas";
import { agruparLineasConvenio, validarDevolucion, type MotivoDevolucionConvenio } from "./reglas";
import { imagenesFalabellaPorSku, lineasFalabellaConvenio, plazoFalabella, type MarketplaceConvenio } from "./falabella-reglas";

// Convenios entre empresas (28-nov) — despachar la venta de una empresa
// vendedora desde la bodega de la dueña. Decisión de Mateo: las dos partes
// ven todo (pedido, SKU, cantidades y precio); lo que no existe es acceso
// a las demás ventas de la otra empresa.

// Kits (Refs #855, 5-dic): en la vista de la DUEÑA una línea kit trae sus
// piezas (cantidad ya multiplicada por las unidades del pedido) para que la
// bodega sepa qué empacar; kitSinComponentes = kit sin piezas en la dueña
// (aviso «Kit sin componentes en la bodega»); kitAnidado = kit con otro kit
// adentro, que no se despieza.
export type PiezaKitConvenio = { sku: string; nombre: string; cantidad: number };
export type LineaDespachoConvenio = {
  sku: string;
  titulo: string | null;
  cantidad: number;
  precioUnitario: string | null;
  piezas?: PiezaKitConvenio[];
  kitSinComponentes?: boolean;
  kitAnidado?: boolean;
};
export type EstadoDespachoConvenio = "pendiente" | "despachado" | "cancelado" | "devuelto";
export type DespachoConvenio = {
  id: string;
  convenioId: string;
  bodegaId: string;
  empresaDuenaId: string;
  empresaVendedoraId: string;
  vendedoraNombre: string;
  // Refs #855: 'ml' (pedidos) o 'falabella' (pedidos_falabella).
  marketplace: MarketplaceConvenio;
  pedidoId: string;
  numeroPedido: string;
  tipoEnvio: string | null;
  // devuelto (Refs #855): la dueña no pudo despacharlo y lo devolvió a la tienda.
  estado: EstadoDespachoConvenio;
  // sin_reserva | reservado | confirmado | liberado (Refs #855). Lo usa el
  // aviso «Sin stock, escalar a la tienda» (alertas-stock.ts).
  stockReserva: string;
  guia: string | null;
  // true si lo creó el sistema al confirmarse la venta (creado_por nulo).
  automatico: boolean;
  creadoTs: Date;
  despachadoTs: Date | null;
  // «No puedo despachar» (Refs #855). Con estado 'cancelado' y motivo no
  // nulo = la tienda eligió «Lo despacho yo».
  motivoDevolucion: MotivoDevolucionConvenio | null;
  notaDevolucion: string | null;
  devueltoTs: Date | null;
  lineas: LineaDespachoConvenio[];
};

// VENDEDORA: copia su pedido (SKU, cantidad, título y precio de venta; nunca
// datos del comprador) al convenio activo elegido. Un pedido se envía una vez.
// El precio se copia en los dos modos, bodega y PROVEEDOR (Refs #830): el
// #832 lo dejaba en null para el proveedor, pero el proveedor lo usa para
// controlar a qué precio se vende su mercancía (decisión de Sharel, 1-dic).
// Aún no se filtra por costos_sku.tercero_id:
// el pedido se manda entero (el filtro por proveedor llega en otro PR).
//
// Dos entradas, una sola lógica (Refs #849): la persona (botón manual: usuarioId
// y error si ya se envió) y el sistema (despacho automático al confirmarse la
// venta: usuarioId null, actor «sistema», y «ya existía» en vez de error).

export async function enviarPedidoAConvenio(
  empresaId: string,
  usuarioId: string | null,
  pedidoIdExterno: string,
  convenioId: string,
  opciones: { automatico?: boolean } = {}
): Promise<{ despachoId: string | null; yaExistia: boolean; sinStock?: string }> {
  const numero = pedidoIdExterno.trim();
  if (!numero) throw new ConvenioError("Falta el número del pedido.");
  if (!esUuid(convenioId)) throw new ConvenioError("Ese convenio no existe.");
  return dbComoEmpresa(empresaId, async (tx) => {
    const [convenio] = await tx
      .select()
      .from(conveniosBodega)
      .where(and(eq(conveniosBodega.id, convenioId), eq(conveniosBodega.empresaVendedoraId, empresaId)));
    if (!convenio) throw new ConvenioError("Ese convenio no existe.");
    if (convenio.estado !== "activo") throw new ConvenioError("Ese convenio no está activo.");

    const [pedido] = await tx.select({ id: pedidos.id }).from(pedidos).where(and(eq(pedidos.empresaId, empresaId), eq(pedidos.pedidoIdExterno, numero)));
    if (!pedido) throw new ConvenioError("No se encontró el pedido.");
    const items = await tx
      .select({ sku: pedidoItems.skuCodigo, cantidad: pedidoItems.cantidad, titulo: pedidoItems.titulo, precio: pedidoItems.precioUnitario })
      .from(pedidoItems)
      .where(and(eq(pedidoItems.empresaId, empresaId), eq(pedidoItems.pedidoId, pedido.id)));
    let lineas: { sku: string; cantidad: number }[];
    try {
      lineas = agruparLineasConvenio(items.map((i) => ({ sku: i.sku ?? "", cantidad: i.cantidad })));
    } catch (error) {
      throw new ConvenioError((error as Error).message);
    }
    const detalle = new Map<string, { titulo: string; precio: string }>();
    for (const i of items) detalle.set((i.sku ?? "").trim().toUpperCase(), { titulo: i.titulo, precio: i.precio });
    const [envio] = await tx.select({ tipo: despachosMl.logisticType }).from(despachosMl).where(and(eq(despachosMl.empresaId, empresaId), eq(despachosMl.pedidoId, pedido.id))).limit(1);

    // Full lo despacha Mercado Libre desde su bodega: nunca va a un convenio ni
    // aparta stock de la dueña. forma_entrega existe aunque despachos_ml aún no.
    const [finanzas] = await tx
      .select({ forma: pedidosFinanzas.formaEntrega })
      .from(pedidosFinanzas)
      .where(and(eq(pedidosFinanzas.empresaId, empresaId), eq(pedidosFinanzas.pedidoId, pedido.id)))
      .limit(1);
    const esFull = envio?.tipo === "fulfillment" || finanzas?.forma === "full_ml";
    if (esFull) {
      if (opciones.automatico) return { despachoId: null, yaExistia: false, sinStock: "full" };
      throw new ConvenioError("Un pedido Full lo despacha Mercado Libre: no se envía a una bodega.");
    }

    return crearDespachoConvenioTx(tx, {
      empresaId,
      usuarioId,
      convenio,
      marketplace: "ml",
      pedidoId: pedido.id,
      numero,
      tipoEnvio: envio?.tipo ?? null,
      lineas: lineas.map((l) => ({ ...l, titulo: detalle.get(l.sku)?.titulo ?? null, precioUnitario: detalle.get(l.sku)?.precio ?? null })),
      automatico: !!opciones.automatico,
    });
  });
}

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

// Crea el despacho, sus líneas, aparta el stock y audita: la MISMA lógica para
// ML y Falabella (Refs #855). Las líneas llegan ya agrupadas por SKU en
// mayúscula. Idempotente por (vendedora, marketplace, pedido).
async function crearDespachoConvenioTx(
  tx: Tx,
  e: {
    empresaId: string;
    usuarioId: string | null;
    convenio: typeof conveniosBodega.$inferSelect;
    marketplace: MarketplaceConvenio;
    pedidoId: string;
    numero: string;
    tipoEnvio: string | null;
    lineas: { sku: string; cantidad: number; titulo: string | null; precioUnitario: string | null }[];
    automatico: boolean;
  }
): Promise<{ despachoId: string | null; yaExistia: boolean }> {
  const { empresaId, usuarioId, convenio, numero } = e;
  const insertado = await tx
    .insert(despachosConvenio)
    .values({
      convenioId: convenio.id,
      bodegaId: convenio.bodegaId,
      empresaDuenaId: convenio.empresaDuenaId,
      empresaVendedoraId: empresaId,
      marketplace: e.marketplace,
      pedidoId: e.pedidoId,
      numeroPedido: numero,
      tipoEnvio: e.tipoEnvio,
      vendedoraNombre: convenio.vendedoraNombre,
      creadoPor: usuarioId,
    })
    .onConflictDoNothing()
    .returning({ id: despachosConvenio.id });
  if (insertado.length === 0) {
    if (e.automatico) return { despachoId: null, yaExistia: true };
    throw new ConvenioError("Ese pedido ya se envió a un convenio.");
  }
  const despachoId = insertado[0].id;
  await tx.insert(despachoConvenioItems).values(
    e.lineas.map((l) => ({
      despachoId,
      empresaDuenaId: convenio.empresaDuenaId,
      empresaVendedoraId: empresaId,
      sku: l.sku,
      titulo: l.titulo,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
    }))
  );
  // Apartar el stock de la dueña AL ENTRAR la orden (Refs #855), en la misma
  // transacción. reservar_stock_convenio bloquea (FOR UPDATE) el saldo antes de
  // leer el disponible, así dos órdenes simultáneas por la última unidad se
  // serializan. Regla de Sharel (4-dic, orden 2000019990142964): el despacho
  // se crea SIEMPRE, también en el camino automático; la falta de stock ya
  // no lo revierte. La reserva deja el saldo en negativo y la tarjeta avisa
  // «Sin stock, escalar a la tienda». Solo queda sin reserva si algún SKU no
  // existe en la dueña o si un kit no tiene componentes: la salida se
  // descuenta al marcar despachado. Un kit se despieza en sus componentes.
  // Cualquier error SQL se propaga: no se esconde.
  await tx.execute(sql`select reservar_stock_convenio(${despachoId}::uuid) as reservar`);
  await registrarAuditoria(tx, {
    empresaId,
    usuarioId,
    actorTipo: e.automatico ? "sistema" : "persona",
    accion: e.automatico ? "convenio.pedido_enviado_automatico" : "convenio.pedido_enviado",
    entidad: "despachos_convenio",
    entidadId: despachoId,
    detalle: e.automatico
      ? `Despachado automáticamente al convenio con ${convenio.duenaNombre} (${convenio.bodegaNombre})${e.marketplace === "falabella" ? " · Falabella" : ""}.`
      : `Pedido ${numero} enviado al convenio con ${convenio.duenaNombre} (${convenio.bodegaNombre}).`,
  });
  return { despachoId, yaExistia: false };
}

// VENDEDORA, solo automático (Refs #855): una orden de Falabella guardada en
// pedidos_falabella entra al convenio. No llama a Falabella (solo lee la base).
// Las líneas salen del JSONB de GetOrderItems (una por unidad, sin las
// canceladas) con el SKU ya traducido a la maestra (alias sku_falabella).
export async function enviarPedidoFalabellaAConvenio(
  empresaId: string,
  pedidoFalabellaId: string,
  convenioId: string,
  skuMaestra: Map<string, string>
): Promise<{ despachoId: string | null; yaExistia: boolean }> {
  if (!esUuid(convenioId) || !esUuid(pedidoFalabellaId)) throw new ConvenioError("Ese convenio no existe.");
  return dbComoEmpresa(empresaId, async (tx) => {
    const [convenio] = await tx
      .select()
      .from(conveniosBodega)
      .where(and(eq(conveniosBodega.id, convenioId), eq(conveniosBodega.empresaVendedoraId, empresaId)));
    if (!convenio) throw new ConvenioError("Ese convenio no existe.");
    if (convenio.estado !== "activo") throw new ConvenioError("Ese convenio no está activo.");
    const [orden] = await tx
      .select({ id: pedidosFalabella.id, numeroOrden: pedidosFalabella.numeroOrden, orderId: pedidosFalabella.pedidoIdExterno, items: pedidosFalabella.items })
      .from(pedidosFalabella)
      .where(and(eq(pedidosFalabella.empresaId, empresaId), eq(pedidosFalabella.id, pedidoFalabellaId)));
    if (!orden) throw new ConvenioError("No se encontró el pedido.");
    let lineas: ReturnType<typeof lineasFalabellaConvenio>;
    try {
      lineas = lineasFalabellaConvenio(orden.items, skuMaestra);
    } catch (error) {
      throw new ConvenioError((error as Error).message);
    }
    return crearDespachoConvenioTx(tx, {
      empresaId,
      usuarioId: null,
      convenio,
      marketplace: "falabella",
      pedidoId: orden.id,
      numero: orden.numeroOrden ?? orden.orderId,
      tipoEnvio: null,
      lineas,
      automatico: true,
    });
  });
}

async function armarDespachos(tx: Parameters<Parameters<typeof dbComoEmpresa>[1]>[0], cabeceras: (typeof despachosConvenio.$inferSelect)[]): Promise<DespachoConvenio[]> {
  if (cabeceras.length === 0) return [];
  const items = await tx
    .select()
    .from(despachoConvenioItems)
    .where(inArray(despachoConvenioItems.despachoId, cabeceras.map((c) => c.id)))
    .orderBy(asc(despachoConvenioItems.sku));
  const porDespacho = new Map<string, LineaDespachoConvenio[]>();
  for (const i of items) {
    const lista = porDespacho.get(i.despachoId) ?? [];
    lista.push({ sku: i.sku, titulo: i.titulo, cantidad: i.cantidad, precioUnitario: i.precioUnitario });
    porDespacho.set(i.despachoId, lista);
  }
  return cabeceras.map((c) => ({
    id: c.id,
    convenioId: c.convenioId,
    bodegaId: c.bodegaId,
    empresaDuenaId: c.empresaDuenaId,
    empresaVendedoraId: c.empresaVendedoraId,
    vendedoraNombre: c.vendedoraNombre,
    marketplace: c.marketplace === "falabella" ? "falabella" : "ml",
    pedidoId: c.pedidoId,
    numeroPedido: c.numeroPedido,
    tipoEnvio: c.tipoEnvio,
    estado: c.estado as EstadoDespachoConvenio,
    stockReserva: c.stockReserva,
    guia: c.guia,
    automatico: c.creadoPor === null,
    creadoTs: c.creadoTs,
    despachadoTs: c.despachadoTs,
    motivoDevolucion: (c.motivoDevolucion as MotivoDevolucionConvenio | null) ?? null,
    notaDevolucion: c.notaDevolucion,
    devueltoTs: c.devueltoTs,
    lineas: porDespacho.get(c.id) ?? [],
  }));
}

// DUEÑA: las ventas de otros vendedores que salen de sus bodegas.
export async function listarDespachosConvenioComoDuena(empresaId: string, filtro: { estado?: "pendiente" | "despachado" | "devuelto" } = {}, limite = 200, desde = 0): Promise<DespachoConvenio[]> {
  return dbComoEmpresa(empresaId, async (tx) => {
    // Full nunca llega a la dueña (los ya creados se ocultan aquí, sin escribir).
    const condiciones = [eq(despachosConvenio.empresaDuenaId, empresaId), or(isNull(despachosConvenio.tipoEnvio), ne(despachosConvenio.tipoEnvio, "fulfillment"))!];
    if (filtro.estado) condiciones.push(eq(despachosConvenio.estado, filtro.estado));
    const cabeceras = await tx
      .select()
      .from(despachosConvenio)
      .where(and(...condiciones))
      .orderBy(asc(despachosConvenio.estado), desc(despachosConvenio.creadoTs))
      .limit(limite)
      .offset(desde);
    const despachos = await armarDespachos(tx, cabeceras);
    const kits = await despiezarKits(tx, empresaId, [...new Set(despachos.flatMap((d) => d.lineas.map((l) => l.sku)))]);
    for (const d of despachos) {
      for (const l of d.lineas) {
        const kit = kits.get(l.sku.toUpperCase());
        if (!kit) continue;
        if (kit.anidado) l.kitAnidado = true;
        else if (kit.piezas.length === 0) l.kitSinComponentes = true;
        else l.piezas = kit.piezas.map((p) => ({ sku: p.sku, nombre: p.nombre, cantidad: p.cantidad * l.cantidad }));
      }
    }
    return despachos;
  });
}

// Kits (no archivados) de la empresa entre esos códigos, con sus
// componentes por unidad de kit (filas con cantidad > 0, como en la base).
// Un kit sin componentes queda con lista vacía; uno con otro kit adentro,
// anidado. Se lee bajo la RLS de la empresa (la dueña).
async function despiezarKits(
  tx: Parameters<Parameters<typeof dbComoEmpresa>[1]>[0],
  empresaId: string,
  codigos: string[]
): Promise<Map<string, { piezas: PiezaKitConvenio[]; anidado: boolean }>> {
  const resultado = new Map<string, { piezas: PiezaKitConvenio[]; anidado: boolean }>();
  if (codigos.length === 0) return resultado;
  const kits = await tx
    .select({ id: skus.id, codigo: skus.codigo })
    .from(skus)
    .where(and(eq(skus.empresaId, empresaId), eq(skus.esKit, true), isNull(skus.archivadoEn), inArray(sql`upper(${skus.codigo})`, codigos.map((c) => c.toUpperCase()))));
  if (kits.length === 0) return resultado;
  const componentes = await tx
    .select({ kitId: kitComponentes.skuKitId, skuId: kitComponentes.skuComponenteId, cantidad: kitComponentes.cantidad })
    .from(kitComponentes)
    .where(and(eq(kitComponentes.empresaId, empresaId), inArray(kitComponentes.skuKitId, kits.map((k) => k.id)), sql`${kitComponentes.cantidad} > 0`));
  const datos = componentes.length
    ? await tx
        .select({ id: skus.id, codigo: skus.codigo, nombre: skus.nombre, esKit: skus.esKit })
        .from(skus)
        .where(and(eq(skus.empresaId, empresaId), inArray(skus.id, [...new Set(componentes.map((c) => c.skuId))])))
    : [];
  const porId = new Map(datos.map((d) => [d.id, d]));
  for (const k of kits) {
    const propios = componentes.filter((c) => c.kitId === k.id && porId.has(c.skuId));
    const piezas = propios
      .map((c) => ({ sku: porId.get(c.skuId)!.codigo, nombre: porId.get(c.skuId)!.nombre, cantidad: c.cantidad }))
      .sort((a, b) => a.sku.localeCompare(b.sku));
    resultado.set(k.codigo.toUpperCase(), { piezas, anidado: propios.some((c) => porId.get(c.skuId)!.esKit) });
  }
  return resultado;
}

// DUEÑA: lo que la tarjeta de Despachos muestra y el despacho no copia
// (foto, cuenta de ML, fecha de la venta, logística y plazo). Vive en la
// empresa vendedora, así que se lee con dbComoEmpresa(vendedora) — RLS de
// ESA empresa — y solo para los pedido_id de despachos que la dueña ya leyó
// bajo su propia RLS (empresa_duena_id = la dueña): nunca un id que mande la
// petición. Nunca se leen datos del comprador (decisión de Mateo, 28-nov).
export type ContextoVentaConvenio = {
  cuentaNickname: string | null;
  fechaPedido: Date | null;
  logisticType: string | null;
  status: string | null;
  slaExpectedDate: Date | null;
  // Por SKU en mayúscula (igual que despacho_convenio_items.sku), solo los
  // SKU que van en el despacho: una línea del pedido que no se mandó al
  // convenio nunca llega a la dueña.
  items: Map<string, { itemIdExterno: string; imagenUrl: string | null }>;
};

export async function listarDespachosConvenioComoDuenaConContexto(
  usuarioId: string,
  empresaId: string,
  filtro: { estado?: "pendiente" | "despachado" | "devuelto" } = {}
): Promise<{ despacho: DespachoConvenio; contexto: ContextoVentaConvenio | null }[]> {
  await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
  // Se leen tandas de 200 y se descartan los Full (tipo_envio nulo pero logística
  // fulfillment en la fila de la vendedora) para que no se coman el cupo; tope de
  // 10 tandas para no leer sin fin.
  const LIMITE = 200;
  const despachos: DespachoConvenio[] = [];
  const contextos = new Map<string, ContextoVentaConvenio>();
  for (let tanda = 0; tanda < 10 && despachos.length < LIMITE; tanda++) {
    const lote = await listarDespachosConvenioComoDuena(empresaId, filtro, LIMITE, tanda * LIMITE);
    await cargarContextos(empresaId, lote, contextos);
    for (const d of lote) {
      if (contextos.get(`${d.empresaVendedoraId}:${d.pedidoId}`)?.logisticType === "fulfillment") continue;
      if (despachos.length < LIMITE) despachos.push(d);
    }
    if (lote.length < LIMITE) break;
  }
  return despachos.map((d) => ({ despacho: d, contexto: contextos.get(`${d.empresaVendedoraId}:${d.pedidoId}`) ?? null }));
}

async function cargarContextos(empresaId: string, despachos: DespachoConvenio[], contextos: Map<string, ContextoVentaConvenio>): Promise<void> {
  const pedidosPorVendedora = new Map<string, string[]>();
  const skusPorPedido = new Map<string, Set<string>>();
  const falabellaPorVendedora = new Map<string, string[]>();
  for (const d of despachos) {
    skusPorPedido.set(`${d.empresaVendedoraId}:${d.pedidoId}`, new Set(d.lineas.map((l) => l.sku.trim().toUpperCase())));
    if (d.empresaDuenaId !== empresaId) continue;
    if (d.marketplace === "falabella") {
      falabellaPorVendedora.set(d.empresaVendedoraId, [...(falabellaPorVendedora.get(d.empresaVendedoraId) ?? []), d.pedidoId]);
      continue;
    }
    const lista = pedidosPorVendedora.get(d.empresaVendedoraId) ?? [];
    lista.push(d.pedidoId);
    pedidosPorVendedora.set(d.empresaVendedoraId, lista);
  }
  for (const [vendedoraId, pedidoIds] of pedidosPorVendedora) {
    await dbComoEmpresa(vendedoraId, async (tx) => {
      const cabeceras = await tx
        .select({ pedidoId: pedidos.id, fecha: pedidos.fecha, nickname: cuentasMl.nickname })
        .from(pedidos)
        .innerJoin(cuentasMl, and(eq(cuentasMl.id, pedidos.cuentaMlId), eq(cuentasMl.empresaId, vendedoraId)))
        .where(and(eq(pedidos.empresaId, vendedoraId), inArray(pedidos.id, pedidoIds)));
      const envios = await tx
        .select({ pedidoId: despachosMl.pedidoId, logisticType: despachosMl.logisticType, status: despachosMl.status, sla: despachosMl.slaExpectedDate })
        .from(despachosMl)
        .where(and(eq(despachosMl.empresaId, vendedoraId), inArray(despachosMl.pedidoId, pedidoIds)));
      const items = await tx
        .select({ pedidoId: pedidoItems.pedidoId, sku: pedidoItems.skuCodigo, itemIdExterno: pedidoItems.itemIdExterno, imagenUrl: pedidoItems.imagenUrl })
        .from(pedidoItems)
        .where(and(eq(pedidoItems.empresaId, vendedoraId), inArray(pedidoItems.pedidoId, pedidoIds)));
      const fotosSku = await fotosPorCodigoSku(tx, vendedoraId, items.filter((i) => !i.imagenUrl).map((i) => i.sku));
      for (const pedidoId of pedidoIds) {
        const cab = cabeceras.find((c) => c.pedidoId === pedidoId);
        const envio = envios.find((e) => e.pedidoId === pedidoId);
        const porSku = new Map<string, { itemIdExterno: string; imagenUrl: string | null }>();
        const delDespacho = skusPorPedido.get(`${vendedoraId}:${pedidoId}`) ?? new Set<string>();
        for (const i of items.filter((x) => x.pedidoId === pedidoId)) {
          const clave = (i.sku ?? "").trim().toUpperCase();
          if (!clave || !delDespacho.has(clave) || porSku.has(clave)) continue;
          porSku.set(clave, { itemIdExterno: i.itemIdExterno, imagenUrl: i.imagenUrl ?? fotosSku.get(claveSkuFoto(i.sku) ?? "") ?? null });
        }
        contextos.set(`${vendedoraId}:${pedidoId}`, {
          cuentaNickname: cab?.nickname ?? null,
          fechaPedido: cab?.fecha ?? null,
          logisticType: envio?.logisticType ?? null,
          status: envio?.status ?? null,
          slaExpectedDate: envio?.sla ?? null,
          items: porSku,
        });
      }
    });
  }
  // Falabella (Refs #855): cuenta, fecha, estado y plazo de pedidos_falabella,
  // con la misma regla (sesión de la vendedora, solo ids ya leídos por la dueña).
  for (const [vendedoraId, pedidoIds] of falabellaPorVendedora) {
    await dbComoEmpresa(vendedoraId, async (tx) => {
      const ordenes = await tx
        .select({ id: pedidosFalabella.id, fecha: pedidosFalabella.fecha, estado: pedidosFalabella.estado, items: pedidosFalabella.items, nickname: cuentasFalabella.nickname })
        .from(pedidosFalabella)
        .innerJoin(cuentasFalabella, and(eq(cuentasFalabella.id, pedidosFalabella.cuentaFalabellaId), eq(cuentasFalabella.empresaId, vendedoraId)))
        .where(and(eq(pedidosFalabella.empresaId, vendedoraId), inArray(pedidosFalabella.id, pedidoIds)));
      for (const o of ordenes) {
        const delDespacho = skusPorPedido.get(`${vendedoraId}:${o.id}`) ?? new Set<string>();
        // La foto de la importación (#805), por el SKU del despacho cuando coincide.
        const porSku = new Map<string, { itemIdExterno: string; imagenUrl: string | null }>();
        for (const [sku, url] of imagenesFalabellaPorSku(o.items, new Map())) {
          if (delDespacho.has(sku)) porSku.set(sku, { itemIdExterno: "", imagenUrl: url });
        }
        contextos.set(`${vendedoraId}:${o.id}`, {
          cuentaNickname: o.nickname,
          fechaPedido: o.fecha,
          logisticType: null,
          status: o.estado,
          slaExpectedDate: plazoFalabella(o.items),
          items: porSku,
        });
      }
    });
  }
}

// DUEÑA: lo mínimo para imprimir la guía de Mercado Libre de UN despacho de
// su convenio (Refs #879). Excepción acotada de aislamiento: (a) el despacho
// se lee bajo la RLS de la dueña y solo si empresa_duena_id = la dueña (otra
// empresa, incluida la vendedora, recibe null igual que si no existiera);
// (b) solo con ese despacho ya autorizado se entra como la vendedora, y solo a
// SU envío de ESE pedido. El cliente nunca manda shipmentId ni cuenta. No
// devuelve tokens: quien llama los pide por obtenerEtiquetasPdf(vendedora).
export type DespachoConvenioParaGuia = DespachoParaGuia & { empresaVendedoraId: string; status: string | null; estadoConvenio: string };

export async function obtenerDespachoConvenioParaGuia(empresaDuenaId: string, despachoConvenioId: string): Promise<DespachoConvenioParaGuia | null> {
  if (!esUuid(despachoConvenioId)) return null;
  const cabecera = await dbComoEmpresa(empresaDuenaId, async (tx) => {
    const [fila] = await tx
      .select({ empresaVendedoraId: despachosConvenio.empresaVendedoraId, pedidoId: despachosConvenio.pedidoId, estado: despachosConvenio.estado })
      .from(despachosConvenio)
      // Refs #855: solo ML tiene guía aquí; un despacho de Falabella no existe para esta ruta.
      .where(and(eq(despachosConvenio.id, despachoConvenioId), eq(despachosConvenio.empresaDuenaId, empresaDuenaId), eq(despachosConvenio.marketplace, "ml")));
    if (!fila) return null;
    const lineas = await tx.select({ sku: despachoConvenioItems.sku }).from(despachoConvenioItems).where(and(eq(despachoConvenioItems.despachoId, despachoConvenioId), eq(despachoConvenioItems.empresaDuenaId, empresaDuenaId)));
    return { ...fila, skus: new Set(lineas.map((l) => l.sku.trim().toUpperCase())) };
  });
  if (!cabecera) return null;

  const { empresaVendedoraId, pedidoId } = cabecera;
  return dbComoEmpresa(empresaVendedoraId, async (tx) => {
    const [envio] = await tx
      .select({ cuentaMlId: despachosMl.cuentaMlId, shipmentIdExterno: despachosMl.shipmentIdExterno, logisticType: despachosMl.logisticType, status: despachosMl.status })
      .from(despachosMl)
      .where(and(eq(despachosMl.empresaId, empresaVendedoraId), eq(despachosMl.pedidoId, pedidoId)))
      .limit(1);
    if (!envio) return null;
    const items = await tx
      .select({ titulo: pedidoItems.titulo, cantidad: pedidoItems.cantidad, skuCodigo: pedidoItems.skuCodigo })
      .from(pedidoItems)
      .where(and(eq(pedidoItems.empresaId, empresaVendedoraId), eq(pedidoItems.pedidoId, pedidoId)))
      .orderBy(asc(pedidoItems.linea));
    // Solo las líneas que van en el convenio (como el contexto de la tarjeta).
    return {
      empresaVendedoraId,
      cuentaMlId: envio.cuentaMlId,
      shipmentIdExterno: envio.shipmentIdExterno,
      logisticType: envio.logisticType,
      status: envio.status,
      estadoConvenio: cabecera.estado,
      items: items.filter((i) => cabecera.skus.has((i.skuCodigo ?? "").trim().toUpperCase())),
    };
  });
}

// VENDEDORA: el estado de sus pedidos enviados a un convenio (por número de pedido).
// Por marketplace (Refs #855): un número de ML y uno de Falabella nunca se cruzan.
export async function listarDespachosConvenioDePedidos(empresaId: string, numerosPedido: string[], marketplace: MarketplaceConvenio = "ml"): Promise<Map<string, DespachoConvenio>> {
  if (numerosPedido.length === 0) return new Map();
  return dbComoEmpresa(empresaId, async (tx) => {
    const cabeceras = await tx
      .select()
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.marketplace, marketplace), inArray(despachosConvenio.numeroPedido, numerosPedido)));
    const lista = await armarDespachos(tx, cabeceras);
    return new Map(lista.map((d) => [d.numeroPedido, d]));
  });
}

export async function listarDespachosConvenioComoVendedora(empresaId: string, limite = 100): Promise<DespachoConvenio[]> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const cabeceras = await tx
      .select()
      .from(despachosConvenio)
      .where(eq(despachosConvenio.empresaVendedoraId, empresaId))
      .orderBy(desc(despachosConvenio.creadoTs))
      .limit(limite);
    return armarDespachos(tx, cabeceras);
  });
}

// DUEÑA: marca el despacho. En la misma transacción baja el stock de su
// bodega (kardex, origen «convenio») y cierra el despacho; si algún SKU no
// existe en la empresa o no alcanza el stock, no se descuenta nada.
// Convenio de PROVEEDOR (Refs #830): la mercancía no vive en el inventario
// de la dueña, así que no se exige el SKU ni se mueve stock; solo se cierra.
export async function marcarDespachadoConvenio(empresaId: string, usuarioId: string, despachoId: string, guia: string | null): Promise<void> {
  if (!esUuid(despachoId)) throw new ConvenioError("Ese despacho no existe.");
  await dbComoEmpresa(empresaId, async (tx) => {
    const [despacho] = await tx
      .select()
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.id, despachoId), eq(despachosConvenio.empresaDuenaId, empresaId)));
    if (!despacho) throw new ConvenioError("Ese despacho no existe.");
    if (despacho.estado === "despachado") throw new ConvenioError("Ese despacho ya está marcado como despachado.");
    if (despacho.estado === "cancelado") throw new ConvenioError("Ese despacho se canceló: la venta se cayó.");
    if (despacho.estado === "devuelto") throw new ConvenioError("Ese despacho ya se devolvió a la tienda.");
    const [convenio] = await tx
      .select({ modo: conveniosBodega.modo })
      .from(conveniosBodega)
      .where(and(eq(conveniosBodega.id, despacho.convenioId), eq(conveniosBodega.empresaDuenaId, empresaId)));
    if (!convenio) throw new ConvenioError("Ese despacho no existe.");

    // Si el despacho ya tenía el stock apartado (Refs #855), la reserva se
    // convierte en salida y NO se vuelve a descontar. Solo los despachos sin
    // reserva (anteriores o sin stock al entrar) siguen el descuento directo.
    const [{ confirmar }] = (await tx.execute(sql`select confirmar_stock_convenio(${despachoId}::uuid) as confirmar`)) as unknown as { confirmar: string }[];
    const yaReservado = confirmar === "confirmado";

    if (convenio.modo !== "proveedor" && !yaReservado) {
      const items = await tx.select().from(despachoConvenioItems).where(eq(despachoConvenioItems.despachoId, despachoId));
      const codigos = items.map((i) => i.sku);
      const propios = await tx
        .select({ id: skus.id, codigo: skus.codigo, esKit: skus.esKit, archivadoEn: skus.archivadoEn })
        .from(skus)
        .where(and(eq(skus.empresaId, empresaId), inArray(sql`upper(${skus.codigo})`, codigos)));
      // Un kit archivado no cuenta como existente (igual que en la reserva).
      const porCodigo = new Map(propios.filter((s) => !s.esKit || !s.archivadoEn).map((s) => [s.codigo.toUpperCase(), s]));
      const faltantes = codigos.filter((c) => !porCodigo.has(c));
      if (faltantes.length > 0) throw new ConvenioError(`Estos SKU no existen en tu inventario: ${faltantes.join(", ")}. Créalos antes de despachar.`);

      // Kits (Refs #855, 5-dic): la salida es de sus componentes (componente ×
      // cantidad en el kit × unidades), sumando un componente repetido.
      const kitIds = items.map((i) => porCodigo.get(i.sku)!).filter((s) => s.esKit).map((s) => s.id);
      const componentes = kitIds.length
        ? await tx
            .select({ kitId: kitComponentes.skuKitId, skuId: kitComponentes.skuComponenteId, cantidad: kitComponentes.cantidad })
            .from(kitComponentes)
            .where(and(eq(kitComponentes.empresaId, empresaId), inArray(kitComponentes.skuKitId, kitIds), sql`${kitComponentes.cantidad} > 0`))
        : [];
      // Un solo nivel, como en la base: un kit con otro kit adentro no se despieza.
      const piezasKit = componentes.length
        ? await tx
            .select({ id: skus.id, esKit: skus.esKit })
            .from(skus)
            .where(and(eq(skus.empresaId, empresaId), inArray(skus.id, [...new Set(componentes.map((c) => c.skuId))])))
        : [];
      const piezaEsKit = new Set(piezasKit.filter((p) => p.esKit).map((p) => p.id));
      const salida = new Map<string, number>();
      for (const i of items) {
        const sku = porCodigo.get(i.sku)!;
        if (!sku.esKit) {
          salida.set(sku.id, (salida.get(sku.id) ?? 0) + i.cantidad);
          continue;
        }
        const piezas = componentes.filter((c) => c.kitId === sku.id);
        if (piezas.length === 0) throw new ConvenioError(`Kit sin componentes en la bodega: ${i.sku}. Agrégale sus componentes antes de despachar.`);
        if (piezas.some((p) => piezaEsKit.has(p.skuId))) throw new ConvenioError(`Kit con otro kit adentro: ${i.sku}. Pon sus piezas sueltas en el kit antes de despachar.`);
        for (const p of piezas) salida.set(p.skuId, (salida.get(p.skuId) ?? 0) + p.cantidad * i.cantidad);
      }

      await aplicarMovimientosTx(tx, empresaId, {
        claveIdempotencia: `convenio:${despachoId}:salida`,
        origen: "convenio",
        referenciaId: despachoId,
        actor: { tipo: "persona", usuarioId },
        nota: `Venta de ${despacho.vendedoraNombre} · pedido ${despacho.numeroPedido}`,
        lineas: [...salida].map(([skuId, cantidad]) => ({ tipo: "salida" as const, bodegaId: despacho.bodegaId, skuId, cantidad })),
      });
    }
    const guiaLimpia = guia?.trim() ? guia.trim().slice(0, 120) : null;
    await tx
      .update(despachosConvenio)
      .set({ estado: "despachado", guia: guiaLimpia, despachadoPor: usuarioId, despachadoTs: new Date() })
      .where(and(eq(despachosConvenio.id, despachoId), eq(despachosConvenio.empresaDuenaId, empresaId)));
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: "convenio.despachado",
      entidad: "despachos_convenio",
      entidadId: despachoId,
      detalle: `Pedido ${despacho.numeroPedido} de ${despacho.vendedoraNombre} despachado.`,
    });
  });
}

// Pasa un error de una función de base (RAISE EXCEPTION con mensaje para la
// persona) a ConvenioError; cualquier otro error se propaga tal cual.
const MENSAJES_SQL = ["Ese despacho no existe.", "Ese despacho ya no está pendiente.", "Ese despacho no está devuelto.", "Ese convenio ya no está activo.", "Elige el motivo.", "Escribe una nota para el motivo «Otro»."];
async function llamarFuncion(tx: Tx, consulta: ReturnType<typeof sql>): Promise<string> {
  try {
    const [fila] = (await tx.execute(consulta)) as unknown as { r: string }[];
    return fila.r;
  } catch (error) {
    const texto = `${(error as Error).message ?? ""} ${((error as { cause?: Error }).cause?.message ?? "")}`;
    const conocido = MENSAJES_SQL.find((m) => texto.includes(m));
    if (conocido) throw new ConvenioError(conocido);
    throw error;
  }
}

// DUEÑA: «No puedo despachar» (Refs #855). Devuelve a la tienda un despacho
// pendiente: libera lo apartado (el negativo desaparece) y guarda motivo,
// nota, quién y cuándo, todo en la función de base (una transacción).
// Idempotente: uno ya devuelto no hace nada. El permiso lo exige la acción.
export async function devolverDespachoConvenio(
  empresaId: string,
  usuarioId: string,
  despachoId: string,
  motivo: string,
  nota: string | null
): Promise<{ devuelto: boolean }> {
  if (!esUuid(despachoId)) throw new ConvenioError("Ese despacho no existe.");
  const invalido = validarDevolucion(motivo, nota);
  if (invalido) throw new ConvenioError(invalido);
  const notaLimpia = nota?.trim() ? nota.trim() : null;
  return dbComoEmpresa(empresaId, async (tx) => {
    const [despacho] = await tx
      .select({ numero: despachosConvenio.numeroPedido, vendedora: despachosConvenio.vendedoraNombre })
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.id, despachoId), eq(despachosConvenio.empresaDuenaId, empresaId)));
    if (!despacho) throw new ConvenioError("Ese despacho no existe.");
    const r = await llamarFuncion(tx, sql`select devolver_despacho_convenio(${despachoId}::uuid, ${motivo}, ${notaLimpia}, ${usuarioId}::uuid) as r`);
    if (r !== "devuelto") return { devuelto: false };
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: "convenio.no_despachado",
      entidad: "despachos_convenio",
      entidadId: despachoId,
      detalle: `Pedido ${despacho.numero} de ${despacho.vendedora} devuelto a la tienda (${motivo}).`,
    });
    return { devuelto: true };
  });
}

// VENDEDORA: decide qué hacer con un despacho devuelto por la dueña.
// «reenviar»: el MISMO registro vuelve a 'pendiente' y se reserva otra vez.
// «despachar_yo»: queda 'cancelado' (sin tocar stock); vuelve a sus
// Pendientes propios y el automático no lo reenvía (el registro sigue).
export async function resolverDevolucionConvenio(empresaId: string, usuarioId: string, despachoId: string, decision: "reenviar" | "despachar_yo"): Promise<{ cambiado: boolean }> {
  if (!esUuid(despachoId)) throw new ConvenioError("Ese despacho no existe.");
  return dbComoEmpresa(empresaId, async (tx) => {
    const [despacho] = await tx
      .select({ numero: despachosConvenio.numeroPedido })
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.id, despachoId), eq(despachosConvenio.empresaVendedoraId, empresaId)));
    if (!despacho) throw new ConvenioError("Ese despacho no existe.");
    const r =
      decision === "reenviar"
        ? await llamarFuncion(tx, sql`select reenviar_despacho_convenio(${despachoId}::uuid) as r`)
        : await llamarFuncion(tx, sql`select despachar_yo_convenio(${despachoId}::uuid) as r`);
    const cambiado = r === (decision === "reenviar" ? "pendiente" : "cancelado");
    if (cambiado) {
      await registrarAuditoria(tx, {
        empresaId,
        usuarioId,
        actorTipo: "persona",
        accion: decision === "reenviar" ? "convenio.reenviado" : "convenio.despacho_propio",
        entidad: "despachos_convenio",
        entidadId: despachoId,
        detalle: decision === "reenviar" ? `Pedido ${despacho.numero} enviado otra vez al convenio.` : `Pedido ${despacho.numero}: la tienda lo despacha ella misma.`,
      });
    }
    return { cambiado };
  });
}

// VENDEDORA: los despachos que la dueña devolvió y esperan su decisión, con
// el plazo de envío de ML (despachos_ml de la propia vendedora, su RLS).
export async function listarDevueltosComoVendedora(empresaId: string): Promise<{ despacho: DespachoConvenio; slaExpectedDate: Date | null }[]> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const cabeceras = await tx
      .select()
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), eq(despachosConvenio.estado, "devuelto")))
      .orderBy(asc(despachosConvenio.devueltoTs))
      .limit(100);
    const lista = await armarDespachos(tx, cabeceras);
    if (lista.length === 0) return [];
    const idsMl = lista.filter((d) => d.marketplace === "ml").map((d) => d.pedidoId);
    const idsFalabella = lista.filter((d) => d.marketplace === "falabella").map((d) => d.pedidoId);
    const envios =
      idsMl.length > 0
        ? await tx
            .select({ pedidoId: despachosMl.pedidoId, sla: despachosMl.slaExpectedDate, status: despachosMl.status })
            .from(despachosMl)
            .where(and(eq(despachosMl.empresaId, empresaId), inArray(despachosMl.pedidoId, idsMl)))
        : [];
    // Falabella: el plazo sale de PromisedShippingTime; si no viene, «Sin plazo».
    const ordenesFalabella =
      idsFalabella.length > 0
        ? await tx
            .select({ id: pedidosFalabella.id, items: pedidosFalabella.items })
            .from(pedidosFalabella)
            .where(and(eq(pedidosFalabella.empresaId, empresaId), inArray(pedidosFalabella.id, idsFalabella)))
        : [];
    const salida: { despacho: DespachoConvenio; slaExpectedDate: Date | null }[] = [];
    for (const d of lista) {
      if (d.marketplace === "falabella") {
        const orden = ordenesFalabella.find((o) => o.id === d.pedidoId);
        salida.push({ despacho: d, slaExpectedDate: orden ? plazoFalabella(orden.items) : null });
        continue;
      }
      const envio = envios.find((e) => e.pedidoId === d.pedidoId);
      // Si el envío de ML ya salió, la tienda ya lo resolvió por su cuenta: no
      // se muestra en el bloque rojo.
      if (envio && (envio.status === "shipped" || envio.status === "delivered")) continue;
      salida.push({ despacho: d, slaExpectedDate: envio?.sla ?? null });
    }
    return salida;
  });
}
