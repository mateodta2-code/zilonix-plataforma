import { and, eq, inArray, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { conveniosBodega, skus, stockBodega } from "@/db/schema";
import type { DespachoConvenio } from "./despachos";

// Regla de Sharel (4-dic, orden 2000019990142964): todo pedido de una
// vendedora con convenio de bodega activo llega a la dueña aunque no haya
// stock. La tarjeta lo avisa con una etiqueta que se CALCULA al mostrar (no
// hay columna nueva): así refleja el saldo de hoy, no el del momento en que
// entró la orden — una entrada posterior que neutraliza el negativo apaga
// el aviso sola.
export type AlertaStockConvenio = "sin_stock" | "sku_no_existe";

export const ETIQUETA_ALERTA_STOCK_CONVENIO: Record<AlertaStockConvenio, string> = {
  sin_stock: "Sin stock, escalar a la tienda",
  sku_no_existe: "SKU no existe en la bodega",
};

type DespachoParaAlerta = Pick<DespachoConvenio, "estado" | "stockReserva" | "lineas">;

// Pura. `disponible` devuelve el disponible de HOY del SKU (en mayúscula) en
// la bodega del convenio, o undefined si el SKU no existe (o es kit) en la
// dueña — el mismo criterio de _reservar_stock_convenio para 'sin_sku'.
export function alertaStockConvenio(d: DespachoParaAlerta, disponible: (sku: string) => number | undefined): AlertaStockConvenio | null {
  if (d.estado !== "pendiente") return null;
  const saldos = d.lineas.map((l) => ({ cantidad: l.cantidad, disponible: disponible(l.sku.trim().toUpperCase()) }));
  if (saldos.some((s) => s.disponible === undefined)) return "sku_no_existe";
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
    const codigos = [...new Set(aRevisar.flatMap((d) => d.lineas.map((l) => l.sku.trim().toUpperCase())))];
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

// VENDEDORA: no ve el inventario de la dueña; lo lee por
// stock_bodega_convenio() (SECURITY DEFINER, solo convenios de bodega
// ACTIVOS de la sesión, y ya incluye los SKU de sus despachos). Un convenio
// pausado o de proveedor no se evalúa: no hay saldo que mostrar.
export async function alertasStockConvenioComoVendedora(empresaId: string, despachos: DespachoConvenio[]): Promise<Map<string, AlertaStockConvenio>> {
  const salida = new Map<string, AlertaStockConvenio>();
  const pendientes = despachos.filter((d) => d.estado === "pendiente" && d.empresaVendedoraId === empresaId);
  if (pendientes.length === 0) return salida;
  return dbComoEmpresa(empresaId, async (tx) => {
    const activos = await tx
      .select({ id: conveniosBodega.id })
      .from(conveniosBodega)
      .where(and(eq(conveniosBodega.empresaVendedoraId, empresaId), eq(conveniosBodega.estado, "activo"), eq(conveniosBodega.modo, "bodega")));
    const deBodega = new Set(activos.map((c) => c.id));
    const aRevisar = pendientes.filter((d) => deBodega.has(d.convenioId));
    if (aRevisar.length === 0) return salida;
    const filas = (await tx.execute(sql`select bodega_id, sku, disponible from stock_bodega_convenio()`)) as unknown as { bodega_id: string; sku: string; disponible: number | string }[];
    const saldoPor = new Map(filas.map((f) => [`${f.bodega_id}:${f.sku.trim().toUpperCase()}`, Number(f.disponible)]));
    for (const d of aRevisar) {
      const alerta = alertaStockConvenio(d, (sku) => saldoPor.get(`${d.bodegaId}:${sku}`));
      if (alerta) salida.set(d.id, alerta);
    }
    return salida;
  });
}
