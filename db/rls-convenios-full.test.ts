import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, despachosConvenio, despachosMl, pedidoItems, pedidos, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba, lineaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { cambiarVisibilidadBodega, ConvenioError, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { enviarPedidoAConvenio, listarDespachosConvenioComoDuena } from "../lib/convenios/despachos";

// Refs #915 — las ventas Full nunca van a la bodega de convenio. Datos inventados.
describe("convenios: exclusión de ventas Full", () => {
  let A: string;
  let B: string;
  let bodegaA: string;
  let convenioId: string;

  const disponible = async () =>
    (await dbComoEmpresa(A, (tx) => tx.select({ d: stockBodega.disponible }).from(stockBodega).where(eq(stockBodega.bodegaId, bodegaA))))[0].d;
  const nuevaVenta = async (forma: "full_ml" | "flex" | "desconocida") => {
    const v = await crearVentaDePrueba(B, { cabecera: { formaEntrega: forma } });
    await dbComoEmpresa(B, async (tx) => {
      await tx.insert(pedidoItems).values(lineaDePrueba(B, v.pedidoId, 1));
      await tx.update(pedidos).set({ fecha: new Date() }).where(eq(pedidos.id, v.pedidoId));
    });
    const [p] = await dbComoEmpresa(B, (tx) => tx.select({ n: pedidos.pedidoIdExterno }).from(pedidos).where(eq(pedidos.id, v.pedidoId)));
    return { ...v, numero: p.n };
  };
  const conEnvio = (v: { pedidoId: string; cuentaMlId: string }, tipo: NonNullable<typeof despachosMl.$inferInsert["logisticType"]>) =>
    dbComoEmpresa(B, (tx) =>
      tx.insert(despachosMl).values({ empresaId: B, pedidoId: v.pedidoId, cuentaMlId: v.cuentaMlId, shipmentIdExterno: `s-${v.pedidoId}`, logisticType: tipo, status: "ready_to_ship" })
    );

  beforeAll(async () => {
    const e = await crearDosEmpresas();
    A = e.empresaAId;
    B = e.empresaBId;
    bodegaA = (await crearBodega(A, e.usuarioAId, { nombre: `Full ${Math.random().toString(36).slice(2, 8)}`, tipo: "propia" })).id;
    const [sku] = await dbComoEmpresa(A, (tx) => tx.insert(skus).values({ empresaId: A, codigo: "REF-1", nombre: "Producto 1" }).returning({ id: skus.id }));
    await aplicarMovimientos(A, {
      claveIdempotencia: `test-full-${bodegaA}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: e.usuarioAId },
      lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: sku.id, cantidad: 10 }],
    });
    await cambiarVisibilidadBodega(A, e.usuarioAId, bodegaA, "publica", "Medellín");
    // La vendedora solo ve los SKU que tiene en su maestra (costos_sku).
    await dbComoEmpresa(B, (tx) => tx.insert(costosSku).values({ empresaId: B, skuCodigo: "REF-1", costo: "1234" }));
    await solicitarConvenio(B, e.usuarioBId, bodegaA);
    convenioId = (await listarConvenios(B)).comoVendedora[0].id;
    await decidirConvenio(A, e.usuarioAId, convenioId, "activo");
  });

  it("manual con forma_entrega Full → ConvenioError; automático → sinStock full; sin despacho ni stock tocado", async () => {
    const v = await nuevaVenta("full_ml");
    await expect(enviarPedidoAConvenio(B, null, v.numero, convenioId)).rejects.toBeInstanceOf(ConvenioError);
    expect(await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true })).toEqual({ despachoId: null, yaExistia: false, sinStock: "full" });
    expect(await dbComoEmpresa(B, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.pedidoId, v.pedidoId)))).toHaveLength(0);
    expect(await disponible()).toBe(10);
  });

  it("Flex (self_service) sigue entrando y reservando", async () => {
    const v = await nuevaVenta("flex");
    await conEnvio(v, "self_service");
    const antes = await disponible();
    const r = await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true });
    expect(r.despachoId).not.toBeNull();
    expect(await disponible()).toBe(antes - 1);
  });

  // Nota: `drop_off` no existe en logisticTypeEnum, por eso no se prueba aquí.
  it("transportadora (cross_docking, xd_drop_off) sigue entrando y reservando", async () => {
    for (const tipo of ["cross_docking", "xd_drop_off"] as const) {
      const v = await nuevaVenta("desconocida");
      await conEnvio(v, tipo);
      const antes = await disponible();
      const r = await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true });
      expect(r.despachoId).not.toBeNull();
      expect(await disponible()).toBe(antes - 1);
    }
  });

  it("Full conocido por despachos_ml (fulfillment) se rechaza aunque forma_entrega no diga full_ml", async () => {
    const v = await nuevaVenta("desconocida");
    await conEnvio(v, "fulfillment");
    const antes = await disponible();
    expect(await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true })).toEqual({ despachoId: null, yaExistia: false, sinStock: "full" });
    expect(await disponible()).toBe(antes);
  });

  it("el listado de la dueña oculta un despacho fulfillment; sigue pendiente y el stock no cambia", async () => {
    const v = await nuevaVenta("flex");
    await conEnvio(v, "self_service");
    const id = (await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true })).despachoId!;
    expect((await listarDespachosConvenioComoDuena(A)).map((d) => d.id)).toContain(id);
    // Simula un despacho Full viejo (escritura solo en datos de prueba).
    await dbComoEmpresa(B, (tx) => tx.update(despachosConvenio).set({ tipoEnvio: "fulfillment" }).where(eq(despachosConvenio.id, id)));
    const antes = await disponible();
    expect((await listarDespachosConvenioComoDuena(A)).map((d) => d.id)).not.toContain(id);
    const [fila] = await dbComoEmpresa(B, (tx) => tx.select({ estado: despachosConvenio.estado }).from(despachosConvenio).where(eq(despachosConvenio.id, id)));
    expect(fila.estado).toBe("pendiente");
    expect(await disponible()).toBe(antes);
  });
});
