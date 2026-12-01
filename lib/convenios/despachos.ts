import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { conveniosBodega, despachoConvenioItems, despachosConvenio, despachosMl, pedidoItems, pedidos, skus } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { esUuid } from "@/lib/inventario/calculos";
import { aplicarMovimientosTx } from "@/lib/inventario/movimientos";
import { ConvenioError } from "./bodegas";
import { agruparLineasConvenio } from "./reglas";

// Convenios entre empresas (28-nov) — despachar la venta de una empresa
// vendedora desde la bodega de la dueña. Decisión de Mateo: las dos partes
// ven todo (pedido, SKU, cantidades y precio); lo que no existe es acceso
// a las demás ventas de la otra empresa.

export type LineaDespachoConvenio = { sku: string; titulo: string | null; cantidad: number; precioUnitario: string | null };
export type DespachoConvenio = {
  id: string;
  convenioId: string;
  bodegaId: string;
  empresaDuenaId: string;
  empresaVendedoraId: string;
  vendedoraNombre: string;
  numeroPedido: string;
  tipoEnvio: string | null;
  estado: "pendiente" | "despachado";
  guia: string | null;
  creadoTs: Date;
  despachadoTs: Date | null;
  lineas: LineaDespachoConvenio[];
};

// VENDEDORA: copia su pedido (SKU, cantidad, título y precio de venta; nunca
// datos del comprador) al convenio activo elegido. Un pedido se envía una vez.
// En un convenio de PROVEEDOR (Refs #830) el precio NO se copia (queda null):
// el proveedor no debe ver el margen del comercio. El de bodega sí lo copia
// (decisión de Mateo, 28-nov). Aún no se filtra por costos_sku.tercero_id:
// el pedido se manda entero (el filtro por proveedor llega en otro PR).
export async function enviarPedidoAConvenio(empresaId: string, usuarioId: string, pedidoIdExterno: string, convenioId: string): Promise<{ despachoId: string }> {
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
    if (insertado.length === 0) throw new ConvenioError("Ese pedido ya se envió a un convenio.");
    const despachoId = insertado[0].id;
    await tx.insert(despachoConvenioItems).values(
      lineas.map((l) => ({
        despachoId,
        empresaDuenaId: convenio.empresaDuenaId,
        empresaVendedoraId: empresaId,
        sku: l.sku,
        titulo: detalle.get(l.sku)?.titulo ?? null,
        cantidad: l.cantidad,
        precioUnitario: convenio.modo === "proveedor" ? null : (detalle.get(l.sku)?.precio ?? null),
      }))
    );
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: "convenio.pedido_enviado",
      entidad: "despachos_convenio",
      entidadId: despachoId,
      detalle: `Pedido ${numero} enviado al convenio con ${convenio.duenaNombre} (${convenio.bodegaNombre}).`,
    });
    return { despachoId };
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
    numeroPedido: c.numeroPedido,
    tipoEnvio: c.tipoEnvio,
    estado: c.estado as "pendiente" | "despachado",
    guia: c.guia,
    creadoTs: c.creadoTs,
    despachadoTs: c.despachadoTs,
    lineas: porDespacho.get(c.id) ?? [],
  }));
}

// DUEÑA: las ventas de otros vendedores que salen de sus bodegas.
export async function listarDespachosConvenioComoDuena(empresaId: string, filtro: { estado?: "pendiente" | "despachado" } = {}, limite = 200): Promise<DespachoConvenio[]> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const condiciones = [eq(despachosConvenio.empresaDuenaId, empresaId)];
    if (filtro.estado) condiciones.push(eq(despachosConvenio.estado, filtro.estado));
    const cabeceras = await tx
      .select()
      .from(despachosConvenio)
      .where(and(...condiciones))
      .orderBy(asc(despachosConvenio.estado), desc(despachosConvenio.creadoTs))
      .limit(limite);
    return armarDespachos(tx, cabeceras);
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
    const [convenio] = await tx
      .select({ modo: conveniosBodega.modo })
      .from(conveniosBodega)
      .where(and(eq(conveniosBodega.id, despacho.convenioId), eq(conveniosBodega.empresaDuenaId, empresaId)));
    if (!convenio) throw new ConvenioError("Ese despacho no existe.");

    if (convenio.modo !== "proveedor") {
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
