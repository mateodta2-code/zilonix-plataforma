import { and, eq, isNull, sql } from "drizzle-orm";
import type { db } from "@/db";
import { conveniosBodega, despachoConvenioItems, despachosConvenio, skus } from "@/db/schema";
import { disponiblePublicadoTx } from "@/lib/inventario/stock";

// Fase A1 de stock en Falabella (2-dic-2026, Refs #847) — SOLO LECTURA.
// Stock real por código de SKU normalizado (upper(btrim)), en dos partes
// que el panel muestra por separado:
// - propio: el disponible que cuenta para publicar (disponiblePublicadoTx,
//   de Inventario; solo se importa).
// - convenio: lo que la vendedora puede vender de bodegas con convenio
//   ACTIVO en modo 'bodega', según stock_bodega_convenio() (no se cambia),
//   menos lo que ella misma ya mandó a despachar y sigue pendiente.
// Se llama dentro de dbComoEmpresa(empresaId, ...).

type Tx = typeof db;

export type StockRealSku = { propio: number; convenio: number };

export type StockReal = {
  porCodigo: Map<string, StockRealSku>;
  // Códigos (normalizados) de los SKU no archivados del inventario: el
  // respaldo (4) del cruce.
  codigosInventario: Set<string>;
  // Con un convenio activo en modo 'proveedor' ese stock no se controla en
  // Seller: el panel lo dice con una nota fija y no se inventa nada.
  hayConvenioProveedor: boolean;
};

const normalizar = (s: string) => s.trim().toUpperCase();

export async function stockRealPorSku(tx: Tx, empresaId: string): Promise<StockReal> {
  const porCodigo = new Map<string, StockRealSku>();
  const entrada = (codigo: string) => {
    let e = porCodigo.get(codigo);
    if (!e) porCodigo.set(codigo, (e = { propio: 0, convenio: 0 }));
    return e;
  };

  // Propio.
  const propios = await tx
    .select({ id: skus.id, codigo: skus.codigo })
    .from(skus)
    .where(and(eq(skus.empresaId, empresaId), isNull(skus.archivadoEn)));
  const disponibles = await disponiblePublicadoTx(
    tx,
    empresaId,
    propios.map((s) => s.id)
  );
  const codigosInventario = new Set<string>();
  for (const s of propios) {
    const codigo = normalizar(s.codigo);
    if (!codigo) continue;
    codigosInventario.add(codigo);
    // disponiblePublicadoTx ya lleva cada bodega a 0; el piso aquí es por SKU.
    entrada(codigo).propio += Math.max(0, disponibles.get(s.id) ?? 0);
  }

  // Convenio (modo bodega). La función ya filtra convenio activo, modo
  // 'bodega' y solo los SKU de esta vendedora.
  const r = await tx.execute(sql`select bodega_id, sku, disponible from stock_bodega_convenio()`);
  const filasConvenio = r as unknown as { bodega_id: string; sku: string; disponible: number | string }[];
  if (filasConvenio.length > 0) {
    // Pendiente de despachar de ESTA vendedora, por bodega y SKU. La
    // vendedora los lee con su sesión RLS (despacho_convenio_ver y
    // despacho_convenio_items_ver la dejan ver lo suyo).
    const pendientes = await tx
      .select({
        bodegaId: despachosConvenio.bodegaId,
        sku: despachoConvenioItems.sku,
        cantidad: sql<number>`coalesce(sum(${despachoConvenioItems.cantidad}), 0)::int`,
      })
      .from(despachoConvenioItems)
      .innerJoin(despachosConvenio, eq(despachosConvenio.id, despachoConvenioItems.despachoId))
      .where(
        and(
          eq(despachosConvenio.empresaVendedoraId, empresaId),
          eq(despachoConvenioItems.empresaVendedoraId, empresaId),
          eq(despachosConvenio.estado, "pendiente")
        )
      )
      .groupBy(despachosConvenio.bodegaId, despachoConvenioItems.sku);
    const pendientePor = new Map<string, number>();
    for (const p of pendientes) {
      const clave = `${p.bodegaId}|${normalizar(p.sku)}`;
      pendientePor.set(clave, (pendientePor.get(clave) ?? 0) + Number(p.cantidad));
    }
    for (const f of filasConvenio) {
      const codigo = normalizar(f.sku);
      if (!codigo) continue;
      // Piso en 0 por bodega: lo pendiente de una bodega no se descuenta de otra.
      const neto = Math.max(0, Number(f.disponible) - (pendientePor.get(`${f.bodega_id}|${codigo}`) ?? 0));
      entrada(codigo).convenio += neto;
    }
  }

  const proveedor = await tx
    .select({ id: conveniosBodega.id })
    .from(conveniosBodega)
    .where(and(eq(conveniosBodega.empresaVendedoraId, empresaId), eq(conveniosBodega.estado, "activo"), eq(conveniosBodega.modo, "proveedor")))
    .limit(1);

  return { porCodigo, codigosInventario, hayConvenioProveedor: proveedor.length > 0 };
}
