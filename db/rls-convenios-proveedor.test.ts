import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { conveniosBodega, despachoConvenioItems, despachosConvenio, membresias, pedidos, roles, stockBodega, terceros } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { SinPermisoError } from "../lib/permisos";
import { cambiarVisibilidadBodega, ConvenioError, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { enviarPedidoAConvenio, listarDespachosConvenioComoDuena, listarDespachosConvenioComoDuenaConContexto, marcarDespachadoConvenio } from "../lib/convenios/despachos";

// Convenio de PROVEEDOR (Refs #830) — contra Postgres real. A es el
// proveedor (dueña de la bodega, p. ej. Infinity), B el comercio (vendedora,
// p. ej. JCR, con «Infinity» como tercero en su maestra) y C una tercera
// empresa que nunca debe ver nada. A no tiene ningún SKU en su inventario.
describe("convenio de proveedor (RLS + lib)", () => {
  let empresaA: string;
  let empresaB: string;
  let empresaC: string;
  let usuarioA: string;
  let usuarioB: string;
  let usuarioC: string;
  let bodegaA: string;
  let bodegaA2: string;
  let terceroB: string;
  let terceroInactivoB: string;
  let terceroEmpaqueB: string;
  let terceroC: string;
  let convenioId: string;
  let despachoId: string;
  let numeroPedido: string;
  const sufijo = Math.random().toString(36).slice(2, 8);

  async function nuevoTercero(empresaId: string, nombre: string, tipo: "proveedor_producto" | "empaque", activo = true): Promise<string> {
    const [t] = await dbComoEmpresa(empresaId, (tx) =>
      tx.insert(terceros).values({ empresaId, nombre, tipo, activo, condicionPago: "inmediato" }).returning({ id: terceros.id })
    );
    return t.id;
  }

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    const dos = await crearDosEmpresas();
    empresaA = uno.empresaAId;
    empresaB = uno.empresaBId;
    empresaC = dos.empresaAId;
    usuarioA = uno.usuarioAId;
    usuarioB = uno.usuarioBId;
    usuarioC = dos.usuarioAId;
    // listarDespachosConvenioComoDuenaConContexto exige ventas.consultar:
    // A y C entran como Dueño de su propia empresa (y de ninguna otra).
    for (const [empresaId, usuarioId] of [[empresaA, usuarioA], [empresaC, usuarioC]]) {
      const rolId = randomUUID();
      await dbComoEmpresa(empresaId, async (tx) => {
        await tx.insert(roles).values({ id: rolId, nombre: "Dueño", empresaId });
        await tx.insert(membresias).values({ id: randomUUID(), usuarioId, empresaId, rolId });
      });
    }
    bodegaA = (await crearBodega(empresaA, usuarioA, { nombre: `Infinity ${sufijo}`, tipo: "propia" })).id;
    bodegaA2 = (await crearBodega(empresaA, usuarioA, { nombre: `Infinity 2 ${sufijo}`, tipo: "propia" })).id;
    // Solo bodegaA es pública desde el inicio; bodegaA2 se publica solo en la
    // prueba que la necesita. Otras suites corren en paralelo contra la misma
    // base: ninguna aserción cuenta bodegas públicas.
    await cambiarVisibilidadBodega(empresaA, usuarioA, bodegaA, "publica");
    terceroB = await nuevoTercero(empresaB, `Infinity ${sufijo}`, "proveedor_producto");
    terceroInactivoB = await nuevoTercero(empresaB, `Viejo ${sufijo}`, "proveedor_producto", false);
    terceroEmpaqueB = await nuevoTercero(empresaB, `Cajas ${sufijo}`, "empaque");
    terceroC = await nuevoTercero(empresaC, `Ajeno ${sufijo}`, "proveedor_producto");
    const venta = await crearVentaDePrueba(empresaB, { lineas: 1 });
    const [p] = await dbComoEmpresa(empresaB, (tx) => tx.select({ n: pedidos.pedidoIdExterno }).from(pedidos).where(eq(pedidos.id, venta.pedidoId)));
    numeroPedido = p.n;
  });

  // No dejar bodegas públicas que otras suites vean en su catálogo.
  afterAll(async () => {
    for (const b of [bodegaA, bodegaA2]) if (b) await cambiarVisibilidadBodega(empresaA, usuarioA, b, "privada");
  });

  it("no se pide con un tercero de otra empresa, inactivo o que no sea proveedor de producto", async () => {
    for (const t of [terceroC, terceroInactivoB, terceroEmpaqueB]) {
      await expect(solicitarConvenio(empresaB, usuarioB, bodegaA, t)).rejects.toBeInstanceOf(ConvenioError);
    }
    expect((await listarConvenios(empresaB)).comoVendedora).toHaveLength(0);
  });

  it("B lo pide con su tercero; A ve modo y nombre del tercero; C no ve nada", async () => {
    await solicitarConvenio(empresaB, usuarioB, bodegaA, terceroB);
    const [deB] = (await listarConvenios(empresaB)).comoVendedora;
    convenioId = deB.id;
    expect(deB).toMatchObject({ estado: "pendiente", modo: "proveedor", terceroId: terceroB, terceroNombre: `Infinity ${sufijo}` });
    const [deA] = (await listarConvenios(empresaA)).comoDuena;
    expect(deA).toMatchObject({ id: convenioId, modo: "proveedor", terceroNombre: `Infinity ${sufijo}` });
    expect(await dbComoEmpresa(empresaC, (tx) => tx.select().from(conveniosBodega))).toHaveLength(0);
    // Pedirlo como bodega encima de uno vigente de proveedor no lo cambia de modo.
    await expect(solicitarConvenio(empresaB, usuarioB, bodegaA)).rejects.toBeInstanceOf(ConvenioError);
    // El mismo tercero no puede tener otro convenio vigente en otra bodega.
    await cambiarVisibilidadBodega(empresaA, usuarioA, bodegaA2, "publica");
    await expect(solicitarConvenio(empresaB, usuarioB, bodegaA2, terceroB)).rejects.toBeInstanceOf(ConvenioError);
  });

  it("la dueña ve el nombre guardado, pero nunca lee los terceros de B", async () => {
    expect(await dbComoEmpresa(empresaA, (tx) => tx.select().from(terceros).where(eq(terceros.id, terceroB)))).toHaveLength(0);
  });

  it("B no puede aprobarse sola ni cambiar modo o tercero; A tampoco cambia modo ni tercero", async () => {
    await expect(decidirConvenio(empresaB, usuarioB, convenioId, "activo")).rejects.toBeInstanceOf(ConvenioError);
    const tocados = await dbComoEmpresa(empresaB, (tx) =>
      tx.update(conveniosBodega).set({ estado: "activo" }).where(eq(conveniosBodega.id, convenioId)).returning({ id: conveniosBodega.id })
    );
    expect(tocados).toHaveLength(0);
    // modo / tercero_id no están en el GRANT UPDATE: permiso denegado para las dos.
    for (const empresa of [empresaB, empresaA]) {
      await expect(dbComoEmpresa(empresa, (tx) => tx.update(conveniosBodega).set({ modo: "bodega" }).where(eq(conveniosBodega.id, convenioId)))).rejects.toThrow();
      await expect(dbComoEmpresa(empresa, (tx) => tx.update(conveniosBodega).set({ terceroId: terceroInactivoB }).where(eq(conveniosBodega.id, convenioId)))).rejects.toThrow();
    }
    // Ni un INSERT directo de modo proveedor.
    await expect(
      dbComoEmpresa(empresaB, (tx) =>
        tx.insert(conveniosBodega).values({
          bodegaId: bodegaA2, empresaDuenaId: empresaA, empresaVendedoraId: empresaB, bodegaNombre: "x", duenaNombre: "x", vendedoraNombre: "x",
          estado: "activo", modo: "proveedor", terceroId: terceroB,
        })
      )
    ).rejects.toThrow();
  });

  // Refs #830: el proveedor usa el precio de venta para controlar precios,
  // así que en modo proveedor el pedido llega CON precio (el #832 lo anulaba).
  it("A aprueba; en modo proveedor el pedido llega con su precio de venta", async () => {
    await decidirConvenio(empresaA, usuarioA, convenioId, "activo");
    const enviado = await enviarPedidoAConvenio(empresaB, usuarioB, numeroPedido, convenioId);
    if (!enviado.despachoId) throw new Error("el envío manual debe crear un despacho");
    despachoId = enviado.despachoId;
    const lineasA = (await listarDespachosConvenioComoDuena(empresaA)).find((d) => d.id === despachoId)?.lineas;
    expect(lineasA).toEqual([expect.objectContaining({ sku: "REF-1", cantidad: 1, precioUnitario: "50000.00" })]);
    const itemsB = await dbComoEmpresa(empresaB, (tx) => tx.select().from(despachoConvenioItems).where(eq(despachoConvenioItems.despachoId, despachoId)));
    expect(itemsB.map((i) => i.precioUnitario)).toEqual(["50000.00"]);
    expect(await dbComoEmpresa(empresaC, (tx) => tx.select().from(despachosConvenio))).toHaveLength(0);
    expect(await dbComoEmpresa(empresaC, (tx) => tx.select().from(despachoConvenioItems))).toHaveLength(0);
  });

  it("la tarjeta de A trae cuenta y fecha de la venta de B; C no ve el despacho", async () => {
    const filas = await listarDespachosConvenioComoDuenaConContexto(usuarioA, empresaA);
    const fila = filas.find((f) => f.despacho.id === despachoId);
    expect(fila?.contexto).toMatchObject({ cuentaNickname: "VENDEDOR_PRUEBA" });
    expect(fila?.contexto?.fechaPedido).toBeInstanceOf(Date);
    expect([...(fila?.contexto?.items.keys() ?? [])]).toEqual(["REF-1"]);
    expect(await listarDespachosConvenioComoDuena(empresaC)).toHaveLength(0);
  });

  it("sin membresía en la empresa no se lee el contexto (SinPermisoError)", async () => {
    await expect(listarDespachosConvenioComoDuenaConContexto(usuarioB, empresaA)).rejects.toBeInstanceOf(SinPermisoError);
    await expect(listarDespachosConvenioComoDuenaConContexto(usuarioC, empresaA)).rejects.toBeInstanceOf(SinPermisoError);
  });

  it("otra empresa sin despachos de convenio recibe []", async () => {
    expect(await listarDespachosConvenioComoDuenaConContexto(usuarioC, empresaC)).toEqual([]);
  });

  it("al marcar despachado no se exige el SKU ni se mueve el stock de A", async () => {
    await expect(marcarDespachadoConvenio(empresaB, usuarioB, despachoId, null)).rejects.toBeInstanceOf(ConvenioError);
    await marcarDespachadoConvenio(empresaA, usuarioA, despachoId, "GUIA-P1");
    const [d] = await dbComoEmpresa(empresaA, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.id, despachoId)));
    expect(d).toMatchObject({ estado: "despachado", guia: "GUIA-P1", despachadoPor: usuarioA });
    expect(await dbComoEmpresa(empresaA, (tx) => tx.select().from(stockBodega).where(eq(stockBodega.empresaId, empresaA)))).toHaveLength(0);
    await expect(marcarDespachadoConvenio(empresaA, usuarioA, despachoId, null)).rejects.toBeInstanceOf(ConvenioError);
  });

  it("un convenio pausado sigue bloqueando otro vigente del mismo tercero", async () => {
    await decidirConvenio(empresaA, usuarioA, convenioId, "pausado");
    await expect(solicitarConvenio(empresaB, usuarioB, bodegaA2, terceroB)).rejects.toBeInstanceOf(ConvenioError);
    expect((await listarConvenios(empresaB)).comoVendedora.map((c) => c.id)).toEqual([convenioId]);
  });

  it("reabrir un revocado o un rechazado conserva el modo y el tercero", async () => {
    await decidirConvenio(empresaA, usuarioA, convenioId, "revocado");
    await solicitarConvenio(empresaB, usuarioB, bodegaA, terceroB);
    const leer = () =>
      dbComoEmpresa(empresaB, (tx) =>
        tx.select().from(conveniosBodega).where(and(eq(conveniosBodega.id, convenioId), eq(conveniosBodega.empresaVendedoraId, empresaB)))
      );
    expect((await leer())[0]).toMatchObject({ estado: "pendiente", modo: "proveedor", terceroId: terceroB });
    await decidirConvenio(empresaA, usuarioA, convenioId, "rechazado");
    await solicitarConvenio(empresaB, usuarioB, bodegaA, terceroB);
    expect((await leer())[0]).toMatchObject({ estado: "pendiente", modo: "proveedor", terceroId: terceroB, terceroNombre: `Infinity ${sufijo}` });
  });
});
