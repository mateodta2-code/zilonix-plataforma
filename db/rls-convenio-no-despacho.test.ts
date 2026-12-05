import { and, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, despachosConvenio, pedidoItems, pedidos, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { cambiarVisibilidadBodega, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { despacharAutomaticoAConvenio } from "../lib/convenios/auto-despacho";
import {
  devolverDespachoConvenio,
  listarDespachosConvenioComoDuena,
  listarDevueltosComoVendedora,
  marcarDespachadoConvenio,
  resolverDevolucionConvenio,
} from "../lib/convenios/despachos";

// «No puedo despachar» (Refs #855) contra Postgres real. A = dueña (infinity),
// B = vendedora con convenio de bodega. Nada toca Mercado Libre.
describe("convenio: la dueña devuelve un pedido que no puede despachar", () => {
  let A: string, B: string, usuarioA: string, usuarioB: string, bodegaA: string, skuA: string;
  const sufijo = Math.random().toString(36).slice(2, 8);
  const codigo = `DEV-${sufijo}`.toUpperCase();

  async function ventaDeB(cantidad: number) {
    const venta = await crearVentaDePrueba(B, { lineas: 1 });
    await dbComoEmpresa(B, async (tx) => {
      await tx.update(pedidos).set({ fecha: new Date() }).where(eq(pedidos.id, venta.pedidoId));
      await tx.update(pedidoItems).set({ skuCodigo: codigo, cantidad }).where(eq(pedidoItems.pedidoId, venta.pedidoId));
    });
    return venta.pedidoId;
  }
  const saldo = async () => {
    const [f] = await dbComoEmpresa(A, (tx) => tx.select({ d: stockBodega.disponible, r: stockBodega.reservado }).from(stockBodega).where(and(eq(stockBodega.bodegaId, bodegaA), eq(stockBodega.skuId, skuA))));
    return f;
  };
  const despachoDe = async (pedidoId: string) => (await dbComoEmpresa(B, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.pedidoId, pedidoId))))[0];

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    A = uno.empresaAId;
    B = uno.empresaBId;
    usuarioA = uno.usuarioAId;
    usuarioB = uno.usuarioBId;
    bodegaA = (await crearBodega(A, usuarioA, { nombre: `Infinity ${sufijo}`, tipo: "propia" })).id;
    skuA = (await dbComoEmpresa(A, (tx) => tx.insert(skus).values({ empresaId: A, codigo, nombre: "Producto" }).returning({ id: skus.id })))[0].id;
    await aplicarMovimientos(A, { claveIdempotencia: `dev-${sufijo}`, origen: "manual", actor: { tipo: "persona", usuarioId: usuarioA }, lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: skuA, cantidad: 1 }] });
    await cambiarVisibilidadBodega(A, usuarioA, bodegaA, "publica", "Medellín");
    await dbComoEmpresa(B, (tx) => tx.insert(costosSku).values({ empresaId: B, skuCodigo: codigo, costo: "1234" }));
    await solicitarConvenio(B, usuarioB, bodegaA);
    await decidirConvenio(A, usuarioA, (await listarConvenios(B)).comoVendedora[0].id, "activo");
    await new Promise((r) => setTimeout(r, 20));
  });

  it("la devolución libera la reserva (el negativo desaparece) y es idempotente", async () => {
    const pedidoId = await ventaDeB(3);
    expect((await despacharAutomaticoAConvenio(B, pedidoId)).creado).toBe(true);
    // Había 1: la orden de 3 deja el disponible en −2 («Sin stock, escalar a la tienda»).
    expect(await saldo()).toEqual({ d: -2, r: 3 });
    const d = await despachoDe(pedidoId);

    expect((await devolverDespachoConvenio(A, usuarioA, d.id, "sin_stock", null)).devuelto).toBe(true);
    expect(await saldo()).toEqual({ d: 1, r: 0 });
    const devuelto = await despachoDe(pedidoId);
    expect(devuelto).toMatchObject({ estado: "devuelto", stockReserva: "liberado", motivoDevolucion: "sin_stock", notaDevolucion: null, devueltoPor: usuarioA });
    expect(devuelto.devueltoTs).not.toBeNull();

    // Una segunda vez no hace nada ni libera dos veces.
    expect((await devolverDespachoConvenio(A, usuarioA, d.id, "sin_stock", null)).devuelto).toBe(false);
    expect(await saldo()).toEqual({ d: 1, r: 0 });
    // Ya devuelto, no se puede marcar despachado.
    await expect(marcarDespachadoConvenio(A, usuarioA, d.id, null)).rejects.toThrow(/devolvió/);
  });

  it("solo la dueña puede devolver: la vendedora no, ni por la app ni llamando la función de base", async () => {
    const pedidoId = await ventaDeB(1);
    await despacharAutomaticoAConvenio(B, pedidoId);
    const d = await despachoDe(pedidoId);
    await expect(devolverDespachoConvenio(B, usuarioB, d.id, "sin_stock", null)).rejects.toThrow("Ese despacho no existe.");
    await expect(dbComoEmpresa(B, (tx) => tx.execute(sql`select devolver_despacho_convenio(${d.id}::uuid, 'sin_stock', null, ${usuarioB}::uuid)`))).rejects.toThrow();
    expect((await despachoDe(pedidoId)).estado).toBe("pendiente");
    // «Otro» sin nota se rechaza.
    await expect(devolverDespachoConvenio(A, usuarioA, d.id, "otro", "  ")).rejects.toThrow(/nota/);
    // Y la dueña no puede resolver por la tienda.
    await devolverDespachoConvenio(A, usuarioA, d.id, "producto_danado", "Caja rota");
    await expect(resolverDevolucionConvenio(A, usuarioA, d.id, "reenviar")).rejects.toThrow("Ese despacho no existe.");
    await expect(resolverDevolucionConvenio(A, usuarioA, d.id, "despachar_yo")).rejects.toThrow("Ese despacho no existe.");
    // Limpieza: la tienda se lo queda para no afectar el saldo de las demás pruebas.
    await resolverDevolucionConvenio(B, usuarioB, d.id, "despachar_yo");
  });

  it("«Volver a enviar» reserva de nuevo el MISMO registro; una 2.ª devolución vuelve a liberar", async () => {
    const antes = await saldo();
    const pedidoId = await ventaDeB(2);
    await despacharAutomaticoAConvenio(B, pedidoId);
    const d = await despachoDe(pedidoId);
    await devolverDespachoConvenio(A, usuarioA, d.id, "otro", "Se fue la luz");
    expect(await saldo()).toEqual(antes);
    expect((await listarDevueltosComoVendedora(B)).map((x) => x.despacho.id)).toContain(d.id);

    expect((await resolverDevolucionConvenio(B, usuarioB, d.id, "reenviar")).cambiado).toBe(true);
    const reenviado = await despachoDe(pedidoId);
    expect(reenviado).toMatchObject({ id: d.id, estado: "pendiente", stockReserva: "reservado", motivoDevolucion: null });
    expect(await saldo()).toEqual({ d: antes.d - 2, r: antes.r + 2 });
    // Idempotente: ya pendiente no reserva dos veces.
    expect((await resolverDevolucionConvenio(B, usuarioB, d.id, "reenviar")).cambiado).toBe(false);
    expect(await saldo()).toEqual({ d: antes.d - 2, r: antes.r + 2 });
    expect((await listarDevueltosComoVendedora(B)).map((x) => x.despacho.id)).not.toContain(d.id);

    // Segunda ronda: la clave del kardex no choca.
    expect((await devolverDespachoConvenio(A, usuarioA, d.id, "sin_stock", null)).devuelto).toBe(true);
    expect(await saldo()).toEqual(antes);
  });

  it("«Lo despacho yo» lo cancela sin tocar stock y el automático no lo reenvía", async () => {
    const antes = await saldo();
    const pedidoId = await ventaDeB(1);
    await despacharAutomaticoAConvenio(B, pedidoId);
    const d = await despachoDe(pedidoId);
    await devolverDespachoConvenio(A, usuarioA, d.id, "sin_stock", null);
    expect((await resolverDevolucionConvenio(B, usuarioB, d.id, "despachar_yo")).cambiado).toBe(true);
    expect(await despachoDe(pedidoId)).toMatchObject({ estado: "cancelado", stockReserva: "liberado", motivoDevolucion: "sin_stock" });
    expect(await saldo()).toEqual(antes);
    expect(await despacharAutomaticoAConvenio(B, pedidoId)).toEqual({ creado: false, motivo: "ya_existia" });
    expect(await saldo()).toEqual(antes);
    // Cancelado no se puede reenviar.
    await expect(resolverDevolucionConvenio(B, usuarioB, d.id, "reenviar")).rejects.toThrow("Ese despacho no está devuelto.");
  });

  it("la dueña: las devueltas no salen en pendientes y sí en su filtro", async () => {
    const pendientes = await listarDespachosConvenioComoDuena(A, { estado: "pendiente" });
    const devueltas = await listarDespachosConvenioComoDuena(A, { estado: "devuelto" });
    expect(pendientes.every((d) => d.estado === "pendiente")).toBe(true);
    expect(devueltas.length).toBeGreaterThan(0);
    expect(devueltas.every((d) => d.estado === "devuelto" && d.motivoDevolucion !== null)).toBe(true);
    const idsPendientes = new Set(pendientes.map((d) => d.id));
    expect(devueltas.some((d) => idsPendientes.has(d.id))).toBe(false);
  });
});
