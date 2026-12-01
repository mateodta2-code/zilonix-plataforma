import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { kardexMovimientos, skus } from "./schema";
import { crearDosEmpresas, type ContextoDosEmpresas } from "./test-utils/aislamiento";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { listarKardex, listarSkusConStock, stockPorBodegaDeSkus } from "../lib/inventario/stock";
import { listarInventarioPorBodega } from "../lib/inventario/vista-inventario";
import { crearProducto, listarSkusCreados } from "../lib/inventario/crear-producto";
import { archivarProducto, contarSkusPorEstado, desarchivarProducto, eliminarProducto, evaluarSku, SkuNoArchivableError } from "../lib/inventario/archivar-sku";

// Refs #280 — Archivar / Eliminar SKU contra Postgres real con app_user:
// aislamiento entre empresas, eliminar solo sin historial (el kardex es
// de solo inserción) y archivados fuera de listas pero no del kardex.

async function skuDe(empresaId: string, skuId: string) {
  const [fila] = await dbComoEmpresa(empresaId, (tx) => tx.select().from(skus).where(and(eq(skus.empresaId, empresaId), eq(skus.id, skuId))));
  return fila ?? null;
}

describe("archivar y eliminar SKU (Refs #280)", () => {
  let c: ContextoDosEmpresas;
  let bodegaA: string;

  beforeAll(async () => {
    c = await crearDosEmpresas();
    ({ id: bodegaA } = await crearBodega(c.empresaAId, c.usuarioAId, { nombre: "Principal", tipo: "propia" }));
  });

  it("B no puede archivar ni eliminar un SKU de A, ni pasando su id", async () => {
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "AIS-1", nombre: "De A", operacionId: randomUUID() });
    expect(await evaluarSku(c.empresaBId, skuId)).toBeNull();
    await expect(archivarProducto(c.empresaBId, c.usuarioBId, skuId)).rejects.toBeInstanceOf(SkuNoArchivableError);
    await expect(desarchivarProducto(c.empresaBId, c.usuarioBId, skuId)).rejects.toBeInstanceOf(SkuNoArchivableError);
    await expect(eliminarProducto(c.empresaBId, c.usuarioBId, skuId, "AIS-1")).rejects.toBeInstanceOf(SkuNoArchivableError);
    const fila = await skuDe(c.empresaAId, skuId);
    expect(fila).not.toBeNull();
    expect(fila?.archivadoEn).toBeNull();
  });

  it("A archiva y desarchiva", async () => {
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "ARC-1", nombre: "Archivable", operacionId: randomUUID() });
    expect(await archivarProducto(c.empresaAId, c.usuarioAId, skuId)).toEqual({ codigo: "ARC-1", yaEstaba: false });
    expect((await skuDe(c.empresaAId, skuId))?.archivadoEn).not.toBeNull();
    await desarchivarProducto(c.empresaAId, c.usuarioAId, skuId);
    expect((await skuDe(c.empresaAId, skuId))?.archivadoEn).toBeNull();
  });

  it("A elimina un SKU creado con stock 0 (sin kardex); con otro código escrito no borra", async () => {
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "DEL-1", nombre: "Sin uso", operacionId: randomUUID() });
    expect((await evaluarSku(c.empresaAId, skuId))?.motivosEliminar).toEqual([]);
    await expect(eliminarProducto(c.empresaAId, c.usuarioAId, skuId, "DEL-2")).rejects.toBeInstanceOf(SkuNoArchivableError);
    expect(await skuDe(c.empresaAId, skuId)).not.toBeNull();
    expect(await eliminarProducto(c.empresaAId, c.usuarioAId, skuId, " del-1 ")).toEqual({ codigo: "DEL-1" });
    expect(await skuDe(c.empresaAId, skuId)).toBeNull();
  });

  it("A NO puede eliminar un SKU con historial; SÍ lo archiva con stock, el stock se conserva y vuelve al desarchivar", async () => {
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, {
      codigo: "HIS-1",
      nombre: "Con historial",
      stockInicial: 3,
      bodegaId: bodegaA,
      operacionId: randomUUID(),
    });
    const evaluacion = await evaluarSku(c.empresaAId, skuId);
    expect(evaluacion?.stockTotal).toBe(3);
    expect(evaluacion?.motivosEliminar).toEqual(expect.arrayContaining(["stock", "kardex"]));
    expect(evaluacion?.motivosArchivar).toEqual([]);
    await expect(eliminarProducto(c.empresaAId, c.usuarioAId, skuId, "HIS-1")).rejects.toBeInstanceOf(SkuNoArchivableError);

    await archivarProducto(c.empresaAId, c.usuarioAId, skuId);
    expect((await skuDe(c.empresaAId, skuId))?.archivadoEn).not.toBeNull();
    expect((await listarSkusCreados(c.empresaAId, { q: "HIS-1" })).filas).toHaveLength(0);
    expect((await listarSkusCreados(c.empresaAId, { q: "HIS-1", archivados: true })).filas.map((f) => f.id)).toEqual([skuId]);
    expect((await listarSkusConStock(c.empresaAId)).map((s) => s.id)).not.toContain(skuId);
    expect((await listarInventarioPorBodega(c.empresaAId, { busqueda: "HIS-1" })).filas.map((f) => f.skuId)).not.toContain(skuId);
    expect((await stockPorBodegaDeSkus(c.empresaAId, [skuId])).get(skuId)?.totalDisponible).toBe(3);

    // Un pedido o despacho que llega para un SKU archivado se aplica igual.
    await aplicarMovimientos(c.empresaAId, {
      claveIdempotencia: `prueba:${randomUUID()}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: c.usuarioAId },
      nota: "Salida con el SKU archivado",
      lineas: [{ tipo: "salida", bodegaId: bodegaA, skuId, cantidad: 1 }],
    });
    expect((await stockPorBodegaDeSkus(c.empresaAId, [skuId])).get(skuId)?.totalDisponible).toBe(2);

    const kardex = await dbComoEmpresa(c.empresaAId, (tx) =>
      tx.select().from(kardexMovimientos).where(and(eq(kardexMovimientos.empresaId, c.empresaAId), eq(kardexMovimientos.skuId, skuId)))
    );
    expect(kardex).toHaveLength(2);
    const historial = await listarKardex(c.empresaAId, { skuId });
    expect(historial.filas.map((f) => f.skuCodigo)).toEqual(["HIS-1", "HIS-1"]);

    await desarchivarProducto(c.empresaAId, c.usuarioAId, skuId);
    expect((await listarSkusCreados(c.empresaAId, { q: "HIS-1" })).filas).toHaveLength(1);
    expect((await stockPorBodegaDeSkus(c.empresaAId, [skuId])).get(skuId)?.totalDisponible).toBe(2);
  });

  it("contarSkusPorEstado: A ve sus conteos y B no cuenta los de A", async () => {
    const antes = await contarSkusPorEstado(c.empresaAId);
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "CNT-1", nombre: "Para contar", operacionId: randomUUID() });
    await archivarProducto(c.empresaAId, c.usuarioAId, skuId);
    expect(await contarSkusPorEstado(c.empresaAId)).toEqual({ vigentes: antes.vigentes, archivados: antes.archivados + 1 });
    const deB = await contarSkusPorEstado(c.empresaBId);
    const listaB = await dbComoEmpresa(c.empresaBId, (tx) => tx.select({ id: skus.id }).from(skus).where(eq(skus.empresaId, c.empresaBId)));
    expect(deB.vigentes + deB.archivados).toBe(listaB.length);
  });
});
