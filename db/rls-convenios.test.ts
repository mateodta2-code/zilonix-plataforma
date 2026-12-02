import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { bodegas, conveniosBodega, despachosConvenio, skus, stockBodega } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { pedidos } from "./schema";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import {
  cambiarVisibilidadBodega,
  catalogoBodegaPublica,
  ConvenioError,
  decidirConvenio,
  listarBodegasPublicas,
  listarConvenios,
  solicitarConvenio,
} from "../lib/convenios/bodegas";
import { enviarPedidoAConvenio, listarDespachosConvenioComoDuena, marcarDespachadoConvenio } from "../lib/convenios/despachos";

// Convenios entre empresas (28-nov) — contra Postgres real. A es dueña de la
// bodega, B es vendedora y C es una tercera que nunca debe ver nada.
describe("convenios entre empresas (RLS + lib)", () => {
  let empresaA: string;
  let empresaB: string;
  let empresaC: string;
  let usuarioA: string;
  let usuarioB: string;
  let bodegaA: string;
  let bodegaPrivadaA: string;
  let convenioId: string;
  let numeroPedido: string;
  let despachoId: string;
  const sufijo = Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    const uno = await crearDosEmpresas();
    const dos = await crearDosEmpresas();
    empresaA = uno.empresaAId;
    empresaB = uno.empresaBId;
    empresaC = dos.empresaAId;
    usuarioA = uno.usuarioAId;
    usuarioB = uno.usuarioBId;
    bodegaA = (await crearBodega(empresaA, usuarioA, { nombre: `Infinity ${sufijo}`, tipo: "propia" })).id;
    bodegaPrivadaA = (await crearBodega(empresaA, usuarioA, { nombre: `Privada ${sufijo}`, tipo: "propia" })).id;
    // SKU REF-1 con 10 unidades en la bodega de A.
    const [sku] = await dbComoEmpresa(empresaA, (tx) => tx.insert(skus).values({ empresaId: empresaA, codigo: "REF-1", nombre: "Producto 1" }).returning({ id: skus.id }));
    await aplicarMovimientos(empresaA, {
      claveIdempotencia: `test-convenio-${sufijo}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: usuarioA },
      lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: sku.id, cantidad: 10 }],
    });
    const venta = await crearVentaDePrueba(empresaB, { lineas: 1 });
    const [p] = await dbComoEmpresa(empresaB, (tx) => tx.select({ n: pedidos.pedidoIdExterno }).from(pedidos).where(eq(pedidos.id, venta.pedidoId)));
    numeroPedido = p.n;
  });

  it("una bodega privada no aparece ni se puede pedir; la pública sí, solo para otras empresas", async () => {
    // Otras suites corren en paralelo contra la misma base y publican sus
    // propias bodegas: nunca se cuentan las públicas, solo se miran las de A.
    const antes = (await listarBodegasPublicas(empresaB)).map((b) => b.bodegaId);
    expect(antes).not.toContain(bodegaA);
    expect(antes).not.toContain(bodegaPrivadaA);
    await expect(solicitarConvenio(empresaB, usuarioB, bodegaA)).rejects.toBeInstanceOf(ConvenioError);
    await cambiarVisibilidadBodega(empresaA, usuarioA, bodegaA, "publica", "Medellín");
    const vistas = await listarBodegasPublicas(empresaB);
    expect(vistas.map((b) => b.bodegaId)).toContain(bodegaA);
    expect(vistas.map((b) => b.bodegaId)).not.toContain(bodegaPrivadaA);
    // La dueña no ve su propia bodega como «disponible».
    expect((await listarBodegasPublicas(empresaA)).map((b) => b.bodegaId)).not.toContain(bodegaA);
    // Pedir convenio sobre su propia bodega falla.
    await expect(solicitarConvenio(empresaA, usuarioA, bodegaA)).rejects.toBeInstanceOf(ConvenioError);
  });

  it("el catálogo solo trae SKU, nombre y disponible; la B no lee stock_bodega de A", async () => {
    const productos = await catalogoBodegaPublica(empresaB, bodegaA);
    expect(productos).toEqual([{ sku: "REF-1", nombre: "Producto 1", disponible: 10 }]);
    expect(await dbComoEmpresa(empresaB, (tx) => tx.select().from(stockBodega))).toHaveLength(0);
    expect(await catalogoBodegaPublica(empresaB, bodegaPrivadaA)).toHaveLength(0);
  });

  it("solicitud → solo A y B la ven; C no; B no puede aprobarse sola", async () => {
    await solicitarConvenio(empresaB, usuarioB, bodegaA);
    const { comoVendedora } = await listarConvenios(empresaB);
    convenioId = comoVendedora[0].id;
    expect(comoVendedora[0].estado).toBe("pendiente");
    // Sin tercero sigue naciendo en modo bodega, como antes de #830.
    expect(comoVendedora[0]).toMatchObject({ modo: "bodega", terceroId: null, terceroNombre: null });
    expect((await listarConvenios(empresaA)).comoDuena).toHaveLength(1);
    expect(await dbComoEmpresa(empresaC, (tx) => tx.select().from(conveniosBodega))).toHaveLength(0);
    // La vendedora no puede cambiar el estado: la RLS filtra la fila (0 filas).
    const tocados = await dbComoEmpresa(empresaB, (tx) =>
      tx.update(conveniosBodega).set({ estado: "activo" }).where(eq(conveniosBodega.id, convenioId)).returning({ id: conveniosBodega.id })
    );
    expect(tocados).toHaveLength(0);
    // Tampoco puede insertar un convenio a mano.
    await expect(
      dbComoEmpresa(empresaB, (tx) =>
        tx.insert(conveniosBodega).values({ bodegaId: bodegaA, empresaDuenaId: empresaA, empresaVendedoraId: empresaB, bodegaNombre: "x", duenaNombre: "x", vendedoraNombre: "x", estado: "activo" })
      )
    ).rejects.toThrow();
  });

  it("sin convenio activo, B no puede mandar pedidos; la dueña aprueba y entonces sí", async () => {
    await expect(enviarPedidoAConvenio(empresaB, usuarioB, numeroPedido, convenioId)).rejects.toBeInstanceOf(ConvenioError);
    await expect(decidirConvenio(empresaB, usuarioB, convenioId, "activo")).rejects.toBeInstanceOf(ConvenioError);
    await decidirConvenio(empresaA, usuarioA, convenioId, "activo");
    const enviado = await enviarPedidoAConvenio(empresaB, usuarioB, numeroPedido, convenioId);
    if (!enviado.despachoId) throw new Error("el envío manual debe crear un despacho");
    despachoId = enviado.despachoId;
    await expect(enviarPedidoAConvenio(empresaB, usuarioB, numeroPedido, convenioId)).rejects.toBeInstanceOf(ConvenioError);
  });

  it("ambas partes ven el despacho completo (con precio); C no ve nada", async () => {
    const deA = await listarDespachosConvenioComoDuena(empresaA);
    expect(deA.find((d) => d.id === despachoId)?.lineas[0]).toMatchObject({ sku: "REF-1", cantidad: 1, precioUnitario: "50000.00" });
    expect(await dbComoEmpresa(empresaB, (tx) => tx.select().from(despachosConvenio))).toHaveLength(1);
    expect(await dbComoEmpresa(empresaC, (tx) => tx.select().from(despachosConvenio))).toHaveLength(0);
    // B no puede marcarlo despachado: no es la dueña.
    await expect(marcarDespachadoConvenio(empresaB, usuarioB, despachoId, null)).rejects.toBeInstanceOf(ConvenioError);
  });

  it("al despachar, el stock sale de la bodega de A (una sola vez)", async () => {
    await marcarDespachadoConvenio(empresaA, usuarioA, despachoId, "GUIA-1");
    const [fila] = await dbComoEmpresa(empresaA, (tx) => tx.select({ d: stockBodega.disponible }).from(stockBodega).where(eq(stockBodega.bodegaId, bodegaA)));
    expect(fila.d).toBe(9);
    await expect(marcarDespachadoConvenio(empresaA, usuarioA, despachoId, null)).rejects.toBeInstanceOf(ConvenioError);
    const [despacho] = await dbComoEmpresa(empresaA, (tx) => tx.select().from(despachosConvenio).where(eq(despachosConvenio.id, despachoId)));
    expect(despacho.estado).toBe("despachado");
    expect(despacho.guia).toBe("GUIA-1");
  });

  it("pausar o revocar corta los envíos nuevos; un revocado se puede volver a pedir", async () => {
    await decidirConvenio(empresaA, usuarioA, convenioId, "pausado");
    const venta2 = await crearVentaDePrueba(empresaB, { lineas: 1 });
    const [p2] = await dbComoEmpresa(empresaB, (tx) => tx.select({ n: pedidos.pedidoIdExterno }).from(pedidos).where(eq(pedidos.id, venta2.pedidoId)));
    await expect(enviarPedidoAConvenio(empresaB, usuarioB, p2.n, convenioId)).rejects.toBeInstanceOf(ConvenioError);
    await decidirConvenio(empresaA, usuarioA, convenioId, "revocado");
    await solicitarConvenio(empresaB, usuarioB, bodegaA);
    expect((await listarConvenios(empresaB)).comoVendedora[0].estado).toBe("pendiente");
    // Volver a privada oculta la bodega del catálogo.
    await cambiarVisibilidadBodega(empresaA, usuarioA, bodegaA, "privada");
    expect((await listarBodegasPublicas(empresaC)).map((b) => b.bodegaId)).not.toContain(bodegaA);
    await expect(dbComoEmpresa(empresaA, (tx) => tx.select({ v: bodegas.visibilidad }).from(bodegas).where(eq(bodegas.id, bodegaA)))).resolves.toEqual([{ v: "privada" }]);
  });
});
