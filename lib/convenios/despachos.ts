import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { conveniosBodega, cuentasMl, despachoConvenioItems, despachosConvenio, despachosMl, pedidoItems, pedidos, pedidosFinanzas, skus } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { requierePermiso } from "@/lib/permisos";
import { claveSkuFoto, fotosPorCodigoSku } from "@/lib/pedidos/fotos-sku";
import { esUuid } from "@/lib/inventario/calculos";
import { aplicarMovimientosTx } from "@/lib/inventario/movimientos";
import type { DespachoParaGuia } from "@/lib/ml/despachos";
import { ConvenioError } from "./bodegas";
import { agruparLineasConvenio, validarDevolucion, type MotivoDevolucionConvenio } from "./reglas";

// Convenios entre empresas (28-nov) — despachar la venta de una empresa
// vendedora desde la bodega de la dueña. Decisión de Mateo: las dos partes
// ven todo (pedido, SKU, cantidades y precio); lo que no existe es acceso
// a las demás ventas de la otra empresa.

export type LineaDespachoConvenio = { sku: string; titulo: string | null; cantidad: number; precioUnitario: string | null };
export type EstadoDespachoConvenio = "pendiente" | "despachado" | "cancelado" | "devuelto";
export type DespachoConvenio = {
  id: string;
  convenioId: string;
  bodegaId: string;
  empresaDuenaId: string;
  empresaVendedoraId: string;
  vendedoraNombre: string;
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

    const insertado = await tx
      .insert(despachosConvenio)
      .values({
        convenioId: convenio.id,
        bodegaId: convenio.bodegaId,
        empresaDuenaId: convenio.empresaDuenaId,
        empresaVendedoraId: empresaId,
        pedidoId: pedido.id,
        numeroPedido: numero,
        tipoEnvio: envio?.tipo ?? null,
        vendedoraNombre: convenio.vendedoraNombre,
        creadoPor: usuarioId,
      })
      .onConflictDoNothing()
      .returning({ id: despachosConvenio.id });
    if (insertado.length === 0) {
      if (opciones.automatico) return { despachoId: null, yaExistia: true };
      throw new ConvenioError("Ese pedido ya se envió a un convenio.");
    }
    const despachoId = insertado[0].id;
    await tx.insert(despachoConvenioItems).values(
      lineas.map((l) => ({
        despachoId,
        empresaDuenaId: convenio.empresaDuenaId,
        empresaVendedoraId: empresaId,
        sku: l.sku,
        titulo: detalle.get(l.sku)?.titulo ?? null,
        cantidad: l.cantidad,
        precioUnitario: detalle.get(l.sku)?.precio ?? null,
      }))
    );
    // Apartar el stock de la dueña AL ENTRAR la orden (Refs #855), en la misma
    // transacción. reservar_stock_convenio bloquea (FOR UPDATE) el saldo antes de
    // leer el disponible, así dos órdenes simultáneas por la última unidad se
    // serializan. Regla de Sharel (4-dic, orden 2000019990142964): el despacho
    // se crea SIEMPRE, también en el camino automático; la falta de stock ya
    // no lo revierte. La reserva deja el saldo en negativo y la tarjeta avisa
    // «Sin stock, escalar a la tienda». Solo queda sin reserva si algún SKU no
    // existe (o es kit) en la dueña: la salida se descuenta al marcar
    // despachado. Cualquier error SQL se propaga: no se esconde.
    await tx.execute(sql`select reservar_stock_convenio(${despachoId}::uuid) as reservar`);
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: opciones.automatico ? "sistema" : "persona",
      accion: opciones.automatico ? "convenio.pedido_enviado_automatico" : "convenio.pedido_enviado",
      entidad: "despachos_convenio",
      entidadId: despachoId,
      detalle: opciones.automatico
        ? `Despachado automáticamente al convenio con ${convenio.duenaNombre} (${convenio.bodegaNombre}).`
        : `Pedido ${numero} enviado al convenio con ${convenio.duenaNombre} (${convenio.bodegaNombre}).`,
    });
    return { despachoId, yaExistia: false };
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
    return armarDespachos(tx, cabeceras);
  });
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
  for (const d of despachos) {
    skusPorPedido.set(`${d.empresaVendedoraId}:${d.pedidoId}`, new Set(d.lineas.map((l) => l.sku.trim().toUpperCase())));
    if (d.empresaDuenaId !== empresaId) continue;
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
      .where(and(eq(despachosConvenio.id, despachoConvenioId), eq(despachosConvenio.empresaDuenaId, empresaDuenaId)));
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
export async function listarDespachosConvenioDePedidos(empresaId: string, numerosPedido: string[]): Promise<Map<string, DespachoConvenio>> {
  if (numerosPedido.length === 0) return new Map();
  return dbComoEmpresa(empresaId, async (tx) => {
    const cabeceras = await tx
      .select()
      .from(despachosConvenio)
      .where(and(eq(despachosConvenio.empresaVendedoraId, empresaId), inArray(despachosConvenio.numeroPedido, numerosPedido)));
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
        .select({ id: skus.id, codigo: skus.codigo, esKit: skus.esKit })
        .from(skus)
        .where(and(eq(skus.empresaId, empresaId), inArray(sql`upper(${skus.codigo})`, codigos)));
      const porCodigo = new Map(propios.map((s) => [s.codigo.toUpperCase(), s]));
      const faltantes = codigos.filter((c) => !porCodigo.has(c));
      if (faltantes.length > 0) throw new ConvenioError(`Estos SKU no existen en tu inventario: ${faltantes.join(", ")}. Créalos antes de despachar.`);
      if (items.some((i) => porCodigo.get(i.sku)?.esKit)) throw new ConvenioError("Un kit no se puede despachar por convenio: usa sus componentes.");

      await aplicarMovimientosTx(tx, empresaId, {
        claveIdempotencia: `convenio:${despachoId}:salida`,
        origen: "convenio",
        referenciaId: despachoId,
        actor: { tipo: "persona", usuarioId },
        nota: `Venta de ${despacho.vendedoraNombre} · pedido ${despacho.numeroPedido}`,
        lineas: items.map((i) => ({ tipo: "salida" as const, bodegaId: despacho.bodegaId, skuId: porCodigo.get(i.sku)!.id, cantidad: i.cantidad })),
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

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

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
    const envios = await tx
      .select({ pedidoId: despachosMl.pedidoId, sla: despachosMl.slaExpectedDate })
      .from(despachosMl)
      .where(and(eq(despachosMl.empresaId, empresaId), inArray(despachosMl.pedidoId, lista.map((d) => d.pedidoId))));
    return lista.map((d) => ({ despacho: d, slaExpectedDate: envios.find((e) => e.pedidoId === d.pedidoId)?.sla ?? null }));
  });
}
