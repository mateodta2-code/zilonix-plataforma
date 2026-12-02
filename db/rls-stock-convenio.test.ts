import { randomUUID } from "crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { costosSku, despachoConvenioItems, despachosConvenio, membresias, pedidos, roles, skus, stockBodega, terceros } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";
import { crearVentaDePrueba } from "./test-utils/venta";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { SinPermisoError } from "../lib/permisos";
import { cambiarVisibilidadBodega, catalogoBodegaPublica, decidirConvenio, listarConvenios, solicitarConvenio } from "../lib/convenios/bodegas";
import { stockEnBodegasConConvenio } from "../lib/convenios/stock";

// Stock de la bodega con convenio visto por la vendedora (1-dic, Refs #830)
// — contra Postgres real. A es la dueña (bodega pública), B la vendedora
// (REF-1 y REF-CERO en su maestra, nunca REF-SECRETO) y C una tercera sin
// convenio. Suite propia: no se engancha al describe de rls-convenios.
describe("stock de la bodega con convenio (RLS + lib)", () => {
  let empresaA: string;
  let empresaB: string;
  let empresaC: string;
  let usuarioA: string;
  let usuarioB: string;
  let usuarioC: string;
  let bodegaA: string;
  let bodegaOtraA: string;
  let convenioId: string;
  let terceroB: string;
  const sufijo = Math.random().toString(36).slice(2, 8);

  const deB = () => stockEnBodegasConConvenio(usuarioB, empresaB);
  const deC = () => stockEnBodegasConConvenio(usuarioC, empresaC);

  async function nuevoSku(codigo: string, nombre: string): Promise<string> {
    const [s] = await dbComoEmpresa(empresaA, (tx) => tx.insert(skus).values({ empresaId: empresaA, codigo, nombre }).returning({ id: skus.id }));
    return s.id;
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
    // El loader exige configuracion.consultar: B y C entran como Dueño de su empresa.
    for (const [empresaId, usuarioId] of [[empresaB, usuarioB], [empresaC, usuarioC]]) {
      const rolId = randomUUID();
      await dbComoEmpresa(empresaId, async (tx) => {
        await tx.insert(roles).values({ id: rolId, nombre: "Dueño", empresaId });
        await tx.insert(membresias).values({ id: randomUUID(), usuarioId, empresaId, rolId });
      });
    }
    bodegaA = (await crearBodega(empresaA, usuarioA, { nombre: `Infinity ${sufijo}`, tipo: "propia" })).id;
    bodegaOtraA = (await crearBodega(empresaA, usuarioA, { nombre: `Otra ${sufijo}`, tipo: "propia" })).id;
    await cambiarVisibilidadBodega(empresaA, usuarioA, bodegaA, "publica");
    const ref1 = await nuevoSku("REF-1", "Producto 1");
    const secreto = await nuevoSku("REF-SECRETO", "Secreto");
    await nuevoSku("REF-CERO", "Sin saldo");
    const hist = await nuevoSku("REF-HIST", "Ya despachado");
    await aplicarMovimientos(empresaA, {
      claveIdempotencia: `test-stock-convenio-${sufijo}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: usuarioA },
      lineas: [
        { tipo: "entrada", bodegaId: bodegaA, skuId: ref1, cantidad: 10 },
        { tipo: "entrada", bodegaId: bodegaA, skuId: secreto, cantidad: 5 },
        { tipo: "entrada", bodegaId: bodegaA, skuId: hist, cantidad: 3 },
        // Stock de OTRA bodega de la dueña: nunca debe sumarse ni verse.
        { tipo: "entrada", bodegaId: bodegaOtraA, skuId: ref1, cantidad: 99 },
      ],
    });
    // Costo interno de la dueña: B nunca debe verlo.
    await dbComoEmpresa(empresaA, (tx) => tx.insert(costosSku).values({ empresaId: empresaA, skuCodigo: "REF-1", costo: "9999" }));
    // Maestra de B: REF-1 con su propio costo y REF-CERO sin costo cargado.
    await dbComoEmpresa(empresaB, (tx) =>
      tx.insert(costosSku).values([
        { empresaId: empresaB, skuCodigo: "REF-1", costo: "1234" },
        { empresaId: empresaB, skuCodigo: "REF-CERO" },
      ])
    );
    const [t] = await dbComoEmpresa(empresaB, (tx) =>
      tx.insert(terceros).values({ empresaId: empresaB, nombre: `Infinity ${sufijo}`, tipo: "proveedor_producto", activo: true, condicionPago: "inmediato" }).returning({ id: terceros.id })
    );
    terceroB = t.id;
  });

  afterAll(async () => {
    if (bodegaA) await cambiarVisibilidadBodega(empresaA, usuarioA, bodegaA, "privada");
  });

  it("sin convenio o con convenio pendiente: B no ve nada; C tampoco", async () => {
    expect(await deB()).toEqual([]);
    await solicitarConvenio(empresaB, usuarioB, bodegaA);
    convenioId = (await listarConvenios(empresaB)).comoVendedora[0].id;
    expect(await deB()).toEqual([]);
    expect(await deC()).toEqual([]);
  });

  it("convenio activo modo bodega: B ve solo sus SKU, con 0 si no hay saldo, y su propio costo", async () => {
    await decidirConvenio(empresaA, usuarioA, convenioId, "activo");
    const filas = await deB();
    expect(filas.map((f) => [f.sku, f.disponible, f.miCosto])).toEqual([
      ["REF-1", 10, 1234],
      ["REF-CERO", 0, null],
    ]);
    expect(filas[0]).toMatchObject({ bodegaId: bodegaA, bodegaNombre: `Infinity ${sufijo}`, nombre: "Producto 1" });
    expect(filas.some((f) => f.sku === "REF-SECRETO")).toBe(false);
    // La función de base devuelve solo estos campos: ni costo, ni reservado, ni en tránsito.
    const crudo = await dbComoEmpresa(empresaB, (tx) => tx.execute(sql`select * from stock_bodega_convenio()`));
    const filasCrudas = crudo as unknown as Record<string, unknown>[];
    expect(Object.keys(filasCrudas[0]).sort()).toEqual(["bodega_id", "bodega_nombre", "disponible", "duena_nombre", "foto_url", "nombre", "sku"]);
    expect(JSON.stringify(filasCrudas)).not.toContain("9999");
    expect(await deC()).toEqual([]);
  });

  it("un SKU que ya salió en un despacho de ESE convenio también se ve", async () => {
    const venta = await crearVentaDePrueba(empresaB, { lineas: 1 });
    const [p] = await dbComoEmpresa(empresaB, (tx) => tx.select({ n: pedidos.pedidoIdExterno }).from(pedidos).where(eq(pedidos.id, venta.pedidoId)));
    await dbComoEmpresa(empresaB, async (tx) => {
      const [d] = await tx
        .insert(despachosConvenio)
        .values({ convenioId, bodegaId: bodegaA, empresaDuenaId: empresaA, empresaVendedoraId: empresaB, pedidoId: venta.pedidoId, numeroPedido: p.n, vendedoraNombre: "B" })
        .returning({ id: despachosConvenio.id });
      await tx.insert(despachoConvenioItems).values({ despachoId: d.id, empresaDuenaId: empresaA, empresaVendedoraId: empresaB, sku: " ref-hist ", cantidad: 1 });
    });
    const filas = await deB();
    expect(filas.find((f) => f.sku === "REF-HIST")).toMatchObject({ disponible: 3, miCosto: null });
    expect(filas.some((f) => f.sku === "REF-SECRETO")).toBe(false);
  });

  it("pausado, revocado o rechazado: B no ve nada", async () => {
    await decidirConvenio(empresaA, usuarioA, convenioId, "pausado");
    expect(await deB()).toEqual([]);
    await decidirConvenio(empresaA, usuarioA, convenioId, "revocado");
    expect(await deB()).toEqual([]);
    await solicitarConvenio(empresaB, usuarioB, bodegaA);
    await decidirConvenio(empresaA, usuarioA, convenioId, "rechazado");
    expect(await deB()).toEqual([]);
  });

  it("convenio activo modo proveedor: B no ve stock", async () => {
    await solicitarConvenio(empresaB, usuarioB, bodegaA, terceroB);
    const [c] = (await listarConvenios(empresaB)).comoVendedora;
    expect(c.modo).toBe("proveedor");
    await decidirConvenio(empresaA, usuarioA, c.id, "activo");
    expect(await deB()).toEqual([]);
  });

  it("sin permiso en la empresa no se lee", async () => {
    await expect(stockEnBodegasConConvenio(usuarioC, empresaB)).rejects.toBeInstanceOf(SinPermisoError);
  });

  it("B sigue sin leer stock_bodega de A; A conserva su stock y su catálogo público", async () => {
    expect(await dbComoEmpresa(empresaB, (tx) => tx.select().from(stockBodega))).toHaveLength(0);
    expect(await dbComoEmpresa(empresaC, (tx) => tx.select().from(stockBodega))).toHaveLength(0);
    const deA = await dbComoEmpresa(empresaA, (tx) =>
      tx.select({ codigo: skus.codigo, disponible: stockBodega.disponible }).from(stockBodega).innerJoin(skus, eq(skus.id, stockBodega.skuId)).where(eq(stockBodega.bodegaId, bodegaA))
    );
    expect(new Map(deA.map((f) => [f.codigo, f.disponible]))).toEqual(new Map([["REF-1", 10], ["REF-SECRETO", 5], ["REF-HIST", 3]]));
    const catalogo = await catalogoBodegaPublica(empresaC, bodegaA);
    expect(catalogo).toEqual([
      { sku: "REF-1", nombre: "Producto 1", disponible: 10 },
      { sku: "REF-SECRETO", nombre: "Secreto", disponible: 5 },
      { sku: "REF-HIST", nombre: "Ya despachado", disponible: 3 },
    ]);
  });
});
