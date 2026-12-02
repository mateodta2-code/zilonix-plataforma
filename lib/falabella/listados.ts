import { and, eq, isNull, lt, max, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasFalabella, listadosFalabella } from "@/db/schema";
import { llamarFalabella } from "@/lib/falabella/cliente";
import { obtenerCredenciales } from "@/lib/falabella/cuentas";
import { normalizarSkuCodigo } from "@/lib/sku-normalizar";

// Fase A1 de stock en Falabella (2-dic-2026, Refs #847) — SOLO LECTURA.
// El 2-dic se vendió en Falabella una pistola láser sin inventario: Seller
// no guardaba lo publicado allá. Aquí se importan los listados con
// GetProducts (GET, sin cuerpo) y nada más: ninguna acción de escritura de
// Falabella (ProductUpdate, UpdateStock, ProductCreate, ProductRemove,
// Image, FeedCancel) se llama desde este archivo. Un test lo fija.
//
// NO CONFIRMADO con una cuenta real (no adivinar, revisar con la primera
// importación en staging):
// - El máximo que acepta Limit en GetProducts. Se pide 100. Si Falabella
//   devolviera menos filas por página que el Limit pedido, la paginación
//   se detendría antes y se marcarían como no vigentes listados que sí
//   existen: revisar el conteo contra Seller Center la primera vez.
// - La forma exacta del JSON (objeto suelto vs lista en Products.Product y
//   en BusinessUnits.BusinessUnit, dónde viene Status). Por eso el lector
//   es defensivo, con el mismo criterio que lib/falabella/producto.ts.

export const LIMITE_POR_PAGINA = 100;
export const TOPE_PAGINAS = 100;

export type EstadoVentaListado = "active" | "inactive" | "deleted" | "desconocido";

export type ListadoLeido = {
  skuVendedor: string;
  nombre: string | null;
  estadoVenta: EstadoVentaListado;
  publicado: boolean | null;
  qcStatus: string | null;
  stock: number | null;
  precio: number | null;
  precioOferta: number | null;
  url: string | null;
  imagenUrl: string | null;
};

// Helpers propios (no se edita producto.ts).
function comoLista(v: unknown): unknown[] {
  return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
}

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function textoLimpio(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
}

function numeroOnull(v: unknown): number | null {
  if (v === "" || v === null || v === undefined || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function enteroOnull(v: unknown): number | null {
  const n = numeroOnull(v);
  return n === null ? null : Math.trunc(n);
}

function soloHttps(v: unknown): string | null {
  const t = textoLimpio(v);
  return t && /^https:\/\//i.test(t) && !/\s/.test(t) && t.length <= 2000 ? t : null;
}

function estadoVenta(v: unknown): EstadoVentaListado {
  const t = textoLimpio(v)?.toLowerCase();
  return t === "active" || t === "inactive" || t === "deleted" ? t : "desconocido";
}

function booleano(v: unknown): boolean | null {
  if (v === undefined || v === null || v === "") return null;
  return v === 1 || v === "1" || v === true || v === "true";
}

// Lista vacía ante cualquier forma inesperada: nunca un dato inventado.
export function leerListados(body: unknown): ListadoLeido[] {
  if (!esObjeto(body) || !esObjeto(body.Products)) return [];
  const resultado: ListadoLeido[] = [];
  for (const p of comoLista(body.Products.Product)) {
    if (!esObjeto(p)) continue;
    const skuVendedor = textoLimpio(p.SellerSku);
    if (!skuVendedor) continue;
    const unidades = esObjeto(p.BusinessUnits) ? comoLista(p.BusinessUnits.BusinessUnit).filter(esObjeto) : [];
    // La bodega por defecto de Colombia es OperatorCode «faco»; si no
    // viene, la primera (mismo criterio que producto.ts).
    const u = unidades.find((x) => String(x.OperatorCode ?? "").toLowerCase() === "faco") ?? unidades[0] ?? {};
    resultado.push({
      skuVendedor,
      nombre: textoLimpio(p.Name),
      estadoVenta: estadoVenta(u.Status ?? p.Status),
      publicado: booleano(u.IsPublished ?? u.isPublished),
      qcStatus: textoLimpio(p.QCStatus),
      stock: enteroOnull(u.Stock),
      precio: numeroOnull(u.Price),
      precioOferta: numeroOnull(u.SalePrice ?? u.SpecialPrice),
      url: soloHttps(p.Url),
      imagenUrl: soloHttps(p.MainImage),
    });
  }
  return resultado;
}

function filasCrudas(body: unknown): number {
  return esObjeto(body) && esObjeto(body.Products) ? comoLista(body.Products.Product).length : 0;
}

export type ResultadoImportacion = { vistos: number; paginas: number; truncada: boolean; desactivados: number };

const aNumeric = (n: number | null) => (n === null ? null : n.toFixed(2));

export async function importarListados(empresaId: string, cuentaId: string): Promise<ResultadoImportacion> {
  const cred = await obtenerCredenciales(empresaId, cuentaId);
  // Todas las filas vistas en esta corrida quedan con este mismo visto_ts:
  // así, al final, «no se vio» es simplemente visto_ts < inicio.
  const inicio = new Date();
  let vistos = 0;
  let paginas = 0;
  let completa = false;

  while (paginas < TOPE_PAGINAS) {
    const body = await llamarFalabella<unknown>({
      ...cred,
      action: "GetProducts",
      version: "1.0",
      parametros: { Filter: "all", Limit: String(LIMITE_POR_PAGINA), Offset: String(paginas * LIMITE_POR_PAGINA) },
    });
    paginas += 1;
    const leidos = leerListados(body);
    // Un SKU repetido en la misma página rompería el upsert («cannot
    // affect row a second time»): gana el último.
    const porSku = new Map<string, ListadoLeido>();
    for (const l of leidos) porSku.set(l.skuVendedor, l);
    if (porSku.size > 0) {
      const filas = [...porSku.values()].map((l) => ({
        empresaId,
        cuentaFalabellaId: cuentaId,
        skuVendedor: l.skuVendedor,
        skuNormalizado: normalizarSkuCodigo(l.skuVendedor),
        nombre: l.nombre,
        estadoVenta: l.estadoVenta,
        publicado: l.publicado,
        qcStatus: l.qcStatus,
        stockFalabella: l.stock,
        precio: aNumeric(l.precio),
        precioOferta: aNumeric(l.precioOferta),
        url: l.url,
        imagenUrl: l.imagenUrl,
        vigente: true,
        vistoTs: inicio,
      }));
      await dbComoEmpresa(empresaId, (tx) =>
        tx
          .insert(listadosFalabella)
          .values(filas)
          .onConflictDoUpdate({
            target: [listadosFalabella.cuentaFalabellaId, listadosFalabella.skuVendedor],
            set: {
              skuNormalizado: sql`excluded.sku_normalizado`,
              nombre: sql`excluded.nombre`,
              estadoVenta: sql`excluded.estado_venta`,
              publicado: sql`excluded.publicado`,
              qcStatus: sql`excluded.qc_status`,
              stockFalabella: sql`excluded.stock_falabella`,
              precio: sql`excluded.precio`,
              precioOferta: sql`excluded.precio_oferta`,
              url: sql`excluded.url`,
              imagenUrl: sql`excluded.imagen_url`,
              vigente: true,
              vistoTs: inicio,
            },
            setWhere: eq(listadosFalabella.empresaId, empresaId),
          })
      );
    }
    vistos += porSku.size;
    // Se corta por las filas CRUDAS de la página, no por las que pasaron
    // el lector: una fila descartada no significa que se acabó la lista.
    if (filasCrudas(body) < LIMITE_POR_PAGINA) {
      completa = true;
      break;
    }
  }

  // Con la corrida truncada no se sabe qué faltó: no se desactiva a nadie.
  let desactivados = 0;
  if (completa) {
    const r = await dbComoEmpresa(empresaId, (tx) =>
      tx
        .update(listadosFalabella)
        .set({ vigente: false })
        .where(
          and(
            eq(listadosFalabella.empresaId, empresaId),
            eq(listadosFalabella.cuentaFalabellaId, cuentaId),
            eq(listadosFalabella.vigente, true),
            lt(listadosFalabella.vistoTs, inicio)
          )
        )
        .returning({ id: listadosFalabella.id })
    );
    desactivados = r.length;
  }
  return { vistos, paginas, truncada: !completa, desactivados };
}

export type CuentaParaActualizar = { id: string; nickname: string; ultimoVisto: Date | null };

// Cuentas conectadas y cuándo se vio por última vez un listado de cada una
// (para el límite de 2 minutos de «Actualizar desde Falabella»).
export async function cuentasParaActualizar(empresaId: string): Promise<CuentaParaActualizar[]> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const cuentas = await tx
      .select({ id: cuentasFalabella.id, nickname: cuentasFalabella.nickname })
      .from(cuentasFalabella)
      .where(and(eq(cuentasFalabella.empresaId, empresaId), isNull(cuentasFalabella.desconectadaTs)));
    if (cuentas.length === 0) return [];
    const vistos = await tx
      .select({ cuentaId: listadosFalabella.cuentaFalabellaId, ultimo: max(listadosFalabella.vistoTs) })
      .from(listadosFalabella)
      .where(eq(listadosFalabella.empresaId, empresaId))
      .groupBy(listadosFalabella.cuentaFalabellaId);
    const porCuenta = new Map(vistos.map((v) => [v.cuentaId, v.ultimo ? new Date(v.ultimo) : null]));
    return cuentas.map((c) => ({ ...c, ultimoVisto: porCuenta.get(c.id) ?? null }));
  });
}
