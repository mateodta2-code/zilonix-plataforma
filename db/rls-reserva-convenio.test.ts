import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, despachosConvenio, pedidosFinanzas, pedidoItems, pedidos, skus, stockBodega, syncStockMl } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { cambiarVisibilidadBodega, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { despacharAutomaticoAConvenio, liberarConvenioDePedidoCancelado } from "../lib/convenios/auto-despacho";
import { marcarDespachadoConvenio } from "../lib/convenios/despachos";

// Reserva de stock del convenio (Refs #855) contra Postgres real. A = dueña,
// B = vendedora con convenio. Nada toca Mercado Libre.
describe("reserva de stock del convenio", () => {
  let A: string, B: string, usuarioA: string, usuarioB: string, bodegaA: string, skuA: string, skuB: string;
  const sufijo = Math.random().toString(36).slice(2, 8);
  const codigo = `RES-${sufijo}`.toUpperCase();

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
    skuB = (await dbComoEmpresa(B, (tx) => tx.insert(skus).values({ empresaId: B, codigo, nombre: "Producto B" }).returning({ id: skus.id })))[0].id;
    await aplicarMovimientos(A, { claveIdempotencia: `res-${sufijo}`, origen: "manual", actor: { tipo: "persona", usuarioId: usuarioA }, lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: skuA, cantidad: 5 }] });
    await cambiarVisibilidadBodega(A, usuarioA, bodegaA, "publica", "Medellín");
    // stock_bodega_convenio() solo expone los SKU que la vendedora tiene en su
    // maestra (costos_sku): sin esta fila B no ve el SKU y el despacho
    // automático sale con «sku_no_coincide» (misma siembra que rls-auto-despacho).
    await dbComoEmpresa(B, (tx) => tx.insert(costosSku).values({ empresaId: B, skuCodigo: codigo, costo: "1234" }));
    await solicitarConvenio(B, usuarioB, bodegaA);
    await decidirConvenio(A, usuarioA, (await listarConvenios(B)).comoVendedora[0].id, "activo");
    await new Promise((r) => setTimeout(r, 20));
  });

  it("al entrar la orden aparta el stock y marca pendiente el SKU de la dueña y el de la vendedora", async () => {
    const pedidoId = await ventaDeB(2);
    expect((await despacharAutomaticoAConvenio(B, pedidoId)).creado).toBe(true);
    expect(await saldo()).toEqual({ d: 3, r: 2 });
    expect((await despachoDe(pedidoId)).stockReserva).toBe("reservado");
    for (const [empresa, sku] of [[A, skuA], [B, skuB]] as const) {
      const [m] = await dbComoEmpresa(empresa, (tx) => tx.select().from(syncStockMl).where(eq(syncStockMl.skuId, sku)));
      expect(m.pendienteDesdeTs).not.toBeNull();
    }
    // Un aviso repetido no aparta dos veces.
    await despacharAutomaticoAConvenio(B, pedidoId);
    expect(await saldo()).toEqual({ d: 3, r: 2 });
  });

  it("marcar despachado convierte la reserva en salida y no descuenta dos veces", async () => {
    const [d] = await dbComoEmpresa(A, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.estado, "pendiente")));
    await marcarDespachadoConvenio(A, usuarioA, d.id, "GUIA1");
    expect(await saldo()).toEqual({ d: 3, r: 0 });
    const [final] = await dbComoEmpresa(A, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.id, d.id)));
    expect(final.stockReserva).toBe("confirmado");
    await expect(marcarDespachadoConvenio(A, usuarioA, d.id, "GUIA1")).rejects.toThrow();
    expect(await saldo()).toEqual({ d: 3, r: 0 });
  });

  it("cancelar la venta libera el stock una sola vez y repone las publicaciones", async () => {
    const pedidoId = await ventaDeB(2);
    await despacharAutomaticoAConvenio(B, pedidoId);
    expect(await saldo()).toEqual({ d: 1, r: 2 });
    await dbComoEmpresa(B, (tx) => tx.update(pedidosFinanzas).set({ cancelada: true }).where(eq(pedidosFinanzas.pedidoId, pedidoId)));
    expect((await liberarConvenioDePedidoCancelado(B, pedidoId)).liberado).toBe(true);
    expect((await liberarConvenioDePedidoCancelado(B, pedidoId)).liberado).toBe(false);
    expect(await saldo()).toEqual({ d: 3, r: 0 });
    expect((await despachoDe(pedidoId)).estado).toBe("cancelado");
  });

  it("dos órdenes simultáneas se serializan y las dos entran (el saldo queda en negativo, regla 4-dic)", async () => {
    const p1 = await ventaDeB(2);
    const p2 = await ventaDeB(2);
    const r = await Promise.allSettled([despacharAutomaticoAConvenio(B, p1), despacharAutomaticoAConvenio(B, p2)]);
    const creados = r.filter((x) => x.status === "fulfilled" && x.value.creado).length;
    // Quedaban 3: las dos de 2 unidades entran y se apartan; el disponible queda en −1.
    expect(creados).toBe(2);
    expect(await saldo()).toEqual({ d: -1, r: 4 });
    expect((await despachoDe(p1)).stockReserva).toBe("reservado");
    expect((await despachoDe(p2)).stockReserva).toBe("reservado");
  });

  it("una reposición marca pendiente el SKU de la vendedora", async () => {
    await dbComoEmpresa(B, (tx) => tx.update(syncStockMl).set({ pendienteDesdeTs: null }).where(eq(syncStockMl.skuId, skuB)));
    await aplicarMovimientos(A, { claveIdempotencia: `rep-${sufijo}`, origen: "manual", actor: { tipo: "persona", usuarioId: usuarioA }, lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: skuA, cantidad: 4 }] });
    const [m] = await dbComoEmpresa(B, (tx) => tx.select().from(syncStockMl).where(eq(syncStockMl.skuId, skuB)));
    expect(m.pendienteDesdeTs).not.toBeNull();
  });

  it("una marca nueva tras un backoff viejo queda lista de inmediato (sin esperar hasta 6 h)", async () => {
    await dbComoEmpresa(B, (tx) =>
      tx.update(syncStockMl).set({ pendienteDesdeTs: null, intentos: 9, proximoIntentoTs: new Date(Date.now() + 6 * 3_600_000) }).where(eq(syncStockMl.skuId, skuB))
    );
    await aplicarMovimientos(A, { claveIdempotencia: `rep2-${sufijo}`, origen: "manual", actor: { tipo: "persona", usuarioId: usuarioA }, lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: skuA, cantidad: 1 }] });
    const [m] = await dbComoEmpresa(B, (tx) => tx.select().from(syncStockMl).where(eq(syncStockMl.skuId, skuB)));
    expect(m.pendienteDesdeTs).not.toBeNull();
    expect(m.proximoIntentoTs).toBeNull();
    expect(m.intentos).toBe(0);
  });
});
