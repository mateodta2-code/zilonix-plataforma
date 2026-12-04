import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { despachosConvenio, despachosMl, pedidoItems, pedidos, pedidosFinanzas, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba, lineaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { cambiarVisibilidadBodega, ConvenioError, decidirConvenio, solicitarConvenio } from "../lib/convenios/bodegas";
import { enviarPedidoAConvenio, listarDespachosConvenioComoDuena } from "../lib/convenios/despachos";
import { liberarConvenioDePedidoFull } from "../lib/convenios/auto-despacho";

// Refs #915 — las ventas Full nunca van a la bodega de convenio. Datos inventados.
describe("convenios: exclusión de ventas Full", () => {
  let A: string;
  let B: string;
  let bodegaA: string;
  let convenioId: string;
  let skuId: string;

  const disponible = async () => (await dbComoEmpresa(A, (tx) => tx.select({ d: stockBodega.disponible }).from(stockBodega).where(eq(stockBodega.bodegaId, bodegaA))))[0].d;
  const nuevaVenta = async (forma: "full_ml" | "flex" | "desconocida") => {
    const v = await crearVentaDePrueba(B, { cabecera: { formaEntrega: forma } });
    await dbComoEmpresa(B, (tx) => tx.insert(pedidoItems).values(lineaDePrueba(B, v.pedidoId, 1)));
    const [p] = await dbComoEmpresa(B, (tx) => tx.select({ n: pedidos.pedidoIdExterno }).from(pedidos).where(eq(pedidos.id, v.pedidoId)));
    return { ...v, numero: p.n };
  };

  beforeAll(async () => {
    const e = await crearDosEmpresas();
    A = e.empresaAId;
    B = e.empresaBId;
    bodegaA = (await crearBodega(A, e.usuarioAId, { nombre: `Full ${Math.random().toString(36).slice(2, 8)}`, tipo: "propia" })).id;
    const [sku] = await dbComoEmpresa(A, (tx) => tx.insert(skus).values({ empresaId: A, codigo: "REF-1", nombre: "Producto 1" }).returning({ id: skus.id }));
    skuId = sku.id;
    await aplicarMovimientos(A, {
      claveIdempotencia: `test-full-${bodegaA}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: e.usuarioAId },
      lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId, cantidad: 10 }],
    });
    await cambiarVisibilidadBodega(A, e.usuarioAId, bodegaA, "publica", "Medellín");
    await solicitarConvenio(B, e.usuarioBId, bodegaA);
    const { listarConvenios } = await import("../lib/convenios/bodegas");
    convenioId = (await listarConvenios(B)).comoVendedora[0].id;
    await decidirConvenio(A, e.usuarioAId, convenioId, "activo");
  });

  it("manual con forma_entrega Full → ConvenioError, sin despacho ni stock tocado; automático → sinStock full", async () => {
    const v = await nuevaVenta("full_ml");
    await expect(enviarPedidoAConvenio(B, null, v.numero, convenioId)).rejects.toBeInstanceOf(ConvenioError);
    expect(await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true })).toEqual({ despachoId: null, yaExistia: false, sinStock: "full" });
    expect(await dbComoEmpresa(B, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.pedidoId, v.pedidoId)))).toHaveLength(0);
    expect(await disponible()).toBe(10);
  });

  it("Flex (self_service) sigue entrando y reservando", async () => {
    const v = await nuevaVenta("flex");
    await dbComoEmpresa(B, (tx) => tx.insert(despachosMl).values({ empresaId: B, pedidoId: v.pedidoId, cuentaMlId: v.cuentaMlId, shipmentIdExterno: `s-${v.pedidoId}`, logisticType: "self_service", status: "ready_to_ship" }));
    const r = await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true });
    expect(r.despachoId).not.toBeNull();
    expect(await disponible()).toBe(9);
  });

  it("pendiente que luego resulta Full se libera, es idempotente y un despachado no se toca", async () => {
    const v = await nuevaVenta("desconocida");
    const r = await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true });
    expect(r.despachoId).not.toBeNull();
    const antes = await disponible();
    expect((await liberarConvenioDePedidoFull(B, v.pedidoId)).liberado).toBe(true);
    expect(await disponible()).toBe(antes + 1);
    expect((await liberarConvenioDePedidoFull(B, v.pedidoId)).liberado).toBe(false);
    expect(await disponible()).toBe(antes + 1);
  });

  it("el listado de la dueña oculta los despachos con tipo_envio fulfillment y deja los demás", async () => {
    const v = await nuevaVenta("flex");
    const r = await enviarPedidoAConvenio(B, null, v.numero, convenioId, { automatico: true });
    const id = r.despachoId!;
    expect((await listarDespachosConvenioComoDuena(A)).map((d) => d.id)).toContain(id);
    // Simula un despacho Full viejo (escritura solo en datos de prueba).
    await dbComoEmpresa(B, (tx) => tx.update(despachosConvenio).set({ tipoEnvio: "fulfillment" }).where(eq(despachosConvenio.id, id)));
    expect((await listarDespachosConvenioComoDuena(A)).map((d) => d.id)).not.toContain(id);
  });
});
