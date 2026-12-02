import { and, eq, inArray, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku } from "@/db/schema";
import { requierePermiso } from "@/lib/permisos";
import { claveSkuFoto, fotoMostrable, fotosPorCodigoSku } from "@/lib/pedidos/fotos-sku";

// Stock de la bodega con convenio, visto por la vendedora (1-dic, Refs #830).
// Solo lectura. El filtro (convenio activo, modo bodega, solo SUS SKU) vive
// en una sola función de base: stock_bodega_convenio() en db/rls-setup.sql.
// Esa función nunca devuelve costos de la dueña. «Mi costo» sale de la
// maestra de la PROPIA vendedora (costos_sku), leída con su sesión RLS.

export type FilaStockConvenio = {
  bodegaId: string;
  bodegaNombre: string;
  duenaNombre: string;
  sku: string;
  nombre: string;
  disponible: number;
  fotoUrl: string | null;
  // Costo de compra de la maestra de la vendedora; null = sin costo cargado.
  miCosto: number | null;
};

type FilaBase = { bodega_id: string; bodega_nombre: string; duena_nombre: string; sku: string; nombre: string; disponible: number | string; foto_url: string | null };

export async function stockEnBodegasConConvenio(usuarioId: string, empresaId: string): Promise<FilaStockConvenio[]> {
  await requierePermiso(usuarioId, empresaId, "configuracion", "consultar");
  return dbComoEmpresa(empresaId, async (tx) => {
    const r = await tx.execute(sql`select bodega_id, bodega_nombre, duena_nombre, sku, nombre, disponible, foto_url from stock_bodega_convenio()`);
    const filas = r as unknown as FilaBase[];
    if (filas.length === 0) return [];

    // costos_sku.sku_codigo ya está en upper(btrim): se cruza igual.
    const codigos = [...new Set(filas.map((f) => f.sku.trim().toUpperCase()))];
    const costos = await tx
      .select({ sku: costosSku.skuCodigo, costo: costosSku.costo })
      .from(costosSku)
      .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, codigos)));
    const costoPorSku = new Map(costos.map((c) => [c.sku, c.costo === null ? null : Number(c.costo)]));

    // Foto: la de la dueña si es mostrable; si no, la del SKU propio de la vendedora.
    const fotosPropias = await fotosPorCodigoSku(
      tx,
      empresaId,
      filas.filter((f) => fotoMostrable(f.foto_url) === null).map((f) => f.sku)
    );

    return filas.map((f) => {
      const clave = claveSkuFoto(f.sku);
      return {
        bodegaId: f.bodega_id,
        bodegaNombre: f.bodega_nombre,
        duenaNombre: f.duena_nombre,
        sku: f.sku,
        nombre: f.nombre,
        disponible: Number(f.disponible),
        fotoUrl: fotoMostrable(f.foto_url) ?? (clave ? (fotosPropias.get(clave) ?? null) : null),
        miCosto: costoPorSku.get(f.sku.trim().toUpperCase()) ?? null,
      };
    });
  });
}
