import { and, asc, desc, eq, gte, ilike, lt, or, sql, type SQL } from "drizzle-orm";
import type { db } from "@/db";
import { dbComoEmpresa } from "@/db/empresa-context";
import { bodegas, kardexMovimientos, skus, usuarios } from "@/db/schema";
import { esUuid, TIPOS_MOVIMIENTO, type TipoMovimiento } from "@/lib/inventario/calculos";
import { limitesDiaBogota, normalizarParametro, normalizarTextoBusqueda, parsearPagina, patronBusquedaLike } from "@/lib/filtros-listado";
import { fechaArchivoBogota } from "@/lib/csv-exportar";

// Issue #280 — «Trazabilidad de inventario» (/panel/inventario/kardex y
// su CSV). Solo lee. Vive aparte de stock.ts para no chocar con otras
// tareas que tocan ese archivo; las viejas listarKardex /
// listarKardexParaExportar de stock.ts quedan sin uso en pantallas.

type Tx = typeof db;

export const MOVIMIENTOS_FILTRO = ["entradas", "salidas"] as const;
export const ORIGENES_FILTRO = ["manual", "recepcion", "pedido_ml", "traslado"] as const;
export type MovimientoFiltro = (typeof MOVIMIENTOS_FILTRO)[number];
export type OrigenFiltro = (typeof ORIGENES_FILTRO)[number];

const SET_MOVIMIENTOS = new Set<string>(MOVIMIENTOS_FILTRO);
const SET_ORIGENES = new Set<string>(ORIGENES_FILTRO);
const SET_TIPOS = new Set<string>(TIPOS_MOVIMIENTO);

export type FiltroTrazabilidad = {
  busqueda?: string;
  skuId?: string;
  bodegaId?: string;
  movimiento?: MovimientoFiltro;
  tipo?: TipoMovimiento;
  origen?: OrigenFiltro;
  desde?: Date;
  hastaExclusivo?: Date;
  responsable?: string /* uuid */ | "sistema";
};

type Parametros = { [k: string]: string | string[] | undefined } | URLSearchParams;

function leer(params: Parametros, clave: string): string | undefined {
  if (params instanceof URLSearchParams) return params.get(clave) ?? undefined;
  return normalizarParametro(params[clave]);
}

// Toda la validación de la URL, PURA: la usan la pantalla y el CSV, así
// los dos filtran igual. Lo que no pasa la lista blanca, el UUID o la
// fecha válida se descarta acá y nunca llega a la base.
export function parsearFiltroTrazabilidad(params: Parametros): FiltroTrazabilidad {
  const filtro: FiltroTrazabilidad = {};

  // Recortada a LARGO_MAXIMO_BUSQUEDA; los comodines se escapan al armar el patrón.
  const busqueda = normalizarTextoBusqueda(leer(params, "q"));
  if (busqueda) filtro.busqueda = busqueda;

  const sku = leer(params, "sku");
  if (esUuid(sku)) filtro.skuId = sku;
  const bodega = leer(params, "bodega");
  if (esUuid(bodega)) filtro.bodegaId = bodega;

  const movimiento = leer(params, "movimiento");
  if (movimiento && SET_MOVIMIENTOS.has(movimiento)) filtro.movimiento = movimiento as MovimientoFiltro;
  const tipo = leer(params, "tipo");
  if (tipo && SET_TIPOS.has(tipo)) filtro.tipo = tipo as TipoMovimiento;
  const origen = leer(params, "origen");
  if (origen && SET_ORIGENES.has(origen)) filtro.origen = origen as OrigenFiltro;

  let desde = limitesDiaBogota(leer(params, "desde"));
  let hasta = limitesDiaBogota(leer(params, "hasta"));
  // Rango al revés (desde después de hasta): se entiende lo que quiso
  // decir la persona en vez de devolver una tabla vacía.
  if (desde && hasta && desde.inicio > hasta.inicio) [desde, hasta] = [hasta, desde];
  if (desde) filtro.desde = desde.inicio;
  if (hasta) filtro.hastaExclusivo = hasta.finExclusivo;

  const responsable = leer(params, "responsable");
  if (responsable === "sistema" || esUuid(responsable)) filtro.responsable = responsable;

  return filtro;
}

// AAAA-MM-DD (día de Bogotá) de los límites del filtro, para volver a
// pintar los <input type="date"> y armar enlaces.
export function fechaDesdeTexto(filtro: FiltroTrazabilidad): string | undefined {
  return filtro.desde ? fechaArchivoBogota(filtro.desde) : undefined;
}
export function fechaHastaTexto(filtro: FiltroTrazabilidad): string | undefined {
  // hastaExclusivo es las 00:00 del día siguiente: un milisegundo antes
  // es el último instante del día elegido.
  return filtro.hastaExclusivo ? fechaArchivoBogota(new Date(filtro.hastaExclusivo.getTime() - 1)) : undefined;
}

export function hayFiltros(filtro: FiltroTrazabilidad): boolean {
  return Object.values(filtro).some((v) => v !== undefined);
}

// Parámetros de la URL a partir del filtro ya validado, sin vacíos.
export function parametrosTrazabilidad(filtro: FiltroTrazabilidad, pagina?: number): URLSearchParams {
  const p = new URLSearchParams();
  if (filtro.busqueda) p.set("q", filtro.busqueda);
  if (filtro.skuId) p.set("sku", filtro.skuId);
  if (filtro.bodegaId) p.set("bodega", filtro.bodegaId);
  if (filtro.movimiento) p.set("movimiento", filtro.movimiento);
  if (filtro.tipo) p.set("tipo", filtro.tipo);
  if (filtro.origen) p.set("origen", filtro.origen);
  const desde = fechaDesdeTexto(filtro);
  if (desde) p.set("desde", desde);
  const hasta = fechaHastaTexto(filtro);
  if (hasta) p.set("hasta", hasta);
  if (filtro.responsable) p.set("responsable", filtro.responsable);
  if (pagina && pagina > 1) p.set("pagina", String(pagina));
  return p;
}

export function hrefTrazabilidad(filtro: FiltroTrazabilidad, pagina?: number, base = "/panel/inventario/kardex"): string {
  const consulta = parametrosTrazabilidad(filtro, pagina).toString();
  return consulta ? `${base}?${consulta}` : base;
}

export type FilaTrazabilidad = {
  id: string;
  ts: Date;
  tipo: (typeof kardexMovimientos.$inferSelect)["tipo"];
  origen: (typeof kardexMovimientos.$inferSelect)["origen"];
  skuId: string;
  skuCodigo: string;
  productoNombre: string;
  bodegaNombre: string;
  cantidad: number;
  saldoAntes: number;
  saldoDespues: number;
  saldoDisponible: number;
  // Crudos de la fila (la descarga ya no los trae; se conservan para
  // otras consultas que los usan).
  deltaDisponible: number;
  deltaReservado: number;
  saldoReservado: number;
  actorTipo: "persona" | "sistema";
  responsableNombre: string | null;
  responsableEmail: string | null;
  referenciaId: string | null;
  nota: string | null;
};

// Unidades FÍSICAS en la bodega = disponible + reservado: una unidad
// reservada para un pedido sigue en la estantería hasta que sale (la
// confirmación). Por eso una reserva o una liberación mueven 0
// unidades, y el saldo de cada fila es solo el de ESE SKU en ESA bodega
// (ya guardado en la fila: no se calcula contra otras filas).
export function calcularSaldos(f: { deltaDisponible: number; deltaReservado: number; saldoDisponible: number; saldoReservado: number }): {
  cantidad: number;
  saldoAntes: number;
  saldoDespues: number;
} {
  const cantidad = f.deltaDisponible + f.deltaReservado;
  const saldoDespues = f.saldoDisponible + f.saldoReservado;
  return { cantidad, saldoAntes: saldoDespues - cantidad, saldoDespues };
}

export const TAMANO_PAGINA_TRAZABILIDAD = 50;
export const TOPE_EXPORTAR_TRAZABILIDAD = 50_000;

// Misma consulta para la pantalla y el CSV. Todo valor llega validado
// por parsearFiltroTrazabilidad y entra como parámetro, nunca como SQL:
// los fragmentos sql`` de movimiento son FIJOS, elegidos por el valor.
function consultaTrazabilidadTx(tx: Tx, empresaId: string, filtro: FiltroTrazabilidad) {
  const condiciones: SQL[] = [eq(kardexMovimientos.empresaId, empresaId)];
  if (filtro.skuId) condiciones.push(eq(kardexMovimientos.skuId, filtro.skuId));
  if (filtro.bodegaId) condiciones.push(eq(kardexMovimientos.bodegaId, filtro.bodegaId));
  if (filtro.tipo) condiciones.push(eq(kardexMovimientos.tipo, filtro.tipo));
  if (filtro.origen) condiciones.push(eq(kardexMovimientos.origen, filtro.origen));
  if (filtro.movimiento === "entradas") condiciones.push(sql`${kardexMovimientos.deltaDisponible} + ${kardexMovimientos.deltaReservado} > 0`);
  if (filtro.movimiento === "salidas") condiciones.push(sql`${kardexMovimientos.deltaDisponible} + ${kardexMovimientos.deltaReservado} < 0`);
  if (filtro.desde) condiciones.push(gte(kardexMovimientos.ts, filtro.desde));
  if (filtro.hastaExclusivo) condiciones.push(lt(kardexMovimientos.ts, filtro.hastaExclusivo));
  if (filtro.responsable === "sistema") condiciones.push(eq(kardexMovimientos.actorTipo, "sistema"));
  else if (filtro.responsable) condiciones.push(eq(kardexMovimientos.usuarioId, filtro.responsable));
  const patron = patronBusquedaLike(filtro.busqueda);
  if (patron) condiciones.push(or(ilike(skus.nombre, patron), ilike(skus.codigo, patron))!);

  return tx
    .select({
      id: kardexMovimientos.id,
      ts: kardexMovimientos.ts,
      tipo: kardexMovimientos.tipo,
      origen: kardexMovimientos.origen,
      skuId: kardexMovimientos.skuId,
      skuCodigo: skus.codigo,
      productoNombre: skus.nombre,
      bodegaNombre: bodegas.nombre,
      deltaDisponible: kardexMovimientos.deltaDisponible,
      deltaReservado: kardexMovimientos.deltaReservado,
      saldoDisponible: kardexMovimientos.saldoDisponible,
      saldoReservado: kardexMovimientos.saldoReservado,
      actorTipo: kardexMovimientos.actorTipo,
      responsableNombre: usuarios.nombre,
      responsableEmail: usuarios.email,
      referenciaId: kardexMovimientos.referenciaId,
      nota: kardexMovimientos.nota,
    })
    .from(kardexMovimientos)
    .innerJoin(skus, and(eq(skus.empresaId, kardexMovimientos.empresaId), eq(skus.id, kardexMovimientos.skuId)))
    .innerJoin(bodegas, and(eq(bodegas.empresaId, kardexMovimientos.empresaId), eq(bodegas.id, kardexMovimientos.bodegaId)))
    .leftJoin(usuarios, eq(usuarios.id, kardexMovimientos.usuarioId))
    .where(and(...condiciones))
    .orderBy(desc(kardexMovimientos.ts), desc(kardexMovimientos.linea));
}

type FilaCruda = Awaited<ReturnType<typeof consultaTrazabilidadTx>>[number];

function aFila(f: FilaCruda): FilaTrazabilidad {
  return { ...f, ...calcularSaldos(f) };
}

export async function listarTrazabilidad(
  empresaId: string,
  filtro: FiltroTrazabilidad,
  pagina?: number
): Promise<{ filas: FilaTrazabilidad[]; pagina: number; hayMas: boolean }> {
  const p = parsearPagina(pagina ?? 1);
  return dbComoEmpresa(empresaId, async (tx) => {
    // Una fila de más para saber si hay página siguiente sin contar toda
    // la tabla (el kardex solo crece).
    const filas = await consultaTrazabilidadTx(tx, empresaId, filtro)
      .limit(TAMANO_PAGINA_TRAZABILIDAD + 1)
      .offset((p - 1) * TAMANO_PAGINA_TRAZABILIDAD);
    return { filas: filas.slice(0, TAMANO_PAGINA_TRAZABILIDAD).map(aFila), pagina: p, hayMas: filas.length > TAMANO_PAGINA_TRAZABILIDAD };
  });
}

export async function listarTrazabilidadParaExportar(
  empresaId: string,
  filtro: FiltroTrazabilidad,
  tope: number = TOPE_EXPORTAR_TRAZABILIDAD
): Promise<{ filas: FilaTrazabilidad[]; recortado: boolean }> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const filas = await consultaTrazabilidadTx(tx, empresaId, filtro).limit(tope + 1);
    return { filas: filas.slice(0, tope).map(aFila), recortado: filas.length > tope };
  });
}

// Personas que ya tienen movimientos en el kardex de ESTA empresa (para
// el selector «Responsable»). Nunca la lista completa de usuarios.
export async function listarResponsablesKardex(empresaId: string): Promise<{ id: string; nombre: string; email: string }[]> {
  return dbComoEmpresa(empresaId, (tx) =>
    tx
      .selectDistinct({ id: usuarios.id, nombre: usuarios.nombre, email: usuarios.email })
      .from(kardexMovimientos)
      .innerJoin(usuarios, eq(usuarios.id, kardexMovimientos.usuarioId))
      .where(eq(kardexMovimientos.empresaId, empresaId))
      .orderBy(asc(usuarios.nombre), asc(usuarios.email), asc(usuarios.id))
  );
}
