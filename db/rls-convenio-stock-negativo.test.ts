import { readFileSync } from "fs";
import { join } from "path";
import postgres from "postgres";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, despachoConvenioItems, despachosConvenio, despachosMl, kardexMovimientos, pedidosFinanzas, pedidoItems, pedidos, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { StockInsuficienteError } from "../lib/inventario/calculos";
import { cambiarVisibilidadBodega, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { despacharAutomaticoAConvenio, liberarConvenioDePedidoCancelado } from "../lib/convenios/auto-despacho";
import { enviarPedidoAConvenio, marcarDespachadoConvenio } from "../lib/convenios/despachos";
import { alertasStockConvenioComoDuena, alertasStockConvenioComoVendedora } from "../lib/convenios/alertas-stock";
import { listarDespachosConvenioComoDuena, listarDespachosConvenioComoVendedora } from "../lib/convenios/despachos";

// Regla de Sharel (4-dic, orden 2000019990142964) contra Postgres real: con
// convenio de bodega activo la orden entra SIEMPRE y el saldo de la dueña
// queda en negativo. A = dueña (Infinity) SIN stock, B = vendedora,
// C = otra empresa ajena al convenio. Nada toca Mercado Libre.
describe("convenio con stock en negativo", () => {
  let A: string, B: string, C: string, usuarioA: string, usuarioB: string, bodegaA: string, skuA: string;
  const sufijo = Math.random().toString(36).slice(2, 8);
  const codigo = `NEG-${sufijo}`.toUpperCase();

  async function ventaDeB(cantidad: number, sku = codigo) {
    const venta = await crearVentaDePrueba(B, { lineas: 1 });
    await dbComoEmpresa(B, async (tx) => {
      await tx.update(pedidos).set({ fecha: new Date() }).where(eq(pedidos.id, venta.pedidoId));
      await tx.update(pedidoItems).set({ skuCodigo: sku, cantidad }).where(eq(pedidoItems.pedidoId, venta.pedidoId));
    });
    return venta.pedidoId;
  }
  const saldo = async () => {
    const [f] = await dbComoEmpresa(A, (tx) =>
      tx
        .select({ d: stockBodega.disponible, r: stockBodega.reservado })
        .from(stockBodega)
        .where(and(eq(stockBodega.empresaId, A), eq(stockBodega.bodegaId, bodegaA), eq(stockBodega.skuId, skuA)))
    );
    return f;
  };
  const despachoDe = async (pedidoId: string) =>
    (await dbComoEmpresa(B, (tx) => tx.select().from(despachosConvenio).where(and(eq(despachosConvenio.empresaVendedoraId, B), eq(despachosConvenio.pedidoId, pedidoId)))))[0];

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    const dos = await crearDosEmpresas();
    A = uno.empresaAId;
    B = uno.empresaBId;
    C = dos.empresaAId;
    usuarioA = uno.usuarioAId;
    usuarioB = uno.usuarioBId;
    bodegaA = (await crearBodega(A, usuarioA, { nombre: `Infinity ${sufijo}`, tipo: "propia" })).id;
    skuA = (await dbComoEmpresa(A, (tx) => tx.insert(skus).values({ empresaId: A, codigo, nombre: "Producto" }).returning({ id: skus.id })))[0].id;
    await cambiarVisibilidadBodega(A, usuarioA, bodegaA, "publica", "Medellín");
    await dbComoEmpresa(B, (tx) => tx.insert(costosSku).values({ empresaId: B, skuCodigo: codigo, costo: "1234" }));
    await solicitarConvenio(B, usuarioB, bodegaA);
    await decidirConvenio(A, usuarioA, (await listarConvenios(B)).comoVendedora[0].id, "activo");
    await new Promise((r) => setTimeout(r, 20));
  });

  it("reservar con disponible 0 deja disponible −n y reservado +n, y el kardex lo registra", async () => {
    const p = await ventaDeB(2);
    expect((await despacharAutomaticoAConvenio(B, p)).creado).toBe(true);
    expect(await saldo()).toEqual({ d: -2, r: 2 });
    const d = await despachoDe(p);
    expect(d.stockReserva).toBe("reservado");
    const [k] = await dbComoEmpresa(A, (tx) =>
      tx.select().from(kardexMovimientos).where(and(eq(kardexMovimientos.empresaId, A), eq(kardexMovimientos.referenciaId, d.id), eq(kardexMovimientos.tipo, "reserva")))
    );
    expect(k.saldoDisponible).toBe(-2);
    expect(k.saldoReservado).toBe(2);
    // El aviso de la tarjeta, para las dos partes.
    expect((await alertasStockConvenioComoDuena(A, await listarDespachosConvenioComoDuena(A))).get(d.id)).toBe("sin_stock");
    expect((await alertasStockConvenioComoVendedora(B, await listarDespachosConvenioComoVendedora(B))).get(d.id)).toBe("sin_stock");
  });

  it("dos órdenes seguidas del mismo SKU suman al negativo", async () => {
    const p = await ventaDeB(1);
    expect((await despacharAutomaticoAConvenio(B, p)).creado).toBe(true);
    expect(await saldo()).toEqual({ d: -3, r: 3 });
  });

  it("una salida normal (no convenio) sobre el negativo se sigue rechazando", async () => {
    await expect(
      aplicarMovimientos(A, { claveIdempotencia: `sal-${sufijo}`, origen: "manual", actor: { tipo: "persona", usuarioId: usuarioA }, lineas: [{ tipo: "salida", bodegaId: bodegaA, skuId: skuA, cantidad: 1 }] })
    ).rejects.toBeInstanceOf(StockInsuficienteError);
    expect(await saldo()).toEqual({ d: -3, r: 3 });
  });

  it("liberar al cancelar devuelve el saldo", async () => {
    const p = await ventaDeB(1);
    await despacharAutomaticoAConvenio(B, p);
    expect(await saldo()).toEqual({ d: -4, r: 4 });
    await dbComoEmpresa(B, (tx) => tx.update(pedidosFinanzas).set({ cancelada: true }).where(and(eq(pedidosFinanzas.empresaId, B), eq(pedidosFinanzas.pedidoId, p))));
    expect((await liberarConvenioDePedidoCancelado(B, p)).liberado).toBe(true);
    expect(await saldo()).toEqual({ d: -3, r: 3 });
    expect((await despachoDe(p)).estado).toBe("cancelado");
  });

  it("confirmar al salir baja lo reservado sin volver a descontar el disponible", async () => {
    const [d] = await dbComoEmpresa(A, (tx) =>
      tx.select().from(despachosConvenio).where(and(eq(despachosConvenio.empresaDuenaId, A), eq(despachosConvenio.estado, "pendiente"))).limit(1)
    );
    await marcarDespachadoConvenio(A, usuarioA, d.id, "GUIA-NEG");
    const despues = await saldo();
    expect(despues.d).toBe(-3);
    expect(despues.r).toBeLessThan(3);
    expect(despues.r).toBeGreaterThanOrEqual(0);
  });

  it("una entrada posterior neutraliza el negativo y apaga el aviso", async () => {
    await aplicarMovimientos(A, { claveIdempotencia: `ent1-${sufijo}`, origen: "manual", actor: { tipo: "persona", usuarioId: usuarioA }, lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: skuA, cantidad: 2 }] });
    expect((await saldo()).d).toBe(-1);
    await aplicarMovimientos(A, { claveIdempotencia: `ent2-${sufijo}`, origen: "manual", actor: { tipo: "persona", usuarioId: usuarioA }, lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: skuA, cantidad: 1 }] });
    expect((await saldo()).d).toBe(0);
    expect((await alertasStockConvenioComoDuena(A, await listarDespachosConvenioComoDuena(A))).size).toBe(0);
  });

  // Desde el 5-dic (Refs #855) solo por el envío MANUAL desde el convenio.
  it("SKU que no existe en la dueña (envío manual): entra sin reserva, sin crear SKU, con su aviso", async () => {
    const p = await ventaDeB(1, `NOEXISTE-${sufijo}`.toUpperCase());
    const [{ numero }] = await dbComoEmpresa(B, (tx) => tx.select({ numero: pedidos.pedidoIdExterno }).from(pedidos).where(eq(pedidos.id, p)));
    const convenioId = (await listarConvenios(B)).comoVendedora[0].id;
    expect((await enviarPedidoAConvenio(B, usuarioB, numero, convenioId)).despachoId).toBeTruthy();
    const d = await despachoDe(p);
    expect(d.stockReserva).toBe("sin_reserva");
    const creados = await dbComoEmpresa(A, (tx) => tx.select().from(skus).where(and(eq(skus.empresaId, A), eq(skus.codigo, `NOEXISTE-${sufijo}`.toUpperCase()))));
    expect(creados).toHaveLength(0);
    expect((await alertasStockConvenioComoDuena(A, await listarDespachosConvenioComoDuena(A))).get(d.id)).toBe("sku_no_existe");
  });

  it("aislamiento: C no ve el saldo negativo ni los despachos de A y B", async () => {
    expect(await dbComoEmpresa(C, (tx) => tx.select().from(stockBodega).where(eq(stockBodega.skuId, skuA)))).toHaveLength(0);
    expect(await dbComoEmpresa(C, (tx) => tx.select().from(despachosConvenio))).toHaveLength(0);
    expect(await dbComoEmpresa(C, (tx) => tx.select().from(kardexMovimientos).where(eq(kardexMovimientos.skuId, skuA)))).toHaveLength(0);
    expect((await listarConvenios(C)).comoVendedora).toHaveLength(0);
  });
});

// Backfill del final de db/rls-setup.sql (acotado, 4-dic): solo reserva
// despachos VIVOS. Se ejecuta el MISMO bloque DO del archivo con la conexión
// de dueño de la base (DATABASE_URL de CI, como perfil-domiciliario.test.ts):
// app_user no puede llamar _reservar_stock_convenio.
describe("backfill de reservas del convenio (solo despachos vivos)", () => {
  let A: string, B: string, bodegaA: string, skuA: string, convenioId: string;
  const sufijo = Math.random().toString(36).slice(2, 8);
  const codigo = `BF-${sufijo}`.toUpperCase();
  const clienteDueno = postgres(process.env.DATABASE_URL ?? "", { max: 1 });
  afterAll(async () => {
    await clienteDueno.end();
  });

  const bloqueBackfill = () => {
    const rls = readFileSync(join(process.cwd(), "db/rls-setup.sql"), "utf8");
    const inicio = rls.indexOf("-- Backfill (idempotente): despachos pendientes anteriores a la reserva.");
    const fin = rls.indexOf("END $$;", inicio) + "END $$;".length;
    expect(inicio).toBeGreaterThan(0);
    return rls.slice(inicio, fin);
  };
  const saldo = async () => {
    const [f] = await dbComoEmpresa(A, (tx) =>
      tx
        .select({ d: stockBodega.disponible, r: stockBodega.reservado })
        .from(stockBodega)
        .where(and(eq(stockBodega.empresaId, A), eq(stockBodega.bodegaId, bodegaA), eq(stockBodega.skuId, skuA)))
    );
    return f ?? { d: 0, r: 0 };
  };

  // Despacho 'sin_reserva' creado a mano por la vendedora (como uno anterior a la reserva).
  async function despachoSinReserva(opciones: { tipoEnvio?: string; creadoTs?: Date; envio?: { status?: string; substatus?: string; logisticType?: "fulfillment" | "self_service" } } = {}) {
    const venta = await crearVentaDePrueba(B, { lineas: 1 });
    return dbComoEmpresa(B, async (tx) => {
      const [d] = await tx
        .insert(despachosConvenio)
        .values({
          convenioId,
          bodegaId: bodegaA,
          empresaDuenaId: A,
          empresaVendedoraId: B,
          pedidoId: venta.pedidoId,
          numeroPedido: `BF-${venta.pedidoId}`,
          tipoEnvio: opciones.tipoEnvio ?? null,
          vendedoraNombre: "Vendedora",
          ...(opciones.creadoTs ? { creadoTs: opciones.creadoTs } : {}),
        })
        .returning({ id: despachosConvenio.id });
      await tx.insert(despachoConvenioItems).values({ despachoId: d.id, empresaDuenaId: A, empresaVendedoraId: B, sku: codigo, cantidad: 2 });
      if (opciones.envio) {
        await tx.insert(despachosMl).values({
          empresaId: B,
          pedidoId: venta.pedidoId,
          cuentaMlId: venta.cuentaMlId,
          shipmentIdExterno: `ENV-${d.id}`,
          status: opciones.envio.status ?? "ready_to_ship",
          substatus: opciones.envio.substatus ?? null,
          logisticType: opciones.envio.logisticType ?? "self_service",
        });
      }
      return d.id;
    });
  }
  const reservaDe = async (id: string) => (await dbComoEmpresa(B, (tx) => tx.select({ r: despachosConvenio.stockReserva }).from(despachosConvenio).where(eq(despachosConvenio.id, id))))[0].r;

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    A = uno.empresaAId;
    B = uno.empresaBId;
    bodegaA = (await crearBodega(A, uno.usuarioAId, { nombre: `Infinity BF ${sufijo}`, tipo: "propia" })).id;
    skuA = (await dbComoEmpresa(A, (tx) => tx.insert(skus).values({ empresaId: A, codigo, nombre: "Producto BF" }).returning({ id: skus.id })))[0].id;
    await cambiarVisibilidadBodega(A, uno.usuarioAId, bodegaA, "publica", "Medellín");
    await solicitarConvenio(B, uno.usuarioBId, bodegaA);
    convenioId = (await listarConvenios(B)).comoVendedora[0].id;
    await decidirConvenio(A, uno.usuarioAId, convenioId, "activo");
  });

  it("Full y ya salido no reservan; el pendiente reciente sí, en negativo", async () => {
    const full = await despachoSinReserva({ tipoEnvio: "fulfillment" });
    const fullPorEnvio = await despachoSinReserva({ envio: { logisticType: "fulfillment" } });
    const salido = await despachoSinReserva({ envio: { status: "shipped" } });
    const recogido = await despachoSinReserva({ envio: { status: "ready_to_ship", substatus: "picked_up" } });
    const viejo = await despachoSinReserva({ creadoTs: new Date(Date.now() - 100 * 3600_000) });
    const vivo = await despachoSinReserva({ envio: { status: "ready_to_ship" } });

    await clienteDueno.unsafe(bloqueBackfill());

    for (const id of [full, fullPorEnvio, salido, recogido, viejo]) expect(await reservaDe(id)).toBe("sin_reserva");
    expect(await reservaDe(vivo)).toBe("reservado");
    // Sin stock en la dueña: el único reservado deja el disponible en −2.
    expect(await saldo()).toEqual({ d: -2, r: 2 });

    // Idempotente: correrlo otra vez no aparta dos veces.
    await clienteDueno.unsafe(bloqueBackfill());
    expect(await saldo()).toEqual({ d: -2, r: 2 });
  });
});
