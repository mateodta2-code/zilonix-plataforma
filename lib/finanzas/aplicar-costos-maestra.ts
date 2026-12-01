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

import { and, eq, exists, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { db } from "@/db";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku, pedidoItems, pedidos, pedidosFinanzas, ventasCorrecciones } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { normalizarSkuCodigo } from "@/lib/costos-sku";
import { requierePermiso } from "@/lib/permisos";
import { codigosParaMaestra, resolverCostoSku, type MaestraSku } from "./combo-sku";
import { congelarSiCorresponde } from "./guardar-venta";
import { aCentavos, desdeCentavos } from "./utilidad-venta";
import type { ResumenAplicarCostos } from "./aplicar-costos-texto";

export { textoResumenAplicarCostos, type ResumenAplicarCostos } from "./aplicar-costos-texto";

type Tx = typeof db;

export type OrigenAplicarCostos = "importacion" | "fila_manual" | "boton";

export type EntradaAplicarCostos = {
  empresaId: string;
  usuarioId: string;
  // SKU tocados en la maestra. Sin lista (o vacía con `todas`), todas las
  // ventas pendientes de la empresa.
  skus?: string[];
  desde?: Date;
  hasta?: Date;
  origen: OrigenAplicarCostos;
};

const RESUMEN_VACIO: ResumenAplicarCostos = { congeladas: 0, sinCodigo: 0, sinCostoEnMaestra: 0, otrasReglas: 0, congeladasConCostoDistinto: 0 };

// Cada SKU y sus combos X2/X3, que pueden tomar el costo de él.
function codigosAfectados(skus: string[]): string[] {
  const codigos = new Set<string>();
  for (const sku of skus) {
    const limpio = sku.trim();
    if (!limpio) continue;
    const normal = normalizarSkuCodigo(limpio);
    codigos.add(normal);
    codigos.add(`${normal}X2`);
    codigos.add(`${normal}X3`);
  }
  return [...codigos];
}

const MAXIMO_IDS_AUDITORIA = 200;

async function congelarPendientes(tx: Tx, entrada: EntradaAplicarCostos, codigos: string[] | null): Promise<ResumenAplicarCostos> {
  const { empresaId } = entrada;
  const condiciones = [eq(pedidosFinanzas.empresaId, empresaId), isNull(pedidosFinanzas.congeladoTs), eq(pedidosFinanzas.cancelada, false)];
  if (entrada.desde) condiciones.push(gte(pedidos.fecha, entrada.desde));
  if (entrada.hasta) condiciones.push(lt(pedidos.fecha, entrada.hasta));
  if (codigos) {
    condiciones.push(
      exists(
        tx
          .select({ id: pedidoItems.id })
          .from(pedidoItems)
          .where(and(eq(pedidoItems.empresaId, empresaId), eq(pedidoItems.pedidoId, pedidosFinanzas.pedidoId), inArray(pedidoItems.skuCodigo, codigos)))
      )
    );
  }

  const pendientes = await tx
    .select({
      pedidoId: pedidosFinanzas.pedidoId,
      pedidoIdExterno: pedidos.pedidoIdExterno,
      shipmentIdExterno: pedidosFinanzas.shipmentIdExterno,
      formaEntrega: pedidosFinanzas.formaEntrega,
    })
    .from(pedidosFinanzas)
    .innerJoin(pedidos, and(eq(pedidos.id, pedidosFinanzas.pedidoId), eq(pedidos.empresaId, empresaId)))
    .where(and(...condiciones))
    .orderBy(pedidos.fecha, pedidosFinanzas.pedidoId);

  const resumen = { ...RESUMEN_VACIO };
  const congeladas = new Set<string>();
  for (const venta of pendientes) {
    // Ya se congeló como hermana de otra orden del mismo envío.
    if (congeladas.has(venta.pedidoId)) continue;
    const resultado = await congelarSiCorresponde(tx, empresaId, venta.pedidoId, venta.shipmentIdExterno, venta.formaEntrega);
    for (const id of resultado.pedidosCongelados) congeladas.add(id);
    if (resultado.congelada) continue;
    const faltantes = resultado.alertas.filter((a) => a.tipo === "sin_costo" && a.pedidoId === venta.pedidoId);
    if (faltantes.some((a) => a.tipo === "sin_costo" && a.skuCodigo === null)) resumen.sinCodigo += 1;
    else if (faltantes.length > 0) resumen.sinCostoEnMaestra += 1;
    else resumen.otrasReglas += 1;
  }
  resumen.congeladas = congeladas.size;

  if (congeladas.size > 0) {
    const externos = new Map(pendientes.map((p) => [p.pedidoId, p.pedidoIdExterno]));
    const ids = [...congeladas].map((id) => externos.get(id) ?? id);
    const listado = ids.slice(0, MAXIMO_IDS_AUDITORIA).join(", ") + (ids.length > MAXIMO_IDS_AUDITORIA ? ` y ${ids.length - MAXIMO_IDS_AUDITORIA} más` : "");
    const desde = { importacion: "al importar la tabla maestra", fila_manual: "al guardar una fila de la tabla maestra", boton: "con «Aplicar costos de la maestra»" }[entrada.origen];
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId: entrada.usuarioId,
      actorTipo: "persona",
      accion: "congelar_por_maestra",
      entidad: "pedidos_finanzas",
      valorNuevo: listado,
      detalle: `Congeló el costo de ${congeladas.size} venta(s) que estaban sin costo, ${desde}. Siguen sin costo: ${resumen.sinCodigo} sin SKU, ${resumen.sinCostoEnMaestra} con SKU sin costo en la maestra, ${resumen.otrasReglas} por otras reglas.`,
    });
  }
  return resumen;
}

// Cuántas ventas YA congeladas de estos SKU tienen un costo distinto al de
// la maestra hoy. Misma comparación que la vista del recálculo de #131
// (sin corrección manual, con costo en la maestra), pero solo cuenta.
async function contarCongeladasConCostoDistinto(tx: Tx, empresaId: string, codigos: string[]): Promise<number> {
  if (codigos.length === 0) return 0;
  const lineas = await tx
    .select({ pedidoId: pedidoItems.pedidoId, linea: pedidoItems.linea, skuCodigo: pedidoItems.skuCodigo, cantidad: pedidoItems.cantidad, costoCongelado: pedidoItems.costoCongelado })
    .from(pedidoItems)
    .innerJoin(pedidosFinanzas, and(eq(pedidosFinanzas.pedidoId, pedidoItems.pedidoId), eq(pedidosFinanzas.empresaId, empresaId)))
    .where(and(eq(pedidoItems.empresaId, empresaId), isNotNull(pedidosFinanzas.congeladoTs), inArray(pedidoItems.skuCodigo, codigos)));
  if (lineas.length === 0) return 0;

  const filas = await tx
    .select({ sku: costosSku.skuCodigo, costo: costosSku.costo })
    .from(costosSku)
    .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, codigosParaMaestra(codigos))));
  const maestra = new Map<string, MaestraSku>(filas.map((f) => [f.sku, { costo: f.costo, empaque: null, empaqueProveedor: null, envioAgencia: null }]));

  const idsPedidos = [...new Set(lineas.map((l) => l.pedidoId))];
  const corregidas = await tx
    .select({ pedidoId: ventasCorrecciones.pedidoId, linea: ventasCorrecciones.linea })
    .from(ventasCorrecciones)
    .where(
      and(
        eq(ventasCorrecciones.empresaId, empresaId),
        inArray(ventasCorrecciones.pedidoId, idsPedidos),
        eq(ventasCorrecciones.campo, "costo_producto"),
        isNull(ventasCorrecciones.anuladaTs)
      )
    );

  const distintas = new Set<string>();
  for (const l of lineas) {
    if (corregidas.some((c) => c.pedidoId === l.pedidoId && (c.linea === null || c.linea === l.linea))) continue;
    const { costoUnitario } = resolverCostoSku(l.skuCodigo, maestra);
    if (costoUnitario === null) continue;
    const nuevo = desdeCentavos(aCentavos(costoUnitario) * BigInt(l.cantidad));
    if (l.costoCongelado !== nuevo) distintas.add(l.pedidoId);
  }
  return distintas.size;
}

export async function congelarVentasPendientesPorSku(entrada: EntradaAplicarCostos): Promise<ResumenAplicarCostos> {
  await requierePermiso(entrada.usuarioId, entrada.empresaId, "finanzas", "modificar");
  const codigos = entrada.skus ? codigosAfectados(entrada.skus) : null;
  // Lista de SKU vacía = nada que aplicar (no "todas").
  if (codigos && codigos.length === 0) return { ...RESUMEN_VACIO };
  return dbComoEmpresa(entrada.empresaId, async (tx) => {
    const resumen = await congelarPendientes(tx, entrada, codigos);
    if (codigos) resumen.congeladasConCostoDistinto = await contarCongeladasConCostoDistinto(tx, entrada.empresaId, codigos);
    return resumen;
  });
}
