// Issue #130 (Z-FIN-08) — escritura idempotente de una venta en
// pedidos_finanzas + pedido_items, en una sola transacción.
//
// Orden: pedido → cabecera → líneas (las líneas cuelgan de la cabecera
// por FK compuesta, #129).
//
// Qué se actualiza en cada sincronización: valor, reembolsos, comisión,
// flete, cancelada, forma de entrega, envío y pack, y las fechas de
// pago, despacho y entrega (una fecha ya guardada nunca se borra si ML
// no la manda). Lo congelado (costo, empaque, envío, título, imagen)
// no se toca nunca una vez escrito: solo el recálculo masivo confirmado
// (lib/finanzas/recalcular-costos.ts) cambia un costo congelado.
//
// Mientras la venta no está congelada se reevalúa en cada pasada: al
// cargar el costo en la maestra, la próxima sincronización la congela.
//
// Por pagar automático (28-nov): junto con el empaque y el envío se
// congela a qué tercero se le deben (el habitual de ese momento,
// lib/finanzas/por-pagar-ventas.ts). Cambiar de habitual después no
// mueve la deuda de las ventas ya congeladas.

import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { db } from "@/db";
import { dbComoEmpresa } from "@/db/empresa-context";
import { configuracionFinanzas, costosSku, pedidoItems, pedidos, pedidosFinanzas, publicaciones, skus, terceros } from "@/db/schema";
import { normalizarSkuCodigo } from "@/lib/costos-sku";
import { codigosParaMaestra } from "./combo-sku";
import { congelarPaquete, type AlertaCongelado, type EstadoCosteo, type MaestraSku, type OrdenACongelar } from "./congelar";
import { tercerosDeLaVenta, type TercerosHabituales } from "./por-pagar-ventas";
import { aCentavos, desdeCentavos, repartirProporcional } from "./utilidad-venta";
import type { VentaMl } from "./venta-ml";

type Tx = typeof db;

export type ResultadoGuardarVenta = {
  pedidoId: string;
  estadoCosteo: EstadoCosteo;
  congelada: boolean;
  // Venta congelada en esta pasada (y no antes).
  recienCongelada: boolean;
  alertas: AlertaCongelado[];
  // La venta se insertó en esta pasada (no existía). La usa la
  // notificación de venta nueva en el celular (28-nov).
  nueva?: boolean;
};

function skuNormalizadoONull(codigo: string | null): string | null {
  if (codigo === null) return null;
  const limpio = codigo.trim();
  return limpio ? normalizarSkuCodigo(limpio) : null;
}

function repartirONull(total: string | null, pesos: bigint[]): (string | null)[] {
  if (total === null || pesos.length === 0) return pesos.map(() => null);
  return repartirProporcional(aCentavos(total), pesos).map(desdeCentavos);
}

function sumaONull(valores: (string | null)[]): string | null {
  const presentes = valores.filter((v): v is string => v !== null);
  return presentes.length ? desdeCentavos(presentes.reduce((s, v) => s + aCentavos(v), BigInt(0))) : null;
}

export async function guardarVentaFinanzas(empresaId: string, cuentaMlId: string, venta: VentaMl): Promise<ResultadoGuardarVenta> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [pedido] = await tx
      .insert(pedidos)
      .values({
        empresaId,
        cuentaMlId,
        pedidoIdExterno: venta.pedidoIdExterno,
        fecha: venta.fecha,
        total: venta.total,
        moneda: venta.moneda,
        estado: venta.estado,
        envioCiudad: venta.envioCiudad ?? null,
        envioDepartamento: venta.envioDepartamento ?? null,
      })
      .onConflictDoUpdate({
        target: [pedidos.empresaId, pedidos.pedidoIdExterno],
        set: {
          estado: venta.estado,
          // Nunca se borra un destino que ML deje de mandar.
          envioCiudad: sql`coalesce(excluded.envio_ciudad, ${pedidos.envioCiudad})`,
          envioDepartamento: sql`coalesce(excluded.envio_departamento, ${pedidos.envioDepartamento})`,
        },
      })
      // xmax = 0 solo en la fila recién insertada (no en la actualizada por
      // el ON CONFLICT): así se sabe si la venta es nueva sin otra consulta.
      .returning({ id: pedidos.id, nueva: sql<boolean>`(xmax = 0)` });
    const pedidoId = pedido.id;
    const nueva = pedido.nueva === true;

    const [cabecera] = await tx
      .insert(pedidosFinanzas)
      .values({
        empresaId,
        pedidoId,
        cuentaMlId,
        formaEntrega: venta.formaEntrega,
        fechaPagoAprobado: venta.fechaPagoAprobado,
        valorVenta: venta.valorVenta,
        reembolsos: venta.reembolsos,
        comisionMl: venta.comisionMl,
        fleteMl: venta.fleteMl,
        cancelada: venta.cancelada,
        shipmentIdExterno: venta.shipmentIdExterno,
        packIdExterno: venta.packIdExterno,
        fechaDespacho: venta.fechaDespacho,
        fechaEntrega: venta.fechaEntrega,
      })
      .onConflictDoUpdate({
        target: pedidosFinanzas.pedidoId,
        set: {
          formaEntrega: venta.formaEntrega,
          valorVenta: venta.valorVenta,
          reembolsos: venta.reembolsos,
          comisionMl: venta.comisionMl,
          fleteMl: venta.fleteMl,
          cancelada: venta.cancelada,
          sincronizadoTs: new Date(),
          // Nunca se borra un dato que ML deje de mandar.
          fechaPagoAprobado: sql`coalesce(excluded.fecha_pago_aprobado, ${pedidosFinanzas.fechaPagoAprobado})`,
          shipmentIdExterno: sql`coalesce(excluded.shipment_id_externo, ${pedidosFinanzas.shipmentIdExterno})`,
          packIdExterno: sql`coalesce(excluded.pack_id_externo, ${pedidosFinanzas.packIdExterno})`,
          fechaDespacho: sql`coalesce(excluded.fecha_despacho, ${pedidosFinanzas.fechaDespacho})`,
          fechaEntrega: sql`coalesce(excluded.fecha_entrega, ${pedidosFinanzas.fechaEntrega})`,
        },
      })
      .returning({
        congeladoTs: pedidosFinanzas.congeladoTs,
        estadoCosteo: pedidosFinanzas.estadoCosteo,
        shipmentIdExterno: pedidosFinanzas.shipmentIdExterno,
        formaEntrega: pedidosFinanzas.formaEntrega,
      });

    await guardarLineas(tx, empresaId, pedidoId, venta, cabecera.congeladoTs !== null);

    if (cabecera.congeladoTs) {
      return { pedidoId, estadoCosteo: cabecera.estadoCosteo, congelada: true, recienCongelada: false, alertas: [], nueva };
    }
    const propio = await congelarSiCorresponde(tx, empresaId, pedidoId, cabecera.shipmentIdExterno, cabecera.formaEntrega);
    return { pedidoId, estadoCosteo: propio.estadoCosteo, congelada: propio.congelada, recienCongelada: propio.recienCongelada, alertas: propio.alertas, nueva };
  });
}

// `congelada`: la venta ya tiene su foto de costo. Mientras NO lo esté,
// el SKU de cada línea se actualiza con lo que trae ML ahora (bug real,
// JCR dic-2026: una venta guardada sin SKU, o con el del ítem en vez del
// de la variación, nunca encontraba su costo en la maestra). Ya
// congelada, el SKU no se toca: el costo se congeló contra ese SKU.
async function guardarLineas(tx: Tx, empresaId: string, pedidoId: string, venta: VentaMl, congelada: boolean): Promise<void> {
  if (venta.lineas.length === 0) return;
  const valores = venta.lineas.map((l) => desdeCentavos(aCentavos(l.precioUnitario) * BigInt(l.cantidad)));
  const pesos = valores.map(aCentavos);
  // Comisión y flete se reparten por peso entre las líneas (suma exacta).
  const comisiones = repartirONull(venta.comisionMl, pesos);
  const fletes = repartirONull(venta.fleteMl, pesos);

  const codigos = venta.lineas.map((l) => skuNormalizadoONull(l.skuCodigo));
  const codigosUnicos = [...new Set(codigos.filter((c): c is string => c !== null))];
  const enCatalogo = codigosUnicos.length
    ? await tx
        .select({ id: skus.id, codigo: sql<string>`upper(btrim(${skus.codigo}))` })
        .from(skus)
        .where(and(eq(skus.empresaId, empresaId), inArray(sql`upper(btrim(${skus.codigo}))`, codigosUnicos)))
    : [];
  const idsItems = [...new Set(venta.lineas.map((l) => l.itemIdExterno).filter(Boolean))];
  const enPublicaciones = idsItems.length
    ? await tx
        .select({ id: publicaciones.id, externo: publicaciones.publicacionIdExterno })
        .from(publicaciones)
        .where(and(eq(publicaciones.empresaId, empresaId), inArray(publicaciones.publicacionIdExterno, idsItems)))
    : [];
  const skuIdPorCodigo = new Map(enCatalogo.map((s) => [s.codigo, s.id]));
  const publicacionPorItem = new Map(enPublicaciones.map((p) => [p.externo, p.id]));

  // La venta sigue sin congelar en el momento del UPDATE.
  const sinCongelar = sql`exists (select 1 from ${pedidosFinanzas} where ${pedidosFinanzas.pedidoId} = ${pedidoId} and ${pedidosFinanzas.empresaId} = ${empresaId} and ${pedidosFinanzas.congeladoTs} is null)`;

  for (const [i, linea] of venta.lineas.entries()) {
    const codigo = codigos[i];
    await tx
      .insert(pedidoItems)
      .values({
        empresaId,
        pedidoId,
        linea: i + 1,
        publicacionId: publicacionPorItem.get(linea.itemIdExterno) ?? null,
        itemIdExterno: linea.itemIdExterno,
        skuCodigo: codigo,
        skuId: codigo ? (skuIdPorCodigo.get(codigo) ?? null) : null,
        cantidad: linea.cantidad,
        precioUnitario: linea.precioUnitario,
        valorLinea: valores[i],
        comisionMl: comisiones[i],
        fleteMl: fletes[i],
        titulo: linea.titulo,
        imagenUrl: linea.imagenUrl,
      })
      .onConflictDoUpdate({
        target: [pedidoItems.pedidoId, pedidoItems.linea],
        // Solo lo que ML sigue moviendo. El título queda como se guardó la
        // primera vez. La imagen también, salvo que estuviera vacía (issue
        // #805: si /items falló en el webhook, la foto quedaba null para
        // siempre): se completa, y una foto ya guardada nunca se pisa.
        // El SKU: solo sin congelar y solo si ML trae uno (un SKU ya
        // guardado no se borra porque ML deje de mandarlo).
        set: {
          comisionMl: comisiones[i],
          fleteMl: fletes[i],
          imagenUrl: sql`coalesce(${pedidoItems.imagenUrl}, ${linea.imagenUrl})`,
          ...(!congelada && codigo
            ? {
                // Guarda en SQL además del `congelada` leído antes: si otra
                // transacción congeló la venta en el medio («Aplicar costos de
                // la maestra»), el SKU congelado se queda como estaba.
                skuCodigo: sql`case when ${sinCongelar} then ${codigo}::text else ${pedidoItems.skuCodigo} end`,
                skuId: sql`case when ${sinCongelar} then ${skuIdPorCodigo.get(codigo) ?? null}::uuid else ${pedidoItems.skuId} end`,
              }
            : {}),
        },
      });
  }
}

async function leerMaestra(tx: Tx, empresaId: string, codigos: string[]): Promise<Map<string, MaestraSku>> {
  if (codigos.length === 0) return new Map();
  const filas = await tx
    .select({
      sku: costosSku.skuCodigo,
      costo: costosSku.costo,
      empaque: costosSku.empaque,
      envioAgencia: costosSku.envioAgencia,
      empaqueProveedor: terceros.empaque,
    })
    .from(costosSku)
    .leftJoin(terceros, and(eq(terceros.id, costosSku.terceroId), eq(terceros.empresaId, costosSku.empresaId)))
    // Cada SKU y, si es combo X2/X3, su base (combo-sku.ts): una sola consulta.
    .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, codigosParaMaestra(codigos))));
  return new Map(filas.map((f) => [f.sku, { costo: f.costo, empaque: f.empaque, envioAgencia: f.envioAgencia, empaqueProveedor: f.empaqueProveedor }]));
}

// También la usa «Aplicar costos de la maestra»
// (lib/finanzas/aplicar-costos-maestra.ts) sobre ventas ya guardadas y
// sin congelar: una sola regla de congelado para las dos. Solo se llama
// con una venta NO congelada. `pedidosCongelados` = todas las órdenes del
// paquete que quedaron congeladas en esta pasada (la propia y hermanas).
export async function congelarSiCorresponde(
  tx: Tx,
  empresaId: string,
  pedidoId: string,
  shipmentIdExterno: string | null,
  formaEntrega: VentaMl["formaEntrega"]
): Promise<ResultadoGuardarVenta & { pedidosCongelados: string[] }> {
  // Paquete = el envío. Entran las órdenes del mismo envío que tampoco
  // están congeladas; las ya congeladas solo aportan lo que ya cobraron.
  const hermanas = shipmentIdExterno
    ? await tx
        .select({ pedidoId: pedidosFinanzas.pedidoId, congeladoTs: pedidosFinanzas.congeladoTs, empaque: pedidosFinanzas.empaqueCongelado, envio: pedidosFinanzas.envioAgenciaCongelado })
        .from(pedidosFinanzas)
        .where(and(eq(pedidosFinanzas.empresaId, empresaId), eq(pedidosFinanzas.shipmentIdExterno, shipmentIdExterno), ne(pedidosFinanzas.pedidoId, pedidoId)))
    : [];
  const congeladas = hermanas.filter((h) => h.congeladoTs);
  const idsOrdenes = [pedidoId, ...hermanas.filter((h) => !h.congeladoTs).map((h) => h.pedidoId)];

  const lineas = await tx
    .select({ pedidoId: pedidoItems.pedidoId, linea: pedidoItems.linea, cantidad: pedidoItems.cantidad, valorLinea: pedidoItems.valorLinea, skuCodigo: pedidoItems.skuCodigo })
    .from(pedidoItems)
    .where(and(eq(pedidoItems.empresaId, empresaId), inArray(pedidoItems.pedidoId, idsOrdenes)))
    .orderBy(pedidoItems.linea);
  const ordenes: OrdenACongelar[] = idsOrdenes.map((id) => ({ pedidoId: id, lineas: lineas.filter((l) => l.pedidoId === id) }));

  const codigos = [...new Set(lineas.map((l) => l.skuCodigo).filter((c): c is string => c !== null))];
  const maestra = await leerMaestra(tx, empresaId, codigos);
  const [config] = await tx.select({ flexValor: configuracionFinanzas.flexValor }).from(configuracionFinanzas).where(eq(configuracionFinanzas.empresaId, empresaId));

  const resultado = congelarPaquete({
    formaEntrega,
    flexValor: config?.flexValor ?? null,
    maestra,
    ordenes,
    yaCobrado: congeladas.length
      ? { empaque: sumaONull(congeladas.map((c) => c.empaque)), envio: sumaONull(congeladas.map((c) => c.envio)) }
      : undefined,
  });

  const habituales = resultado.ordenes.some((o) => o.congelar) ? await leerTercerosHabituales(tx, empresaId) : null;

  const ahora = new Date();
  const pedidosCongelados: string[] = [];
  for (const orden of resultado.ordenes) {
    if (!orden.congelar) {
      await tx
        .update(pedidosFinanzas)
        .set({ estadoCosteo: orden.estadoCosteo })
        .where(and(eq(pedidosFinanzas.pedidoId, orden.pedidoId), isNull(pedidosFinanzas.congeladoTs)));
      continue;
    }
    const marcadas = await tx
      .update(pedidosFinanzas)
      .set({
        estadoCosteo: "completo",
        empaqueCongelado: orden.empaque,
        envioAgenciaCongelado: orden.envio,
        ...tercerosDeLaVenta(formaEntrega, { empaque: orden.empaque, envio: orden.envio }, habituales!),
        congeladoTs: ahora,
      })
      .where(and(eq(pedidosFinanzas.pedidoId, orden.pedidoId), isNull(pedidosFinanzas.congeladoTs)))
      .returning({ id: pedidosFinanzas.id });
    if (marcadas.length === 0) continue;
    pedidosCongelados.push(orden.pedidoId);
    for (const linea of orden.lineas) {
      await tx
        .update(pedidoItems)
        .set({ costoCongelado: linea.costo, empaqueCongelado: linea.empaque, envioCongelado: linea.envio })
        .where(and(eq(pedidoItems.pedidoId, orden.pedidoId), eq(pedidoItems.linea, linea.linea)));
    }
  }

  const propia = resultado.ordenes.find((o) => o.pedidoId === pedidoId)!;
  return {
    pedidoId,
    estadoCosteo: propia.estadoCosteo,
    congelada: propia.congelar,
    recienCongelada: propia.congelar,
    alertas: resultado.alertas,
    pedidosCongelados,
  };
}

// Habituales activos de la empresa (a lo sumo uno por concepto: índices
// únicos en terceros). Sin habitual marcado, ese concepto no genera
// deuda automática.
async function leerTercerosHabituales(tx: Tx, empresaId: string): Promise<TercerosHabituales> {
  const filas = await tx
    .select({
      id: terceros.id,
      empaque: terceros.predeterminadoEmpaque,
      agencia: terceros.predeterminadoEnvioAgencia,
      flex: terceros.predeterminadoFlex,
    })
    .from(terceros)
    .where(and(eq(terceros.empresaId, empresaId), eq(terceros.activo, true)));
  return {
    empaque: filas.find((f) => f.empaque)?.id ?? null,
    agencia: filas.find((f) => f.agencia)?.id ?? null,
    flex: filas.find((f) => f.flex)?.id ?? null,
  };
}
