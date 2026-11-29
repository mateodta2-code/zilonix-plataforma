import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "crypto";
import { dbComoEmpresa } from "./empresa-context";
import { skus } from "./schema";
import { crearDosEmpresas, type ContextoDosEmpresas } from "./test-utils/aislamiento";
import { crearBodega } from "../lib/inventario/bodegas";
import { aplicarMovimientos } from "../lib/inventario/movimientos";
import { listarResponsablesKardex, listarTrazabilidad, listarTrazabilidadParaExportar } from "../lib/inventario/trazabilidad";

// Issue #280 — aislamiento de «Trazabilidad de inventario» contra
// Postgres real (RLS no se simula): B nunca ve movimientos ni
// responsables de A, aunque le pase los ids de A en el filtro.

async function crearSku(empresaId: string, codigo: string): Promise<string> {
  const [fila] = await dbComoEmpresa(empresaId, (tx) => tx.insert(skus).values({ empresaId, codigo, nombre: `Producto ${codigo}` }).returning({ id: skus.id }));
  return fila.id;
}

describe("RLS — trazabilidad de inventario", () => {
  let c: ContextoDosEmpresas;
  let bodegaA: string;
  let skuA: string;

  beforeAll(async () => {
    c = await crearDosEmpresas();
    ({ id: bodegaA } = await crearBodega(c.empresaAId, c.usuarioAId, { nombre: "Principal", tipo: "propia" }));
    skuA = await crearSku(c.empresaAId, "TRZ-A");
    await aplicarMovimientos(c.empresaAId, {
      claveIdempotencia: `prueba:${randomUUID()}`,
      origen: "manual",
      actor: { tipo: "persona", usuarioId: c.usuarioAId },
      lineas: [{ tipo: "entrada", bodegaId: bodegaA, skuId: skuA, cantidad: 4 }],
    });
    // B tiene su propia bodega, sin movimientos.
    await crearBodega(c.empresaBId, c.usuarioBId, { nombre: "Principal", tipo: "propia" });
  });

  it("la entrada real de A cuadra: +4, antes 0, después 4, con producto y responsable", async () => {
    const { filas } = await listarTrazabilidad(c.empresaAId, { skuId: skuA });
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ cantidad: 4, saldoAntes: 0, saldoDespues: 4, productoNombre: "Producto TRZ-A", actorTipo: "persona" });
    expect(filas[0].responsableEmail).toBeTruthy();

    const entradas = await listarTrazabilidad(c.empresaAId, { skuId: skuA, movimiento: "entradas", responsable: c.usuarioAId, busqueda: "trz-a" });
    expect(entradas.filas).toHaveLength(1);
    expect((await listarTrazabilidad(c.empresaAId, { skuId: skuA, movimiento: "salidas" })).filas).toHaveLength(0);
    expect((await listarTrazabilidad(c.empresaAId, { skuId: skuA, responsable: "sistema" })).filas).toHaveLength(0);
  });

  it("B nunca ve los movimientos de A, ni pasando sku, bodega o responsable de A", async () => {
    expect((await listarTrazabilidad(c.empresaBId, {})).filas).toHaveLength(0);
    expect((await listarTrazabilidad(c.empresaBId, { skuId: skuA })).filas).toHaveLength(0);
    expect((await listarTrazabilidad(c.empresaBId, { bodegaId: bodegaA })).filas).toHaveLength(0);
    expect((await listarTrazabilidad(c.empresaBId, { responsable: c.usuarioAId })).filas).toHaveLength(0);
    expect((await listarTrazabilidadParaExportar(c.empresaBId, { skuId: skuA, bodegaId: bodegaA })).filas).toHaveLength(0);
  });

  it("los responsables de B no traen al usuario de A", async () => {
    const deA = await listarResponsablesKardex(c.empresaAId);
    expect(deA.map((r) => r.id)).toContain(c.usuarioAId);
    const deB = await listarResponsablesKardex(c.empresaBId);
    expect(deB.map((r) => r.id)).not.toContain(c.usuarioAId);
  });

  it("el tope del CSV marca recortado", async () => {
    await aplicarMovimientos(c.empresaAId, {
      claveIdempotencia: `prueba:${randomUUID()}`,
      origen: "manual",
      actor: { tipo: "sistema" },
      lineas: [{ tipo: "salida", bodegaId: bodegaA, skuId: skuA, cantidad: 1 }],
    });
    const recorte = await listarTrazabilidadParaExportar(c.empresaAId, { skuId: skuA }, 1);
    expect(recorte.filas).toHaveLength(1);
    expect(recorte.recortado).toBe(true);
    const salida = await listarTrazabilidad(c.empresaAId, { skuId: skuA, movimiento: "salidas", responsable: "sistema" });
    expect(salida.filas[0]).toMatchObject({ cantidad: -1, saldoAntes: 4, saldoDespues: 3, responsableNombre: null });
  });
});
