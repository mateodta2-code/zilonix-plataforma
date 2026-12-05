import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, despachosConvenio, pedidos, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { cambiarVisibilidadBodega, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { despacharAutomaticoAConvenio, motivosSinDespachoAutomatico } from "../lib/convenios/auto-despacho";

// Despacho automático (Refs #849) contra Postgres real. A = dueña de la bodega,
// B = vendedora con convenio, C = otra vendedora sin convenio. Nada toca ML.
describe("despacho automático al convenio", () => {
  let A: string, B: string, C: string, usuarioA: string, usuarioB: string, bodegaA: string, convenioId: string, skuId: string;
  const sufijo = Math.random().toString(36).slice(2, 8);

  async function ventaDeB(opciones: { fecha?: Date; sku?: string; cantidad?: number } = {}) {
    const venta = await crearVentaDePrueba(B, { lineas: 1 });
    await dbComoEmpresa(B, async (tx) => {
      await tx.update(pedidos).set({ fecha: opciones.fecha ?? new Date() }).where(eq(pedidos.id, venta.pedidoId));
    });
    if (opciones.sku || opciones.cantidad) {
      const { pedidoItems } = await import("./schema");
      await dbComoEmpresa(B, (tx) =>
        tx.update(pedidoItems).set({ ...(opciones.sku ? { skuCodigo: opciones.sku } : {}), ...(opciones.cantidad ? { cantidad: opciones.cantidad } : {}) }).where(eq(pedidoItems.pedidoId, venta.pedidoId))
      );
    }
    return venta.pedidoId;
  }
  const despachosDeB = () => dbComoEmpresa(B, (tx) => tx.select().from(despachosConvenio));

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    const dos = await crearDosEmpresas();
    A = uno.empresaAId;
    B = uno.empresaBId;
    C = dos.empresaAId;
    usuarioA = uno.usuarioAId;
    usuarioB = uno.usuarioBId;
    bodegaA = (await crearBodega(A, usuarioA, { nombre: `Infinity ${sufijo}`, tipo: "propia" })).id;
    const [sku] = await dbComoEmpresa(A, (tx) => tx.insert(skus).values({ empresaId: A, codigo: "REF-1", nombre: "Producto 1" }).returning({ id: skus.id }));
    skuId = sku.id;
    await aplicarMovimientos(A, {
      claveIdempotencia: `test-auto-${sufijo}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: usuarioA },
      lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId, cantidad: 3 }],
    });
    await cambiarVisibilidadBodega(A, usuarioA, bodegaA, "publica", "Medellín");
    // stock_bodega_convenio() solo expone los SKU que la vendedora tiene en su
    // maestra (costos_sku) o ya despachó: sin esta fila B no vería REF-1.
    await dbComoEmpresa(B, (tx) => tx.insert(costosSku).values({ empresaId: B, skuCodigo: "REF-1", costo: "1234" }));
    await solicitarConvenio(B, usuarioB, bodegaA);
    convenioId = (await listarConvenios(B)).comoVendedora[0].id;
  });

  it("convenio no activo → no despacha y explica", async () => {
    const pedidoId = await ventaDeB();
    expect(await despacharAutomaticoAConvenio(B, pedidoId)).toMatchObject({ creado: false });
    expect(await despachosDeB()).toHaveLength(0);
    await decidirConvenio(A, usuarioA, convenioId, "activo");
    await new Promise((r) => setTimeout(r, 20));
  });

  it("coincide + stock → un despacho automático; el aviso duplicado no crea otro; el stock no se toca", async () => {
    const pedidoId = await ventaDeB();
    const primero = await despacharAutomaticoAConvenio(B, pedidoId);
    expect(primero, JSON.stringify(primero)).toMatchObject({ creado: true });
    expect((await despacharAutomaticoAConvenio(B, pedidoId)).creado).toBe(false);
    const filas = await despachosDeB();
    expect(filas).toHaveLength(1);
    expect(filas[0].creadoPor).toBeNull();
    // La dueña lo ve pendiente, con el nombre de la tienda de origen.
    const deA = await dbComoEmpresa(A, (tx) => tx.select().from(despachosConvenio));
    expect(deA).toHaveLength(1);
    expect(deA[0].vendedoraNombre).toBeTruthy();
    // Refs #855: el stock se aparta al entrar la orden (disponible baja, reservado sube).
    const [stock] = await dbComoEmpresa(A, (tx) => tx.select({ d: stockBodega.disponible, r: stockBodega.reservado }).from(stockBodega).where(eq(stockBodega.bodegaId, bodegaA)));
    expect(stock.d + stock.r).toBe(3);
    expect(stock.r).toBeGreaterThan(0);
  });

  // Regla de Sharel (5-dic, Refs #855): sin stock entra igual; un SKU que no
  // existe en la dueña (otro proveedor) ya no entra solo y queda explicado.
  it("sin stock suficiente → se despacha igual; SKU que no existe en la dueña → no", async () => {
    const sinStock = await ventaDeB({ cantidad: 99 });
    const otroSku = await ventaDeB({ sku: "NO-ESTA" });
    expect((await despacharAutomaticoAConvenio(B, sinStock)).creado).toBe(true);
    expect(await despacharAutomaticoAConvenio(B, otroSku)).toEqual({ creado: false, motivo: "sku_otro_proveedor" });
    expect(await despachosDeB()).toHaveLength(2);
    const nums = await dbComoEmpresa(B, (tx) => tx.select({ n: pedidos.pedidoIdExterno, id: pedidos.id }).from(pedidos));
    const motivos = await motivosSinDespachoAutomatico(B, nums.map((n) => n.n));
    expect(motivos.get(nums.find((n) => n.id === sinStock)!.n)).toBeUndefined();
    expect(motivos.get(nums.find((n) => n.id === otroSku)!.n)).toMatch(/producto de otro proveedor/);
  });

  it("venta vieja → ninguno", async () => {
    const vieja = await ventaDeB({ fecha: new Date(Date.now() - 100 * 3600_000) });
    expect((await despacharAutomaticoAConvenio(B, vieja)).creado).toBe(false);
    expect(await despachosDeB()).toHaveLength(2);
  });

  it("la vendedora C no ve ni dispara despachos de B", async () => {
    expect(await dbComoEmpresa(C, (tx) => tx.select().from(despachosConvenio))).toHaveLength(0);
    const venta = await crearVentaDePrueba(C, { lineas: 1 });
    expect((await despacharAutomaticoAConvenio(C, venta.pedidoId)).creado).toBe(false);
    // Un pedido de B pasado como empresa C no se encuentra (RLS).
    const deB = await ventaDeB();
    expect((await despacharAutomaticoAConvenio(C, deB)).creado).toBe(false);
  });
});
