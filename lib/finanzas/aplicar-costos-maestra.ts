// Issue #128 — «Aplicar costos de la maestra» a las ventas que todavía
// NO están congeladas.
//
// Bug real (JCR, dic-2026): un comercio nuevo sincroniza sus ventas antes
// de cargar la maestra. Esas ventas quedan "sin_costo"/"parcial" y solo
// se reevaluaban en la próxima sincronización de ML de ESA venta, que
// para una venta vieja ya no llega. Importar o editar la maestra no las
// tocaba, y el recálculo de #131 (recalcular-costos.ts) solo mira ventas
// YA congeladas. Resultado: la maestra cargada y las ventas sin costo.
//
// Reglas:
// - La foto se decide EXACTAMENTE como al sincronizar: se reutiliza
//   congelarSiCorresponde (guardar-venta.ts → congelarPaquete). Todas las
//   líneas con costo (combo BASEX2/BASEX3 vía resolverCostoSku), forma de
//   entrega conocida, Flex con valor; si no cumple, la venta queda igual.
// - Solo ventas sin congelar y no canceladas. Nunca toca una venta ya
//   congelada (eso es el recálculo de #131, con vista previa) ni las
//   correcciones manuales (ventas_correcciones vive aparte y gana al leer).
// - Nunca des-costea: una venta sin costo en la maestra sigue igual.
// - Sin rango de fechas por defecto: las ventas pendientes pueden ser de
//   meses anteriores.
// - Rendimiento: lotes de TAMANO_LOTE_APLICAR ventas, una transacción
//   (dbComoEmpresa) por lote, con un tope por pasada. Orden estable
//   (fecha, pedido): lo que no alcanza devuelve `quedan` y un cursor para
//   seguir en el próximo clic. Los inArray van en trozos de 1.000.

import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, or, type SQL } from "drizzle-orm";
import type { db } from "@/db";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku, pedidoItems, pedidos, pedidosFinanzas, ventasCorrecciones } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { normalizarSkuCodigo } from "@/lib/costos-sku";
import { requierePermiso } from "@/lib/permisos";
import { codigosComboDeBase } from "@/lib/sku/combo";
import { codigosParaMaestra, resolverCostoSku, type MaestraSku } from "./combo-sku";
import { congelarSiCorresponde } from "./guardar-venta";
import { aCentavos, desdeCentavos } from "./utilidad-venta";
import type { CursorAplicarCostos, ResumenAplicarCostos } from "./aplicar-costos-texto";

export { textoResumenAplicarCostos, type CursorAplicarCostos, type ResumenAplicarCostos } from "./aplicar-costos-texto";

type Tx = typeof db;

export type OrigenAplicarCostos = "importacion" | "fila_manual" | "boton";

export const TAMANO_LOTE_APLICAR = 300;
export const TOPE_POR_PASADA_APLICAR = 3_000;
const TROZO_IN = 1_000;
const MAXIMO_IDS_AUDITORIA = 200;

export type EntradaAplicarCostos = {
  empresaId: string;
  usuarioId: string;
  // SKU tocados en la maestra. Sin lista, todas las ventas pendientes de
  // la empresa; con lista vacía, ninguna.
  skus?: string[];
  desde?: Date;
  hasta?: Date;
  origen: OrigenAplicarCostos;
  // Seguir después de esta venta (lo que devolvió la pasada anterior).
  cursor?: CursorAplicarCostos | null;
  // Por defecto TOPE_POR_PASADA_APLICAR / TAMANO_LOTE_APLICAR (las pruebas
  // los achican).
  tope?: number;
  tamanoLote?: number;
};

const RESUMEN_VACIO: ResumenAplicarCostos = {
  congeladas: 0,
  sinCodigo: 0,
  sinCostoEnMaestra: 0,
  otrasReglas: 0,
  congeladasConCostoDistinto: 0,
  quedan: 0,
  cursor: null,
};

export function trozos<T>(lista: readonly T[], tamano = TROZO_IN): T[][] {
  const resultado: T[][] = [];
  for (let i = 0; i < lista.length; i += tamano) resultado.push(lista.slice(i, i + tamano));
  return resultado;
}

// Cada SKU y sus combos BASEX2 … BASEX99 (codigosComboDeBase), que pueden
// tomar el costo de él. Antes solo X2/X3: FULBEN5952X25 no entraba al
// aplicar el costo de FULBEN5952 (3-dic-2026).
function codigosAfectados(skus: string[]): string[] {
  const codigos = new Set<string>();
  for (const sku of skus) {
    const limpio = sku.trim();
    if (!limpio) continue;
    const normal = normalizarSkuCodigo(limpio);
    codigos.add(normal);
    for (const combo of codigosComboDeBase(normal)) codigos.add(combo);
  }
  return [...codigos];
}

type Candidata = {
  pedidoId: string;
  pedidoIdExterno: string;
  fecha: Date;
  shipmentIdExterno: string | null;
  formaEntrega: (typeof pedidosFinanzas.$inferSelect)["formaEntrega"];
};

function compararCandidatas(a: Candidata, b: Candidata): number {
  const diferencia = a.fecha.getTime() - b.fecha.getTime();
  if (diferencia !== 0) return diferencia;
  return a.pedidoId < b.pedidoId ? -1 : a.pedidoId > b.pedidoId ? 1 : 0;
}

// Ventas pendientes (sin congelar, no canceladas) de la empresa, en orden
// (fecha, pedido) y después del cursor. Con códigos, solo las que tienen
// alguna línea de esos SKU (una consulta por trozo; se juntan y ordenan).
async function leerCandidatas(tx: Tx, entrada: EntradaAplicarCostos, codigos: string[] | null): Promise<Candidata[]> {
  const { empresaId } = entrada;
  const condiciones: SQL[] = [eq(pedidosFinanzas.empresaId, empresaId), isNull(pedidosFinanzas.congeladoTs), eq(pedidosFinanzas.cancelada, false)];
  if (entrada.desde) condiciones.push(gte(pedidos.fecha, entrada.desde));
  if (entrada.hasta) condiciones.push(lt(pedidos.fecha, entrada.hasta));
  if (entrada.cursor) {
    const fecha = new Date(entrada.cursor.fecha);
    condiciones.push(or(gt(pedidos.fecha, fecha), and(eq(pedidos.fecha, fecha), gt(pedidosFinanzas.pedidoId, entrada.cursor.pedidoId))) as SQL);
  }
  const columnas = {
    pedidoId: pedidosFinanzas.pedidoId,
    pedidoIdExterno: pedidos.pedidoIdExterno,
    fecha: pedidos.fecha,
    shipmentIdExterno: pedidosFinanzas.shipmentIdExterno,
    formaEntrega: pedidosFinanzas.formaEntrega,
  };

  if (!codigos) {
    return tx
      .select(columnas)
      .from(pedidosFinanzas)
      .innerJoin(pedidos, and(eq(pedidos.id, pedidosFinanzas.pedidoId), eq(pedidos.empresaId, empresaId)))
      .where(and(...condiciones))
      .orderBy(asc(pedidos.fecha), asc(pedidosFinanzas.pedidoId));
  }

  const porId = new Map<string, Candidata>();
  for (const trozo of trozos(codigos)) {
    const filas = await tx
      .selectDistinct(columnas)
      .from(pedidoItems)
      .innerJoin(pedidosFinanzas, and(eq(pedidosFinanzas.pedidoId, pedidoItems.pedidoId), eq(pedidosFinanzas.empresaId, empresaId)))
      .innerJoin(pedidos, and(eq(pedidos.id, pedidosFinanzas.pedidoId), eq(pedidos.empresaId, empresaId)))
      .where(and(eq(pedidoItems.empresaId, empresaId), inArray(pedidoItems.skuCodigo, trozo), ...condiciones));
    for (const f of filas) porId.set(f.pedidoId, f);
  }
  return [...porId.values()].sort(compararCandidatas);
}

type Conteo = Pick<ResumenAplicarCostos, "sinCodigo" | "sinCostoEnMaestra" | "otrasReglas">;

// Un lote, en su propia transacción. `congeladas` acumula las órdenes
// congeladas en toda la pasada (también hermanas del mismo envío).
async function procesarLote(tx: Tx, entrada: EntradaAplicarCostos, lote: Candidata[], congeladas: ReadonlySet<string>): Promise<{ congeladasEnLote: string[]; conteo: Conteo }> {
  const { empresaId } = entrada;
  // La sincronización pudo congelar alguna desde la lectura.
  const filas = await tx
    .select({ pedidoId: pedidosFinanzas.pedidoId })
    .from(pedidosFinanzas)
    .where(and(eq(pedidosFinanzas.empresaId, empresaId), inArray(pedidosFinanzas.pedidoId, lote.map((c) => c.pedidoId)), isNull(pedidosFinanzas.congeladoTs)));
  const siguenPendientes = new Set(filas.map((f) => f.pedidoId));

  const congeladasEnLote = new Set<string>();
  const conteo: Conteo = { sinCodigo: 0, sinCostoEnMaestra: 0, otrasReglas: 0 };
  for (const venta of lote) {
    // Ya congelada (por la sincronización o como hermana de otra orden).
    if (!siguenPendientes.has(venta.pedidoId) || congeladas.has(venta.pedidoId) || congeladasEnLote.has(venta.pedidoId)) continue;
    const resultado = await congelarSiCorresponde(tx, empresaId, venta.pedidoId, venta.shipmentIdExterno, venta.formaEntrega);
    for (const id of resultado.pedidosCongelados) congeladasEnLote.add(id);
    if (resultado.congelada) continue;
    const faltantes = resultado.alertas.filter((a) => a.tipo === "sin_costo" && a.pedidoId === venta.pedidoId);
    if (faltantes.some((a) => a.tipo === "sin_costo" && a.skuCodigo === null)) conteo.sinCodigo += 1;
    else if (faltantes.length > 0) conteo.sinCostoEnMaestra += 1;
    else conteo.otrasReglas += 1;
  }

  if (congeladasEnLote.size > 0) {
    const externos = new Map(lote.map((c) => [c.pedidoId, c.pedidoIdExterno]));
    const ids = [...congeladasEnLote].map((id) => externos.get(id) ?? id);
    const listado = ids.slice(0, MAXIMO_IDS_AUDITORIA).join(", ") + (ids.length > MAXIMO_IDS_AUDITORIA ? ` y ${ids.length - MAXIMO_IDS_AUDITORIA} más` : "");
    const desde = { importacion: "al importar la tabla maestra", fila_manual: "al guardar una fila de la tabla maestra", boton: "con «Aplicar costos de la maestra»" }[entrada.origen];
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId: entrada.usuarioId,
      actorTipo: "persona",
      accion: "congelar_por_maestra",
      entidad: "pedidos_finanzas",
      valorNuevo: listado,
      detalle: `Congeló el costo de ${congeladasEnLote.size} venta(s) que estaban sin costo, ${desde}. En este lote siguen sin costo: ${conteo.sinCodigo} sin SKU, ${conteo.sinCostoEnMaestra} con SKU sin costo en la maestra, ${conteo.otrasReglas} por otras reglas.`,
    });
  }
  return { congeladasEnLote: [...congeladasEnLote], conteo };
}

// Cuántas ventas YA congeladas de estos SKU tienen un costo distinto al de
// la maestra hoy. Misma comparación que la vista del recálculo de #131
// (sin corrección manual, con costo en la maestra), pero solo cuenta.
async function contarCongeladasConCostoDistinto(tx: Tx, empresaId: string, codigos: string[]): Promise<number> {
  const lineas: { pedidoId: string; linea: number; skuCodigo: string | null; cantidad: number; costoCongelado: string | null }[] = [];
  for (const trozo of trozos(codigos)) {
    const filas = await tx
      .select({ pedidoId: pedidoItems.pedidoId, linea: pedidoItems.linea, skuCodigo: pedidoItems.skuCodigo, cantidad: pedidoItems.cantidad, costoCongelado: pedidoItems.costoCongelado })
      .from(pedidoItems)
      .innerJoin(pedidosFinanzas, and(eq(pedidosFinanzas.pedidoId, pedidoItems.pedidoId), eq(pedidosFinanzas.empresaId, empresaId)))
      .where(and(eq(pedidoItems.empresaId, empresaId), isNotNull(pedidosFinanzas.congeladoTs), inArray(pedidoItems.skuCodigo, trozo)));
    lineas.push(...filas);
  }
  if (lineas.length === 0) return 0;

  const maestra = new Map<string, MaestraSku>();
  for (const trozo of trozos(codigosParaMaestra(codigos))) {
    const filas = await tx
      .select({ sku: costosSku.skuCodigo, costo: costosSku.costo })
      .from(costosSku)
      .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, trozo)));
    for (const f of filas) maestra.set(f.sku, { costo: f.costo, empaque: null, empaqueProveedor: null, envioAgencia: null });
  }

  // "pedido:linea", o "pedido:*" si la corrección es de toda la orden.
  const corregidas = new Set<string>();
  for (const trozo of trozos([...new Set(lineas.map((l) => l.pedidoId))])) {
    const filas = await tx
      .select({ pedidoId: ventasCorrecciones.pedidoId, linea: ventasCorrecciones.linea })
      .from(ventasCorrecciones)
      .where(
        and(
          eq(ventasCorrecciones.empresaId, empresaId),
          inArray(ventasCorrecciones.pedidoId, trozo),
          eq(ventasCorrecciones.campo, "costo_producto"),
          isNull(ventasCorrecciones.anuladaTs)
        )
      );
    for (const c of filas) corregidas.add(`${c.pedidoId}:${c.linea ?? "*"}`);
  }

  const distintas = new Set<string>();
  for (const l of lineas) {
    if (corregidas.has(`${l.pedidoId}:*`) || corregidas.has(`${l.pedidoId}:${l.linea}`)) continue;
    const { costoUnitario } = resolverCostoSku(l.skuCodigo, maestra);
    if (costoUnitario === null) continue;
    const nuevo = desdeCentavos(aCentavos(costoUnitario) * BigInt(l.cantidad));
    if (l.costoCongelado !== nuevo) distintas.add(l.pedidoId);
  }
  return distintas.size;
}

export async function congelarVentasPendientesPorSku(entrada: EntradaAplicarCostos): Promise<ResumenAplicarCostos> {
  await requierePermiso(entrada.usuarioId, entrada.empresaId, "finanzas", "modificar");
  const { empresaId } = entrada;
  const codigos = entrada.skus ? codigosAfectados(entrada.skus) : null;
  // Lista de SKU vacía = nada que aplicar (no "todas").
  if (codigos && codigos.length === 0) return { ...RESUMEN_VACIO };
  const tope = Math.max(1, entrada.tope ?? TOPE_POR_PASADA_APLICAR);
  const tamanoLote = Math.max(1, entrada.tamanoLote ?? TAMANO_LOTE_APLICAR);

  const candidatas = await dbComoEmpresa(empresaId, (tx) => leerCandidatas(tx, entrada, codigos));
  const aProcesar = candidatas.slice(0, tope);

  const congeladas = new Set<string>();
  const conteo: Conteo = { sinCodigo: 0, sinCostoEnMaestra: 0, otrasReglas: 0 };
  for (const lote of trozos(aProcesar, tamanoLote)) {
    const resultado = await dbComoEmpresa(empresaId, (tx) => procesarLote(tx, entrada, lote, congeladas));
    // Solo cuenta lo de un lote cuya transacción se confirmó.
    for (const id of resultado.congeladasEnLote) congeladas.add(id);
    conteo.sinCodigo += resultado.conteo.sinCodigo;
    conteo.sinCostoEnMaestra += resultado.conteo.sinCostoEnMaestra;
    conteo.otrasReglas += resultado.conteo.otrasReglas;
  }

  const quedan = candidatas.length - aProcesar.length;
  const ultima = aProcesar[aProcesar.length - 1];
  const congeladasConCostoDistinto = codigos ? await dbComoEmpresa(empresaId, (tx) => contarCongeladasConCostoDistinto(tx, empresaId, codigos)) : 0;
  return {
    ...conteo,
    congeladas: congeladas.size,
    congeladasConCostoDistinto,
    quedan,
    cursor: quedan > 0 && ultima ? { fecha: ultima.fecha.toISOString(), pedidoId: ultima.pedidoId } : null,
  };
}
