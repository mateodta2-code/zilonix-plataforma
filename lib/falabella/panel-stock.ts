import { and, eq, inArray, isNull } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku, cuentasFalabella, listadosFalabella } from "@/db/schema";
import { requierePermiso } from "@/lib/permisos";
import { construirMaestraCruce, cruzarSku, estadoStock, MINIMO_ALERTA_POR_DEFECTO, stockDeCombo, type EstadoStock, type ViaCruce } from "@/lib/falabella/cruce";
import { stockRealPorSku } from "@/lib/falabella/stock-real";

// Fase A1 de stock en Falabella (2-dic-2026, Refs #847) — loader del panel
// «Publicado vs stock». SOLO LECTURA: lee lo importado y el stock de Seller;
// nunca llama a Falabella ni escribe nada.

export type FilaPanelStockFalabella = {
  id: string;
  cuentaId: string;
  skuVendedor: string;
  nombre: string | null;
  imagenUrl: string | null;
  url: string | null;
  estadoVenta: string;
  codigoMaestra: string | null;
  via: ViaCruce;
  multiplicador: 1 | 2 | 3;
  stockFalabella: number | null;
  // Ya divididos por el multiplicador si es combo. null = sin cruce.
  stockPropio: number | null;
  stockConvenio: number | null;
  // stock en Falabella − stock real; null si falta alguno de los dos.
  diferencia: number | null;
  estado: EstadoStock;
  vistoTs: string;
};

export type ConteosPanelStock = { sinStock: number; bajo: number; sinCruce: number; desfase: number };

export type DatosPanelStockFalabella = {
  cuentas: { id: string; nickname: string }[];
  filas: FilaPanelStockFalabella[];
  conteos: ConteosPanelStock;
  minimo: number;
  hayConvenioProveedor: boolean;
};

export function contarEstados(filas: readonly { estado: EstadoStock }[]): ConteosPanelStock {
  const c = { sinStock: 0, bajo: 0, sinCruce: 0, desfase: 0 };
  for (const f of filas) {
    if (f.estado === "sin_stock") c.sinStock += 1;
    else if (f.estado === "bajo") c.bajo += 1;
    else if (f.estado === "sin_cruce") c.sinCruce += 1;
    else if (f.estado === "desfase") c.desfase += 1;
  }
  return c;
}

export async function cargarPanelStockFalabella(usuarioId: string, empresaId: string): Promise<DatosPanelStockFalabella> {
  await requierePermiso(usuarioId, empresaId, "inventario", "consultar");
  const minimo = MINIMO_ALERTA_POR_DEFECTO;
  return dbComoEmpresa(empresaId, async (tx) => {
    const cuentas = await tx
      .select({ id: cuentasFalabella.id, nickname: cuentasFalabella.nickname })
      .from(cuentasFalabella)
      .where(and(eq(cuentasFalabella.empresaId, empresaId), isNull(cuentasFalabella.desconectadaTs)));
    const vacio = { cuentas, filas: [], conteos: contarEstados([]), minimo, hayConvenioProveedor: false };
    if (cuentas.length === 0) return vacio;

    const listados = await tx
      .select()
      .from(listadosFalabella)
      .where(
        and(
          eq(listadosFalabella.empresaId, empresaId),
          eq(listadosFalabella.vigente, true),
          inArray(
            listadosFalabella.cuentaFalabellaId,
            cuentas.map((c) => c.id)
          )
        )
      );
    if (listados.length === 0) return vacio;

    const maestraFilas = await tx
      .select({ skuCodigo: costosSku.skuCodigo, skuFalabella: costosSku.skuFalabella })
      .from(costosSku)
      .where(eq(costosSku.empresaId, empresaId));
    const maestra = construirMaestraCruce(maestraFilas);
    const stock = await stockRealPorSku(tx, empresaId);

    const filas: FilaPanelStockFalabella[] = listados.map((l) => {
      const cruce = cruzarSku(l.skuNormalizado, maestra, stock.codigosInventario);
      const base = cruce.codigo ? (stock.porCodigo.get(cruce.codigo) ?? { propio: 0, convenio: 0 }) : null;
      // Un combo sale de UNA bodega: se arma por separado en lo propio y en
      // el convenio (floor de cada parte), nunca mezclando unidades.
      const propio = base ? stockDeCombo(base.propio, cruce.multiplicador) : null;
      const convenio = base ? stockDeCombo(base.convenio, cruce.multiplicador) : null;
      const real = propio === null || convenio === null ? null : propio + convenio;
      return {
        id: l.id,
        cuentaId: l.cuentaFalabellaId,
        skuVendedor: l.skuVendedor,
        nombre: l.nombre,
        imagenUrl: l.imagenUrl,
        url: l.url,
        estadoVenta: l.estadoVenta,
        codigoMaestra: cruce.codigo,
        via: cruce.via,
        multiplicador: cruce.multiplicador,
        stockFalabella: l.stockFalabella,
        stockPropio: propio,
        stockConvenio: convenio,
        diferencia: real === null || l.stockFalabella === null ? null : l.stockFalabella - real,
        estado: estadoStock(l, real, minimo),
        vistoTs: l.vistoTs.toISOString(),
      };
    });
    filas.sort((a, b) => a.skuVendedor.localeCompare(b.skuVendedor, "es"));
    return { cuentas, filas, conteos: contarEstados(filas), minimo, hayConvenioProveedor: stock.hayConvenioProveedor };
  });
}
