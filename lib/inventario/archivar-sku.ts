import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import {
  alertasUltimaUnidad,
  devolucionesInventario,
  kardexMovimientos,
  kitComponentes,
  ordenCompraItems,
  pedidoItems,
  proyeccionSku,
  publicaciones,
  recepcionItems,
  skus,
  stockBodega,
  syncStockMl,
} from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { mismoCodigoSku, ProductoInvalidoError } from "@/lib/inventario/crear-producto";

// Refs #280 — Archivar (reversible) y Eliminar (solo si es seguro) un SKU
// desde /panel/sku. Por qué así:
// - El kardex es de SOLO INSERCIÓN (rls-setup.sql: sin UPDATE ni DELETE)
//   y stock_bodega, kardex, compras, recepciones y devoluciones apuntan a
//   skus con FK restrict: un SKU con historia NO se puede borrar, aunque
//   la persona acepte «perder el historial». Para eso existe Archivar: el
//   producto sale de listas y selectores y su historia se conserva.
// - Archivar NO exige stock 0 (pedido de Franky, 29-nov): el stock no se
//   mueve (ni kardex ni reservas) y vuelve igual al desarchivar. Solo se
//   bloquea un componente de un kit vigente (el kit no podría armarse).
// - publicaciones.sku_id y pedido_items.sku_id son set null: borrar el SKU
//   dejaría una venta o publicación sin enlace. Tampoco se permite.
// - proyeccion_sku, sync_stock_ml y alertas_ultima_unidad caen en cascade,
//   pero app_user no tiene DELETE en ellas: con filas ahí el DELETE
//   fallaría por permisos. Se bloquea antes, con un motivo claro.
// - costos_sku no se toca: no tiene FK a skus. Su borrado es otra regla
//   y otra pantalla (Finanzas → Tabla maestra, eliminarCostoSku en
//   lib/costos-sku.ts), aunque app_user ya tiene DELETE en esa tabla.

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MotivoBloqueoEliminar = "stock" | "kardex" | "ventas" | "publicacion" | "compras" | "componente_kit" | "proyeccion";
export type MotivoBloqueoArchivar = "componente_kit_vigente";

const TEXTOS_ELIMINAR: Record<MotivoBloqueoEliminar, string> = {
  stock: "tiene stock en bodega",
  kardex: "tiene movimientos en Trazabilidad",
  ventas: "tiene ventas",
  publicacion: "está enlazado a una publicación",
  compras: "aparece en una orden de compra, recepción o devolución",
  componente_kit: "es componente de un kit",
  proyeccion: "tiene proyección, sync o alerta de última unidad",
};

const TEXTOS_ARCHIVAR: Record<MotivoBloqueoArchivar, string> = {
  componente_kit_vigente: "Es componente de un kit vigente: primero quítalo del kit o archiva el kit",
};

export function textoMotivoEliminar(motivo: MotivoBloqueoEliminar): string {
  return TEXTOS_ELIMINAR[motivo];
}

export function textoMotivoArchivar(motivo: MotivoBloqueoArchivar): string {
  return TEXTOS_ARCHIVAR[motivo];
}

// «No se puede eliminar: tiene ventas y tiene movimientos en Trazabilidad.»
export function resumenMotivosEliminar(motivos: MotivoBloqueoEliminar[]): string {
  const textos = motivos.map(textoMotivoEliminar);
  if (textos.length === 0) return "";
  const lista = textos.length === 1 ? textos[0] : `${textos.slice(0, -1).join(", ")} y ${textos[textos.length - 1]}`;
  return `No se puede eliminar: ${lista}. Puedes archivarlo: sale de las listas y su historial se conserva.`;
}

export function resumenMotivosArchivar(motivos: MotivoBloqueoArchivar[]): string {
  return motivos.map(textoMotivoArchivar).join(". ") + (motivos.length > 0 ? "." : "");
}

// Aviso de la ventana Archivar cuando el SKU tiene stock (null si no tiene).
export function textoAvisoArchivar(stockTotal: number): string | null {
  if (!stockTotal) return null;
  const unidades = stockTotal === 1 ? "1 unidad" : `${stockTotal.toLocaleString("es-CO")} unidades`;
  return `Tiene ${unidades} en stock. Se conservan y vuelven al desarchivar. Mientras esté archivado no aparece en listas ni selectores.`;
}

// ?archivados=1 → vista de archivados; cualquier otro valor → vigentes.
export function parsearFiltroArchivados(valor: string | undefined | null): boolean {
  return valor === "1";
}

// La persona escribe el código para confirmar: mismo criterio que la
// unicidad (sin distinguir mayúsculas ni espacios de los bordes).
export function codigoConfirmado(escrito: string | null | undefined, codigoReal: string): boolean {
  const texto = String(escrito ?? "");
  return texto.trim() !== "" && mismoCodigoSku(texto, codigoReal);
}

export type UsosSku = {
  stockTotal: number;
  kardex: boolean;
  ventas: boolean;
  publicacion: boolean;
  compras: boolean;
  // Kits que usan este SKU como componente (archivado o no).
  kitsDueños: { archivado: boolean }[];
  proyeccion: boolean;
};

// Pura: qué impide eliminar y qué impide archivar.
export function calcularMotivos(usos: UsosSku): { motivosEliminar: MotivoBloqueoEliminar[]; motivosArchivar: MotivoBloqueoArchivar[] } {
  const motivosEliminar: MotivoBloqueoEliminar[] = [];
  if (usos.stockTotal !== 0) motivosEliminar.push("stock");
  if (usos.kardex) motivosEliminar.push("kardex");
  if (usos.ventas) motivosEliminar.push("ventas");
  if (usos.publicacion) motivosEliminar.push("publicacion");
  if (usos.compras) motivosEliminar.push("compras");
  if (usos.kitsDueños.length > 0) motivosEliminar.push("componente_kit");
  if (usos.proyeccion) motivosEliminar.push("proyeccion");

  const motivosArchivar: MotivoBloqueoArchivar[] = [];
  if (usos.kitsDueños.some((k) => !k.archivado)) motivosArchivar.push("componente_kit_vigente");
  return { motivosEliminar, motivosArchivar };
}

export class SkuNoArchivableError extends ProductoInvalidoError {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "SkuNoArchivableError";
  }
}

export type EvaluacionSku = {
  id: string;
  codigo: string;
  nombre: string;
  esKit: boolean;
  archivadoEn: Date | null;
  stockTotal: number; // disponible + reservado + en tránsito de todas las bodegas
  motivosEliminar: MotivoBloqueoEliminar[];
  motivosArchivar: MotivoBloqueoArchivar[];
};

// Una consulta por tabla para todo el lote (los 25 SKU de una página),
// en serie dentro de la transacción. Cada una filtra por empresa_id
// además de la RLS.
async function evaluarSkusTx(tx: Tx, empresaId: string, skuIds: string[]): Promise<Map<string, EvaluacionSku>> {
  const resultado = new Map<string, EvaluacionSku>();
  const ids = [...new Set(skuIds.filter((id) => UUID_RE.test(id)))];
  if (ids.length === 0) return resultado;
  const filas = await tx
    .select({ id: skus.id, codigo: skus.codigo, nombre: skus.nombre, esKit: skus.esKit, archivadoEn: skus.archivadoEn })
    .from(skus)
    .where(and(eq(skus.empresaId, empresaId), inArray(skus.id, ids)));
  if (filas.length === 0) return resultado;
  const encontrados = filas.map((f) => f.id);

  const stock = await tx
    .select({
      skuId: stockBodega.skuId,
      total: sql<number>`sum(${stockBodega.disponible} + ${stockBodega.reservado} + ${stockBodega.enTransito})::int`,
    })
    .from(stockBodega)
    .where(and(eq(stockBodega.empresaId, empresaId), inArray(stockBodega.skuId, encontrados)))
    .groupBy(stockBodega.skuId);
  const stockPorSku = new Map(stock.map((s) => [s.skuId, Number(s.total)]));

  // Qué SKU del lote tienen al menos una fila en cada tabla.
  const conFilas = async (tabla: typeof kardexMovimientos | typeof ordenCompraItems | typeof recepcionItems | typeof devolucionesInventario | typeof proyeccionSku | typeof syncStockMl | typeof alertasUltimaUnidad) => {
    const usados = await tx
      .selectDistinct({ skuId: tabla.skuId })
      .from(tabla)
      .where(and(eq(tabla.empresaId, empresaId), inArray(tabla.skuId, encontrados)));
    return new Set(usados.map((u) => u.skuId));
  };
  const kardex = await conFilas(kardexMovimientos);
  const oc = await conFilas(ordenCompraItems);
  const recepcion = await conFilas(recepcionItems);
  const devolucion = await conFilas(devolucionesInventario);
  const proyeccion = await conFilas(proyeccionSku);
  const sync = await conFilas(syncStockMl);
  const alerta = await conFilas(alertasUltimaUnidad);
  const ventas = new Set(
    (
      await tx
        .selectDistinct({ skuId: pedidoItems.skuId })
        .from(pedidoItems)
        .where(and(eq(pedidoItems.empresaId, empresaId), inArray(pedidoItems.skuId, encontrados)))
    ).map((v) => v.skuId)
  );
  const enlazados = new Set(
    (
      await tx
        .selectDistinct({ skuId: publicaciones.skuId })
        .from(publicaciones)
        .where(and(eq(publicaciones.empresaId, empresaId), inArray(publicaciones.skuId, encontrados)))
    ).map((p) => p.skuId)
  );
  const dueños = await tx
    .select({ componenteId: kitComponentes.skuComponenteId, archivadoEn: skus.archivadoEn })
    .from(kitComponentes)
    .innerJoin(skus, and(eq(skus.id, kitComponentes.skuKitId), eq(skus.empresaId, empresaId)))
    .where(and(eq(kitComponentes.empresaId, empresaId), inArray(kitComponentes.skuComponenteId, encontrados)));

  for (const sku of filas) {
    const stockTotal = stockPorSku.get(sku.id) ?? 0;
    const { motivosEliminar, motivosArchivar } = calcularMotivos({
      stockTotal,
      kardex: kardex.has(sku.id),
      ventas: ventas.has(sku.id),
      publicacion: enlazados.has(sku.id),
      compras: oc.has(sku.id) || recepcion.has(sku.id) || devolucion.has(sku.id),
      kitsDueños: dueños.filter((d) => d.componenteId === sku.id).map((d) => ({ archivado: d.archivadoEn !== null })),
      proyeccion: proyeccion.has(sku.id) || sync.has(sku.id) || alerta.has(sku.id),
    });
    // Una fila de saldo en 0 también bloquea el DELETE (restrict) y no se
    // puede borrar (sin GRANT DELETE): se reporta como «tiene stock».
    if (stockPorSku.has(sku.id) && !motivosEliminar.includes("stock")) motivosEliminar.unshift("stock");
    resultado.set(sku.id, { ...sku, stockTotal, motivosEliminar, motivosArchivar });
  }
  return resultado;
}

async function evaluarSkuTx(tx: Tx, empresaId: string, skuId: string): Promise<EvaluacionSku | null> {
  return (await evaluarSkusTx(tx, empresaId, [skuId])).get(skuId) ?? null;
}

export async function evaluarSku(empresaId: string, skuId: string): Promise<EvaluacionSku | null> {
  if (!UUID_RE.test(skuId)) return null;
  return dbComoEmpresa(empresaId, (tx) => evaluarSkuTx(tx, empresaId, skuId));
}

// Para pintar los botones de una página de la lista.
export async function evaluarSkus(empresaId: string, skuIds: string[]): Promise<Map<string, EvaluacionSku>> {
  if (!skuIds.some((id) => UUID_RE.test(id))) return new Map();
  return dbComoEmpresa(empresaId, (tx) => evaluarSkusTx(tx, empresaId, skuIds));
}

const NO_EXISTE = "Ese SKU no existe en tu empresa.";

export async function archivarProducto(empresaId: string, usuarioId: string, skuId: string): Promise<{ codigo: string; yaEstaba: boolean }> {
  if (!UUID_RE.test(skuId)) throw new SkuNoArchivableError(NO_EXISTE);
  return dbComoEmpresa(empresaId, async (tx) => {
    const evaluacion = await evaluarSkuTx(tx, empresaId, skuId);
    if (!evaluacion) throw new SkuNoArchivableError(NO_EXISTE);
    if (evaluacion.archivadoEn) return { codigo: evaluacion.codigo, yaEstaba: true };
    if (evaluacion.motivosArchivar.length > 0) throw new SkuNoArchivableError(resumenMotivosArchivar(evaluacion.motivosArchivar));
    await tx
      .update(skus)
      .set({ archivadoEn: new Date() })
      .where(and(eq(skus.empresaId, empresaId), eq(skus.id, skuId), isNull(skus.archivadoEn)));
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: "archivar_sku",
      entidad: "sku",
      entidadId: skuId,
      detalle: `Archivó el SKU ${evaluacion.codigo} (${evaluacion.nombre})${evaluacion.stockTotal > 0 ? ` con ${evaluacion.stockTotal} unidades en stock` : ""}.`,
    });
    return { codigo: evaluacion.codigo, yaEstaba: false };
  });
}

// Conteos de las pestañas Vigentes / Archivados de /panel/sku (toda la
// empresa, sin el filtro de búsqueda). En sql`` solo hay columnas.
export async function contarSkusPorEstado(empresaId: string): Promise<{ vigentes: number; archivados: number }> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [fila] = await tx
      .select({
        vigentes: sql<number>`count(*) filter (where ${skus.archivadoEn} is null)::int`,
        archivados: sql<number>`count(*) filter (where ${skus.archivadoEn} is not null)::int`,
      })
      .from(skus)
      .where(eq(skus.empresaId, empresaId));
    return { vigentes: Number(fila?.vigentes ?? 0), archivados: Number(fila?.archivados ?? 0) };
  });
}

// Desarchivar siempre es legal: solo quita archivado_en.
export async function desarchivarProducto(empresaId: string, usuarioId: string, skuId: string): Promise<{ codigo: string }> {
  if (!UUID_RE.test(skuId)) throw new SkuNoArchivableError(NO_EXISTE);
  return dbComoEmpresa(empresaId, async (tx) => {
    const [fila] = await tx
      .update(skus)
      .set({ archivadoEn: null })
      .where(and(eq(skus.empresaId, empresaId), eq(skus.id, skuId)))
      .returning({ codigo: skus.codigo, nombre: skus.nombre });
    if (!fila) throw new SkuNoArchivableError(NO_EXISTE);
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: "desarchivar_sku",
      entidad: "sku",
      entidadId: skuId,
      detalle: `Desarchivó el SKU ${fila.codigo} (${fila.nombre}).`,
    });
    return { codigo: fila.codigo };
  });
}

function esFkViolada(error: unknown): boolean {
  let actual: unknown = error;
  for (let i = 0; i < 3 && actual && typeof actual === "object"; i++) {
    const e = actual as { code?: unknown; cause?: unknown };
    if (e.code === "23503" || e.code === "42501") return true;
    actual = e.cause;
  }
  return false;
}

// Borra el SKU SOLO si no tiene stock, historial ni referencias, y solo
// si el código escrito coincide con el real. Nunca borra kardex,
// recepciones ni costos: si hubiera algo, ni se intenta el DELETE.
export async function eliminarProducto(empresaId: string, usuarioId: string, skuId: string, codigoConfirmacion: string): Promise<{ codigo: string }> {
  if (!UUID_RE.test(skuId)) throw new SkuNoArchivableError(NO_EXISTE);
  try {
    return await dbComoEmpresa(empresaId, async (tx) => {
      const evaluacion = await evaluarSkuTx(tx, empresaId, skuId);
      if (!evaluacion) throw new SkuNoArchivableError(NO_EXISTE);
      if (!codigoConfirmado(codigoConfirmacion, evaluacion.codigo)) {
        throw new SkuNoArchivableError(`El código escrito no coincide con ${evaluacion.codigo}: no se eliminó nada.`);
      }
      if (evaluacion.motivosEliminar.length > 0) throw new SkuNoArchivableError(resumenMotivosEliminar(evaluacion.motivosEliminar));

      // Si es kit, sus filas de kit_componentes caen en cascade.
      await tx.delete(skus).where(and(eq(skus.empresaId, empresaId), eq(skus.id, skuId)));
      await registrarAuditoria(tx, {
        empresaId,
        usuarioId,
        actorTipo: "persona",
        accion: "eliminar_sku",
        entidad: "sku",
        entidadId: skuId,
        detalle: `Eliminó el SKU ${evaluacion.codigo} (${evaluacion.nombre}).`,
        valorAnterior: JSON.stringify({ codigo: evaluacion.codigo, nombre: evaluacion.nombre, esKit: evaluacion.esKit }),
      });
      return { codigo: evaluacion.codigo };
    });
  } catch (error) {
    // Algo nuevo apuntó al SKU entre la evaluación y el DELETE: la base lo
    // frena (restrict o permiso del cascade) y se explica igual.
    if (esFkViolada(error)) {
      throw new SkuNoArchivableError("No se puede eliminar: el SKU acaba de recibir una referencia (stock, venta o historial). Archívalo en su lugar.");
    }
    throw error;
  }
}

// ---------- Archivar / desarchivar varios (funciones puras) ----------

// Refs #280 — selección de /panel/sku. Tope = el tamaño de página de la
// lista (25): «Seleccionar todos» marca solo las filas visibles. Cada id
// se procesa con archivarProducto / desarchivarProducto, uno por uno
// (misma regla, mismo bloqueo del kit, una auditoría por SKU).
export const MAXIMO_LOTE_ARCHIVAR = 25;

// Ids del lote: recortados, UUID válidos, sin repetir (sin distinguir
// mayúsculas) y hasta el tope. Lo inválido se ignora; lo que pasa del
// tope se cuenta como excedente y no se procesa.
export function parsearIdsLote(valores: readonly unknown[]): { ids: string[]; excedente: number } {
  const unicos: string[] = [];
  const vistos = new Set<string>();
  for (const valor of valores) {
    if (typeof valor !== "string") continue;
    const id = valor.trim().toLowerCase();
    if (!UUID_RE.test(id) || vistos.has(id)) continue;
    vistos.add(id);
    unicos.push(id);
  }
  return { ids: unicos.slice(0, MAXIMO_LOTE_ARCHIVAR), excedente: Math.max(0, unicos.length - MAXIMO_LOTE_ARCHIVAR) };
}

export type ResultadoLoteSku = {
  accion: "archivar" | "desarchivar";
  hechos: string[]; // códigos
  yaEstaban: string[]; // códigos que ya estaban archivados (no es error)
  fallidos: { codigo: string; motivo: string }[];
  excedente: number;
};

const MAXIMO_FALLIDOS_EN_AVISO = 5;

function cantidadProductos(n: number, participio: string): string {
  return n === 1 ? `1 producto ${participio}` : `${n} productos ${participio}s`;
}

// Aviso de la URL tras el lote: «ok» si algo se hizo (o ya estaba), si no
// «error». Lista los que no se pudieron con su motivo.
export function textoAvisoLote(r: ResultadoLoteSku): { clave: "ok" | "error"; mensaje: string } {
  const partes: string[] = [];
  const participio = r.accion === "archivar" ? "archivado" : "desarchivado";
  if (r.hechos.length > 0) {
    partes.push(`${cantidadProductos(r.hechos.length, participio)}.${r.accion === "archivar" ? " Su stock y su historial se conservan." : ""}`);
  }
  if (r.yaEstaban.length > 0) {
    partes.push(r.yaEstaban.length === 1 ? `1 ya estaba archivado (${r.yaEstaban[0]}).` : `${r.yaEstaban.length} ya estaban archivados.`);
  }
  if (r.fallidos.length > 0) {
    const primeros = r.fallidos.slice(0, MAXIMO_FALLIDOS_EN_AVISO).map((f) => `${f.codigo} (${f.motivo.replace(/\.$/, "")})`);
    const resto = r.fallidos.length - primeros.length;
    partes.push(`No se pudo ${r.accion}: ${primeros.join("; ")}${resto > 0 ? ` y ${resto} más` : ""}.`);
  }
  if (r.excedente > 0) {
    partes.push(`Solo se procesan ${MAXIMO_LOTE_ARCHIVAR} por vez: ${r.excedente} quedaron sin procesar.`);
  }
  if (partes.length === 0) return { clave: "error", mensaje: "No elegiste ningún producto." };
  return { clave: r.hechos.length > 0 || r.yaEstaban.length > 0 ? "ok" : "error", mensaje: partes.join(" ") };
}

// Vuelve a la misma pestaña y a los mismos filtros de /panel/sku tras
// archivar o desarchivar. Lista blanca de parámetros (q, tipo, orden,
// pagina, archivados): nada más del formulario llega a la URL, y la
// página los vuelve a validar igual que siempre.
export function rutaListaSku(valores: { q?: unknown; tipo?: unknown; orden?: unknown; pagina?: unknown; archivados?: unknown }): string {
  const texto = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const parametros = new URLSearchParams();
  const q = texto(valores.q).slice(0, 100);
  if (q) parametros.set("q", q);
  const tipo = texto(valores.tipo);
  if (/^[a-z_]{1,30}$/.test(tipo)) parametros.set("tipo", tipo);
  const orden = texto(valores.orden);
  if (/^[a-z_]{1,30}$/.test(orden)) parametros.set("orden", orden);
  if (parsearFiltroArchivados(texto(valores.archivados))) parametros.set("archivados", "1");
  const pagina = texto(valores.pagina);
  if (/^\d{1,6}$/.test(pagina) && Number(pagina) > 1) parametros.set("pagina", String(Number(pagina)));
  const consulta = parametros.toString();
  return consulta ? `/panel/sku?${consulta}` : "/panel/sku";
}
