import { and, eq, inArray, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { conveniosBodega, costosSku, skus, stockBodega } from "@/db/schema";
import type { DespachoConvenio } from "./despachos";
import { stockConvenioParaLineas } from "./stock-lineas";

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

// Regla de Sharel (4-dic, orden 2000019990142964): todo pedido de una
// vendedora con convenio de bodega activo llega a la dueña aunque no haya
// stock. La tarjeta lo avisa con una etiqueta que se CALCULA al mostrar (no
// hay columna nueva): así refleja el saldo de hoy, no el del momento en que
// entró la orden — una entrada posterior que neutraliza el negativo apaga
// el aviso sola.
export type AlertaStockConvenio = "sin_stock" | "sku_no_existe" | "kit_sin_componentes" | "kit_anidado";

export const ETIQUETA_ALERTA_STOCK_CONVENIO: Record<AlertaStockConvenio, string> = {
  sin_stock: "Sin stock, escalar a la tienda",
  sku_no_existe: "SKU no existe en la bodega",
  // Kits (Refs #855, 5-dic): el despacho quedó sin reserva porque el kit no
  // tiene kit_componentes en la dueña.
  kit_sin_componentes: "Kit sin componentes en la bodega",
  // Kit con otro kit adentro: no se despieza en cadena; va sin reserva.
  kit_anidado: "Kit con otro kit adentro: no se puede despiezar",
};

type DespachoParaAlerta = Pick<DespachoConvenio, "estado" | "stockReserva" | "lineas">;

// Pura. `disponible` devuelve el disponible de HOY del SKU (en mayúscula) en
// la bodega del convenio, o undefined si el SKU no existe (o es kit) en la
// dueña — el mismo criterio de _reservar_stock_convenio para 'sin_sku'.
// Una línea kit (con `piezas` o `kitSinComponentes`, vista de la dueña) se
// revisa por sus componentes, sumando un componente repetido.
export function alertaStockConvenio(d: DespachoParaAlerta, disponible: (sku: string) => number | undefined): AlertaStockConvenio | null {
  if (d.estado !== "pendiente") return null;
  const porSku = new Map<string, number>();
  let kitSinComponentes = false;
  let kitAnidado = false;
  for (const l of d.lineas) {
    if (l.kitSinComponentes) kitSinComponentes = true;
    if (l.kitAnidado) kitAnidado = true;
    for (const p of l.piezas ?? (l.kitSinComponentes || l.kitAnidado ? [] : [{ sku: l.sku, cantidad: l.cantidad }])) {
      const sku = p.sku.trim().toUpperCase();
      porSku.set(sku, (porSku.get(sku) ?? 0) + p.cantidad);
    }
  }
  const saldos = [...porSku].map(([sku, cantidad]) => ({ cantidad, disponible: disponible(sku) }));
  if (saldos.some((s) => s.disponible === undefined)) return "sku_no_existe";
  if (kitSinComponentes) return "kit_sin_componentes";
  if (kitAnidado) return "kit_anidado";
  // Reservado: lo apartado ya bajó el disponible; negativo = faltan unidades.
  if (d.stockReserva === "reservado") return saldos.some((s) => s.disponible! < 0) ? "sin_stock" : null;
  // Sin reserva (despacho anterior a la reserva, o mientras la base aún
  // rechaza el negativo): la salida se descuenta al despachar, así que falta
  // stock si el disponible no alcanza la cantidad.
  if (d.stockReserva === "sin_reserva") return saldos.some((s) => s.disponible! < s.cantidad) ? "sin_stock" : null;
  return null;
}

// DUEÑA: lee SU propio inventario bajo su RLS (empresa_id explícito). Solo
// despachos pendientes de convenios de BODEGA suyos: en modo proveedor la
// mercancía no vive en su inventario.
export async function alertasStockConvenioComoDuena(empresaId: string, despachos: DespachoConvenio[]): Promise<Map<string, AlertaStockConvenio>> {
  const salida = new Map<string, AlertaStockConvenio>();
  const pendientes = despachos.filter((d) => d.estado === "pendiente" && d.empresaDuenaId === empresaId);
  if (pendientes.length === 0) return salida;
  return dbComoEmpresa(empresaId, async (tx) => {
    const modos = await tx
      .select({ id: conveniosBodega.id, modo: conveniosBodega.modo })
      .from(conveniosBodega)
      .where(and(eq(conveniosBodega.empresaDuenaId, empresaId), inArray(conveniosBodega.id, [...new Set(pendientes.map((d) => d.convenioId))])));
    const deBodega = new Set(modos.filter((m) => m.modo === "bodega").map((m) => m.id));
    const aRevisar = pendientes.filter((d) => deBodega.has(d.convenioId));
    if (aRevisar.length === 0) return salida;
    const codigos = [...new Set(aRevisar.flatMap((d) => d.lineas.flatMap((l) => (l.piezas ?? [l]).map((p) => p.sku.trim().toUpperCase()))))];
    const propios = await tx
      .select({ id: skus.id, codigo: skus.codigo })
      .from(skus)
      .where(and(eq(skus.empresaId, empresaId), eq(skus.esKit, false), inArray(sql`upper(${skus.codigo})`, codigos)));
    const idPorCodigo = new Map(propios.map((s) => [s.codigo.toUpperCase(), s.id]));
    const saldos =
      propios.length === 0
        ? []
        : await tx
            .select({ bodegaId: stockBodega.bodegaId, skuId: stockBodega.skuId, disponible: stockBodega.disponible })
            .from(stockBodega)
            .where(and(eq(stockBodega.empresaId, empresaId), inArray(stockBodega.skuId, propios.map((s) => s.id)), inArray(stockBodega.bodegaId, [...new Set(aRevisar.map((d) => d.bodegaId))])));
    const saldoPor = new Map(saldos.map((s) => [`${s.bodegaId}:${s.skuId}`, s.disponible]));
    for (const d of aRevisar) {
      const alerta = alertaStockConvenio(d, (sku) => {
        const skuId = idPorCodigo.get(sku);
        return skuId === undefined ? undefined : (saldoPor.get(`${d.bodegaId}:${skuId}`) ?? 0);
      });
      if (alerta) salida.set(d.id, alerta);
    }
    return salida;
  });
}

// Saldo de HOY de los SKU de varios despachos, por convenio, leído por la
// VENDEDORA con stock_convenio_para_lineas() (busca en los skus de la dueña,
// no en la maestra: Refs #855, orden 2000019998006962). Clave «convenio:SKU».
async function saldosComoVendedora(tx: Tx, despachos: DespachoConvenio[]): Promise<Map<string, number>> {
  const porConvenio = new Map<string, string[]>();
  for (const d of despachos) porConvenio.set(d.convenioId, [...(porConvenio.get(d.convenioId) ?? []), ...d.lineas.map((l) => l.sku)]);
  const saldos = new Map<string, number>();
  for (const [convenioId, codigos] of porConvenio) {
    for (const [sku, disponible] of await stockConvenioParaLineas(tx, convenioId, codigos)) saldos.set(`${convenioId}:${sku}`, disponible);
  }
  return saldos;
}

async function conveniosBodegaActivos(tx: Tx, empresaId: string): Promise<Set<string>> {
  const activos = await tx
    .select({ id: conveniosBodega.id })
    .from(conveniosBodega)
    .where(and(eq(conveniosBodega.empresaVendedoraId, empresaId), eq(conveniosBodega.estado, "activo"), eq(conveniosBodega.modo, "bodega")));
  return new Set(activos.map((c) => c.id));
}

// VENDEDORA: no ve el inventario de la dueña; lo lee por
// stock_convenio_para_lineas() (SECURITY DEFINER, solo convenios de bodega
// ACTIVOS de la sesión y solo los SKU del despacho). Un convenio pausado o de
// proveedor no se evalúa: no hay saldo que mostrar. «SKU no existe en la
// bodega» sale solo si la DUEÑA no tiene el código (no si falta en la maestra
// de la vendedora: eso es «Agrega este SKU a tu tabla maestra»).
export async function alertasStockConvenioComoVendedora(empresaId: string, despachos: DespachoConvenio[]): Promise<Map<string, AlertaStockConvenio>> {
  const salida = new Map<string, AlertaStockConvenio>();
  const pendientes = despachos.filter((d) => d.estado === "pendiente" && d.empresaVendedoraId === empresaId);
  if (pendientes.length === 0) return salida;
  return dbComoEmpresa(empresaId, async (tx) => {
    const deBodega = await conveniosBodegaActivos(tx, empresaId);
    const aRevisar = pendientes.filter((d) => deBodega.has(d.convenioId));
    if (aRevisar.length === 0) return salida;
    const saldoPor = await saldosComoVendedora(tx, aRevisar);
    for (const d of aRevisar) {
      const alerta = alertaStockConvenio(d, (sku) => saldoPor.get(`${d.convenioId}:${sku}`));
      if (alerta) salida.set(d.id, alerta);
    }
    return salida;
  });
}

// ---------------------------------------------------------------------------
// SKU que la dueña SÍ tiene pero que no están en la maestra de la vendedora
// (Refs #855, orden 2000019998006962 de Mango, SKU FULFAR6020). El pedido se
// despacha y reserva igual; a la vendedora se le pide organizar su maestra
// (costos_sku) para ver ese SKU en «Stock en bodegas con convenio» y en la
// publicación. Se calcula al mostrar: sin columna nueva. La dueña no lo ve.
// ---------------------------------------------------------------------------
export const ETIQUETA_SKU_SIN_MAESTRA = "Agrega este SKU a tu tabla maestra";

export type SkuSinMaestra = { sku: string; nombre: string | null; numeroPedido: string };

// Pura: SKU de los despachos (de convenios de bodega activos) que la dueña
// tiene (`existeEnDuena`) y que no están en la maestra. Uno por código, con el
// pedido más reciente donde apareció (los despachos llegan del más nuevo al
// más viejo).
export function skusSinMaestra(
  despachos: Pick<DespachoConvenio, "convenioId" | "numeroPedido" | "lineas">[],
  enMaestra: Set<string>,
  existeEnDuena: (convenioId: string, sku: string) => boolean
): SkuSinMaestra[] {
  const vistos = new Map<string, SkuSinMaestra>();
  for (const d of despachos) {
    for (const l of d.lineas) {
      const sku = l.sku.trim().toUpperCase();
      if (!sku || vistos.has(sku) || enMaestra.has(sku) || !existeEnDuena(d.convenioId, sku)) continue;
      vistos.set(sku, { sku, nombre: l.titulo, numeroPedido: d.numeroPedido });
    }
  }
  return [...vistos.values()];
}

async function analizarSinMaestra(tx: Tx, empresaId: string, despachos: DespachoConvenio[]): Promise<Map<string, SkuSinMaestra[]>> {
  const salida = new Map<string, SkuSinMaestra[]>();
  const deBodega = await conveniosBodegaActivos(tx, empresaId);
  const aRevisar = despachos.filter((d) => d.empresaVendedoraId === empresaId && d.estado !== "cancelado" && deBodega.has(d.convenioId));
  if (aRevisar.length === 0) return salida;
  const codigos = [...new Set(aRevisar.flatMap((d) => d.lineas.map((l) => l.sku.trim().toUpperCase())).filter(Boolean))];
  const maestra = await tx
    .select({ sku: costosSku.skuCodigo })
    .from(costosSku)
    .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, codigos)));
  const enMaestra = new Set(maestra.map((m) => m.sku.trim().toUpperCase()));
  const faltantes = aRevisar.filter((d) => d.lineas.some((l) => !enMaestra.has(l.sku.trim().toUpperCase())));
  if (faltantes.length === 0) return salida;
  const saldos = await saldosComoVendedora(tx, faltantes);
  for (const d of faltantes) {
    const lista = skusSinMaestra([d], enMaestra, (convenioId, sku) => saldos.has(`${convenioId}:${sku}`));
    if (lista.length > 0) salida.set(d.id, lista);
  }
  return salida;
}

// Tarjeta de la vendedora en Despachos: por despacho, los códigos a agregar.
export async function skusSinMaestraPorDespacho(empresaId: string, despachos: DespachoConvenio[]): Promise<Map<string, string[]>> {
  if (despachos.length === 0) return new Map();
  const porDespacho = await dbComoEmpresa(empresaId, (tx) => analizarSinMaestra(tx, empresaId, despachos));
  return new Map([...porDespacho].map(([id, lista]) => [id, lista.map((s) => s.sku)]));
}

// Configuración → Bodegas (vendedora): lista de SKU pendientes por organizar,
// sobre sus despachos de convenio más recientes.
export async function skusPendientesDeMaestra(empresaId: string, despachos: DespachoConvenio[]): Promise<SkuSinMaestra[]> {
  if (despachos.length === 0) return [];
  const porDespacho = await dbComoEmpresa(empresaId, (tx) => analizarSinMaestra(tx, empresaId, despachos));
  // Uno por código, con el pedido más reciente donde apareció.
  const ordenados = despachos.filter((d) => porDespacho.has(d.id)).sort((a, b) => b.creadoTs.getTime() - a.creadoTs.getTime());
  const vistos = new Map<string, SkuSinMaestra>();
  for (const d of ordenados) for (const s of porDespacho.get(d.id)!) if (!vistos.has(s.sku)) vistos.set(s.sku, s);
  return [...vistos.values()];
}
