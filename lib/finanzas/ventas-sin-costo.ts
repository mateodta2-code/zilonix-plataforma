// Recuadro «ventas sin costo» de Finanzas → Ventas (Sharel, 3-dic-2026).
// Ventas y utilidad lee la foto CONGELADA (pedido_items.costo_congelado),
// no la maestra: una venta importada antes de cargar el costo (o antes de
// que FULBEN5952X25 se leyera como FULBEN5952 × 25) sigue «sin costo»
// aunque hoy la maestra ya lo resuelva. Esto dice cuáles de esos SKU ya
// tienen costo en la maestra, para que el recuadro mande a «Aplicar costo
// de la maestra» / «Recalcular costo» y no solo a «Cargar costo».
//
// Solo lectura, con la misma regla del congelado (resolverCostoSku): fila
// exacta con costo o combo con todas sus bases con costo. Permiso
// finanzas.consultar primero y RLS de la empresa: los códigos van como
// parámetros de inArray, nunca como texto pegado al SQL.

import { and, eq, inArray } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku } from "@/db/schema";
import { requierePermiso } from "@/lib/permisos";
import { trozos } from "./aplicar-costos-maestra";
import { codigosParaMaestra, skusConCostoEnMaestra, type MaestraSku } from "./combo-sku";

export async function leerSkusConCostoEnMaestra(empresaId: string, usuarioId: string, skus: readonly string[]): Promise<Set<string>> {
  await requierePermiso(usuarioId, empresaId, "finanzas", "consultar");
  const unicos = [...new Set(skus)];
  if (unicos.length === 0) return new Set();
  const maestra = new Map<string, MaestraSku>();
  await dbComoEmpresa(empresaId, async (tx) => {
    for (const trozo of trozos(codigosParaMaestra(unicos))) {
      const filas = await tx
        .select({ sku: costosSku.skuCodigo, costo: costosSku.costo })
        .from(costosSku)
        .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, trozo)));
      // Empaque y envío no cambian si hay costo o no: no se leen.
      for (const f of filas) maestra.set(f.sku, { costo: f.costo, empaque: null, empaqueProveedor: null, envioAgencia: null });
    }
  });
  return skusConCostoEnMaestra(unicos, maestra);
}
