import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, cuentasFalabella, despachosConvenio, membresias, pedidosFalabella, roles, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { cambiarVisibilidadBodega, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { despacharAutomaticoAConvenioFalabella, listarOrdenesFalabellaParaConvenio, procesarConvenioFalabella } from "../lib/convenios/auto-despacho-falabella";
import { devolverDespachoConvenio, listarDespachosConvenioComoDuenaConContexto, listarDevueltosComoVendedora, marcarDespachadoConvenio, resolverDevolucionConvenio } from "../lib/convenios/despachos";

// Convenio de bodega con órdenes de Falabella (Refs #855) contra Postgres real.
// A = dueña (infinity), B = vendedora con convenio y cuenta de Falabella,
// C = otra empresa sin convenio. Nada llama a Falabella: las órdenes se
// escriben directo en pedidos_falabella, como las dejaría importarPedidos.
describe("convenio de bodega con Falabella", () => {
  let A: string, B: string, C: string, usuarioA: string, usuarioB: string, bodegaA: string, cuentaB: string;
  const sufijo = Math.random().toString(36).slice(2, 8);

  async function ordenDeB(opciones: { skus?: string[]; estado?: string; fecha?: Date; envio?: string } = {}) {
    const orderId = `OID-${randomUUID().slice(0, 8)}`;
    const numero = `ON-${randomUUID().slice(0, 8)}`;
    const items = (opciones.skus ?? ["REF-1"]).map((sku, i) => ({ OrderItemId: `${orderId}-${i}`, Sku: sku, Name: `Producto ${sku}`, ItemPrice: "50000.00", PaidPrice: "50000.00", Status: opciones.estado ?? "pending", Currency: "COP", ShippingType: opciones.envio ?? "Dropshipping" }));
    const [fila] = await dbComoEmpresa(B, (tx) =>
      tx
        .insert(pedidosFalabella)
        .values({ empresaId: B, cuentaFalabellaId: cuentaB, pedidoIdExterno: orderId, numeroOrden: numero, fecha: opciones.fecha ?? new Date(), total: "50000.00", moneda: "COP", estado: opciones.estado ?? "pending", items })
        .returning({ id: pedidosFalabella.id, estado: pedidosFalabella.estado, fecha: pedidosFalabella.fecha })
    );
    return { ...fila, numero };
  }
  const despachosDeB = () => dbComoEmpresa(B, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.marketplace, "falabella")));
  const stockA = async () => {
    const [s] = await dbComoEmpresa(A, (tx) => tx.select({ d: stockBodega.disponible, r: stockBodega.reservado }).from(stockBodega).where(eq(stockBodega.bodegaId, bodegaA)));
    return s;
  };

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    const dos = await crearDosEmpresas();
    A = uno.empresaAId;
    B = uno.empresaBId;
    C = dos.empresaAId;
    usuarioA = uno.usuarioAId;
    usuarioB = uno.usuarioBId;
    // listarDespachosConvenioComoDuenaConContexto exige ventas.consultar: A entra como Dueño de su empresa.
    const rolId = randomUUID();
    await dbComoEmpresa(A, async (tx) => {
      await tx.insert(roles).values({ id: rolId, nombre: "Dueño", empresaId: A });
      await tx.insert(membresias).values({ id: randomUUID(), usuarioId: usuarioA, empresaId: A, rolId });
    });
    bodegaA = (await crearBodega(A, usuarioA, { nombre: `Infinity F ${sufijo}`, tipo: "propia" })).id;
    const [sku] = await dbComoEmpresa(A, (tx) => tx.insert(skus).values({ empresaId: A, codigo: "REF-1", nombre: "Producto 1" }).returning({ id: skus.id }));
    await aplicarMovimientos(A, {
      claveIdempotencia: `test-fal-${sufijo}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: usuarioA },
      lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: sku.id, cantidad: 3 }],
    });
    await cambiarVisibilidadBodega(A, usuarioA, bodegaA, "publica", "Medellín");
    // Alias de Falabella en la maestra de B: «FAL-REF1» es REF-1.
    await dbComoEmpresa(B, (tx) => tx.insert(costosSku).values({ empresaId: B, skuCodigo: "REF-1", skuFalabella: "FAL-REF1", costo: "1000" }));
    const [cuenta] = await dbComoEmpresa(B, (tx) =>
      tx
        .insert(cuentasFalabella)
        .values({ empresaId: B, userId: `conv-${randomUUID()}@ejemplo.com`, apiKeyCifrada: { version: 1, iv: "x", authTag: "y", datos: "z" }, sellerId: "TIENDA_B", nickname: "Tienda B Falabella" })
        .returning({ id: cuentasFalabella.id })
    );
    cuentaB = cuenta.id;
    await solicitarConvenio(B, uno.usuarioBId, bodegaA);
    const convenioId = (await listarConvenios(B)).comoVendedora[0].id;
    await decidirConvenio(A, usuarioA, convenioId, "activo");
    await new Promise((r) => setTimeout(r, 20));
  });

  it("con stock: entra, aparta stock y guarda el OrderNumber; la importación dos veces no duplica", async () => {
    const o = await ordenDeB();
    expect(await procesarConvenioFalabella(B, [o])).toMatchObject({ creados: 1 });
    expect(await procesarConvenioFalabella(B, [o])).toMatchObject({ creados: 0 });
    expect((await despacharAutomaticoAConvenioFalabella(B, o.id)).creado).toBe(false);
    const filas = (await despachosDeB()).filter((d) => d.pedidoId === o.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ marketplace: "falabella", numeroPedido: o.numero, stockReserva: "reservado", creadoPor: null });
    expect(await stockA()).toEqual({ d: 2, r: 1 });
  });

  it("sin stock (alias de Falabella, 4 unidades): entra igual y el disponible queda en negativo", async () => {
    const o = await ordenDeB({ skus: ["FAL-REF1", "FAL-REF1", "FAL-REF1", "FAL-REF1"] });
    expect((await despacharAutomaticoAConvenioFalabella(B, o.id)).creado).toBe(true);
    const [d] = (await despachosDeB()).filter((x) => x.pedidoId === o.id);
    expect(d.stockReserva).toBe("reservado");
    expect(await stockA()).toEqual({ d: -2, r: 5 });
  });

  it("cancelada en Falabella: libera la reserva y cancela el despacho", async () => {
    const o = await ordenDeB();
    await procesarConvenioFalabella(B, [o]);
    expect(await stockA()).toEqual({ d: -3, r: 6 });
    await dbComoEmpresa(B, (tx) => tx.update(pedidosFalabella).set({ estado: "canceled" }).where(eq(pedidosFalabella.id, o.id)));
    expect(await procesarConvenioFalabella(B, [{ ...o, estado: "canceled" }])).toMatchObject({ liberados: 1 });
    expect(await procesarConvenioFalabella(B, [{ ...o, estado: "canceled" }])).toMatchObject({ liberados: 0 });
    const [d] = (await despachosDeB()).filter((x) => x.pedidoId === o.id);
    expect(d).toMatchObject({ estado: "cancelado", stockReserva: "liberado" });
    expect(await stockA()).toEqual({ d: -2, r: 5 });
  });

  // Refs #855: «No puedo despachar» + la orden se cancela después.
  it("devuelta por la dueña y luego cancelada en Falabella: se cierra y la tienda ya no puede «Volver a enviar»", async () => {
    const antes = await stockA();
    const o = await ordenDeB();
    await procesarConvenioFalabella(B, [o]);
    const [d] = (await despachosDeB()).filter((x) => x.pedidoId === o.id);
    expect(await stockA()).toEqual({ d: antes.d - 1, r: antes.r + 1 });
    await devolverDespachoConvenio(A, usuarioA, d.id, "sin_stock", null);
    expect(await stockA()).toEqual(antes);
    // Sin PromisedShippingTime: el bloque rojo de la tienda la muestra sin plazo.
    expect((await listarDevueltosComoVendedora(B)).find((x) => x.despacho.id === d.id)?.slaExpectedDate).toBeNull();
    await dbComoEmpresa(B, (tx) => tx.update(pedidosFalabella).set({ estado: "canceled" }).where(eq(pedidosFalabella.id, o.id)));
    expect(await procesarConvenioFalabella(B, [{ ...o, estado: "canceled" }])).toMatchObject({ liberados: 1 });
    const [final] = (await despachosDeB()).filter((x) => x.pedidoId === o.id);
    expect(final).toMatchObject({ estado: "cancelado", stockReserva: "liberado" });
    expect(await stockA()).toEqual(antes);
    await expect(resolverDevolucionConvenio(B, usuarioB, d.id, "reenviar")).rejects.toThrow("Ese despacho no está devuelto.");
    expect(await stockA()).toEqual(antes);
  });

  it("ya enviada (shipped) o vieja: no entra, y la vendedora ve el motivo", async () => {
    const enviada = await ordenDeB({ estado: "shipped" });
    const vieja = await ordenDeB({ fecha: new Date(Date.now() - 100 * 3600_000) });
    expect(await despacharAutomaticoAConvenioFalabella(B, enviada.id)).toMatchObject({ creado: false, motivo: "ya_despachado" });
    expect(await procesarConvenioFalabella(B, [vieja])).toMatchObject({ creados: 0 });
    const lista = await listarOrdenesFalabellaParaConvenio(B);
    expect(lista.find((x) => x.pedidoId === vieja.id)?.motivoSinDespacho).toMatch(/no es reciente/);
    expect(lista.find((x) => x.pedidoId === enviada.id)).toBeUndefined();
  });

  it("Fulfillment by Falabella (Own Warehouse) no entra ni aparta stock; la vendedora ve el motivo", async () => {
    const antes = await stockA();
    const fbf = await ordenDeB({ envio: "Own Warehouse" });
    expect(await despacharAutomaticoAConvenioFalabella(B, fbf.id)).toMatchObject({ creado: false, motivo: "full" });
    expect(await procesarConvenioFalabella(B, [fbf])).toMatchObject({ creados: 0 });
    expect((await despachosDeB()).filter((x) => x.pedidoId === fbf.id)).toHaveLength(0);
    expect(await stockA()).toEqual(antes);
    const lista = await listarOrdenesFalabellaParaConvenio(B);
    expect(lista.find((x) => x.pedidoId === fbf.id)?.motivoSinDespacho).toMatch(/Full/);
  });

  it("la dueña ve la cuenta y la orden, y marcar despachado confirma la reserva", async () => {
    const lista = await listarDespachosConvenioComoDuenaConContexto(usuarioA, A, { estado: "pendiente" });
    const deFalabella = lista.filter((x) => x.despacho.marketplace === "falabella");
    expect(deFalabella.length).toBeGreaterThanOrEqual(2);
    expect(deFalabella[0].contexto?.cuentaNickname).toBe("Tienda B Falabella");
    const id = deFalabella.find((x) => x.despacho.lineas[0].cantidad === 1)!.despacho.id;
    await marcarDespachadoConvenio(A, usuarioA, id, null);
    const [d] = await dbComoEmpresa(A, (tx) => tx.select().from(despachosConvenio).where(and(eq(despachosConvenio.id, id))));
    expect(d).toMatchObject({ estado: "despachado", stockReserva: "confirmado" });
    expect(await stockA()).toEqual({ d: -2, r: 4 });
  });

  it("aislamiento: C no ve los despachos de B ni puede disparar una orden de B", async () => {
    expect(await dbComoEmpresa(C, (tx) => tx.select().from(despachosConvenio))).toHaveLength(0);
    const o = await ordenDeB();
    expect((await despacharAutomaticoAConvenioFalabella(C, o.id)).creado).toBe(false);
    expect(await procesarConvenioFalabella(C, [o])).toMatchObject({ creados: 0 });
    expect((await despachosDeB()).filter((x) => x.pedidoId === o.id)).toHaveLength(0);
    expect(await dbComoEmpresa(C, (tx) => tx.select().from(pedidosFalabella))).toHaveLength(0);
  });
});
