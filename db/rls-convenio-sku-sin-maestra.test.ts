import { eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, despachosConvenio, pedidoItems, pedidos, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { cambiarVisibilidadBodega, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { despacharAutomaticoAConvenio } from "../lib/convenios/auto-despacho";
import { enviarPedidoAConvenio, listarDespachosConvenioComoVendedora } from "../lib/convenios/despachos";
import { alertasStockConvenioComoVendedora, skusPendientesDeMaestra, skusSinMaestraPorDespacho } from "../lib/convenios/alertas-stock";

// Refs #855 — orden 2000019998006962 de Mango, SKU FULFAR6020: la dueña
// (Infinity) tiene el SKU con stock, pero la vendedora no lo tiene en su
// maestra. Contra Postgres real: stock_convenio_para_lineas() lo encuentra en
// la dueña sin filtrar nada de otra empresa, otro convenio, otra bodega ni
// otros SKU; el despacho automático lo reserva; la vendedora sigue sin leer
// stock_bodega por SELECT directo. A = dueña, B = vendedora (sin maestra),
// D = otra dueña con convenio con B, C = empresa ajena.
describe("convenio: SKU de la dueña que no está en la maestra de la vendedora", () => {
  let A: string, B: string, C: string, D: string, usuarioA: string, usuarioB: string, usuarioD: string;
  let bodegaA: string, bodegaA2: string, bodegaD: string, convenioA: string, convenioD: string;
  const sufijo = Math.random().toString(36).slice(2, 8);

  const llamar = (empresa: string, convenio: string, codigos: string[]) =>
    dbComoEmpresa(empresa, (tx) =>
      tx.execute(
        sql`select * from stock_convenio_para_lineas(${convenio}::uuid, ARRAY[${sql.join(
          codigos.map((c) => sql`${c}`),
          sql`, `
        )}]::text[])`
      )
    ) as unknown as Promise<Record<string, unknown>[]>;

  async function skuConStock(empresa: string, usuario: string, bodega: string, codigo: string, cantidad: number) {
    const [k] = await dbComoEmpresa(empresa, (tx) => tx.insert(skus).values({ empresaId: empresa, codigo, nombre: `Producto ${codigo}` }).returning({ id: skus.id }));
    await aplicarMovimientos(empresa, {
      claveIdempotencia: `sku-sin-maestra-${sufijo}-${bodega}-${codigo}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: usuario },
      lineas: [{ tipo: "entrada", bodegaId: bodega, skuId: k.id, cantidad }],
    });
    return k.id;
  }

  async function ventaDeB(sku: string) {
    const venta = await crearVentaDePrueba(B, { lineas: 1 });
    await dbComoEmpresa(B, async (tx) => {
      await tx.update(pedidos).set({ fecha: new Date() }).where(eq(pedidos.id, venta.pedidoId));
      await tx.update(pedidoItems).set({ skuCodigo: sku, cantidad: 1 }).where(eq(pedidoItems.pedidoId, venta.pedidoId));
    });
    return venta.pedidoId;
  }

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    const dos = await crearDosEmpresas();
    A = uno.empresaAId;
    B = uno.empresaBId;
    usuarioA = uno.usuarioAId;
    usuarioB = uno.usuarioBId;
    C = dos.empresaAId;
    D = dos.empresaBId;
    usuarioD = dos.usuarioBId;
    bodegaA = (await crearBodega(A, usuarioA, { nombre: `Infinity ${sufijo}`, tipo: "propia" })).id;
    bodegaA2 = (await crearBodega(A, usuarioA, { nombre: `Infinity 2 ${sufijo}`, tipo: "propia" })).id;
    bodegaD = (await crearBodega(D, usuarioD, { nombre: `Otra ${sufijo}`, tipo: "propia" })).id;
    const idFul = await skuConStock(A, usuarioA, bodegaA, "FULFAR6020", 10);
    await skuConStock(A, usuarioA, bodegaA, "OTRO-A", 4);
    await skuConStock(D, usuarioD, bodegaD, "FULFAR6020", 7);
    // La otra bodega de A también tiene el SKU: no debe salir.
    await aplicarMovimientos(A, {
      claveIdempotencia: `sku-sin-maestra-${sufijo}-a2`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: usuarioA },
      lineas: [{ tipo: "entrada", bodegaId: bodegaA2, skuId: idFul, cantidad: 50 }],
    });
    await cambiarVisibilidadBodega(A, usuarioA, bodegaA, "publica", "Medellín");
    await cambiarVisibilidadBodega(D, usuarioD, bodegaD, "publica", "Cali");
    await solicitarConvenio(B, usuarioB, bodegaA);
    await solicitarConvenio(B, usuarioB, bodegaD);
    const lista = (await listarConvenios(B)).comoVendedora;
    convenioA = lista.find((c) => c.bodegaId === bodegaA)!.id;
    convenioD = lista.find((c) => c.bodegaId === bodegaD)!.id;
    await decidirConvenio(A, usuarioA, convenioA, "activo");
    await decidirConvenio(D, usuarioD, convenioD, "activo");
    await new Promise((r) => setTimeout(r, 20));
  });

  it("devuelve solo bodega, SKU y disponible de los SKU pedidos, de ese convenio", async () => {
    expect(await llamar(B, convenioA, [" fulfar6020 ", "NO-ESTA"])).toEqual([{ bodega_id: bodegaA, sku: "FULFAR6020", disponible: 10 }]);
    // OTRO-A no se pidió con el convenio A: no sale. El convenio con D
    // devuelve SOLO su bodega y su saldo.
    expect(await llamar(B, convenioD, ["FULFAR6020", "OTRO-A"])).toEqual([{ bodega_id: bodegaD, sku: "FULFAR6020", disponible: 7 }]);
  });

  it("otra empresa (ajena, otra dueña o la propia dueña) no lee el convenio de B", async () => {
    expect(await llamar(C, convenioA, ["FULFAR6020"])).toEqual([]);
    expect(await llamar(D, convenioA, ["FULFAR6020"])).toEqual([]);
    expect(await llamar(A, convenioA, ["FULFAR6020"])).toEqual([]);
  });

  it("la vendedora sigue sin leer stock_bodega de la dueña por SELECT directo", async () => {
    const filas = await dbComoEmpresa(B, (tx) => tx.select().from(stockBodega));
    expect(filas.filter((f) => f.empresaId === A || f.empresaId === D)).toHaveLength(0);
  });

  it("despacho automático: SKU fuera de la maestra → despacha CON reserva y pide agregarlo a la maestra", async () => {
    const pedidoId = await ventaDeB("FULFAR6020");
    expect(await despacharAutomaticoAConvenio(B, pedidoId)).toMatchObject({ creado: true });
    const [d] = await dbComoEmpresa(B, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.pedidoId, pedidoId)));
    expect(d.stockReserva).toBe("reservado");
    const despachos = await listarDespachosConvenioComoVendedora(B);
    // Sin «SKU no existe en la bodega»: la dueña sí lo tiene (10 - 1 = 9).
    expect((await alertasStockConvenioComoVendedora(B, despachos)).get(d.id)).toBeUndefined();
    expect((await skusSinMaestraPorDespacho(B, despachos)).get(d.id)).toEqual(["FULFAR6020"]);
    expect(await skusPendientesDeMaestra(B, despachos)).toEqual([expect.objectContaining({ sku: "FULFAR6020" })]);
    // Al agregarlo a la maestra deja de estar pendiente.
    await dbComoEmpresa(B, (tx) => tx.insert(costosSku).values({ empresaId: B, skuCodigo: "FULFAR6020", costo: "1000" }));
    expect(await skusPendientesDeMaestra(B, despachos)).toEqual([]);
  });

  // Desde el 5-dic (Refs #855) solo el envío MANUAL lleva a la dueña un SKU que no tiene.
  it("«SKU no existe en la bodega» solo si la dueña no tiene el código (envío manual)", async () => {
    const pedidoId = await ventaDeB("NO-ESTA");
    expect(await despacharAutomaticoAConvenio(B, pedidoId)).toMatchObject({ creado: false, motivo: "sku_otro_proveedor" });
    const [{ numero }] = await dbComoEmpresa(B, (tx) => tx.select({ numero: pedidos.pedidoIdExterno }).from(pedidos).where(eq(pedidos.id, pedidoId)));
    expect((await enviarPedidoAConvenio(B, usuarioB, numero, convenioA)).despachoId).toBeTruthy();
    const despachos = await listarDespachosConvenioComoVendedora(B);
    const d = despachos.find((x) => x.pedidoId === pedidoId)!;
    expect((await alertasStockConvenioComoVendedora(B, despachos)).get(d.id)).toBe("sku_no_existe");
    expect((await skusSinMaestraPorDespacho(B, despachos)).has(d.id)).toBe(false);
  });

  it("convenio pausado → la función no devuelve nada", async () => {
    await decidirConvenio(A, usuarioA, convenioA, "pausado");
    expect(await llamar(B, convenioA, ["FULFAR6020"])).toEqual([]);
  });
});
