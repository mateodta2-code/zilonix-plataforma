import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { auditoria, costosSku, kardexMovimientos, membresias, roles, skus, stockBodega } from "./schema";
import { crearDosEmpresas, type ContextoDosEmpresas } from "./test-utils/aislamiento";
import type { Celda, FilaArchivo } from "../lib/importar-archivo";
import { crearBodega } from "../lib/inventario/bodegas";
import { crearProducto } from "../lib/inventario/crear-producto";
import { archivarProducto } from "../lib/inventario/archivar-sku";
import {
  ActualizacionInvalidaError,
  confirmarActualizacionMasiva,
  previsualizarActualizacionMasiva,
} from "../lib/inventario/actualizacion-masiva-productos";

// Refs #280 — Actualización masiva de productos contra Postgres real con
// app_user: aislamiento entre empresas, nunca toca stock ni kardex,
// costos_sku solo en las columnas que vienen llenas, archivados siguen
// archivados y auditoría por SKU + resumen.

function archivo(...lineas: string[][]): FilaArchivo[] {
  return lineas.map((celdas, i) => ({
    numeroFila: i + 1,
    celdas: celdas.map((c): Celda => (c === "" ? { tipo: "vacia" } : { tipo: "texto", valor: c })),
  }));
}

// La actualización masiva exige inventario.modificar (y finanzas.modificar
// para costo/precio): cada usuario de prueba entra como Dueño de su propia
// empresa (y de ninguna otra). Así el caso de aislamiento prueba que B no
// encuentra el SKU de A por RLS, no que le falta permiso.
async function hacerDueno(empresaId: string, usuarioId: string) {
  const rolId = randomUUID();
  await dbComoEmpresa(empresaId, async (tx) => {
    await tx.insert(roles).values({ id: rolId, nombre: "Dueño", empresaId });
    await tx.insert(membresias).values({ id: randomUUID(), usuarioId, empresaId, rolId });
  });
}

async function skuDe(empresaId: string, skuId: string) {
  const [fila] = await dbComoEmpresa(empresaId, (tx) => tx.select().from(skus).where(and(eq(skus.empresaId, empresaId), eq(skus.id, skuId))));
  return fila ?? null;
}

async function costosDe(empresaId: string, codigo: string) {
  const [fila] = await dbComoEmpresa(empresaId, (tx) =>
    tx.select().from(costosSku).where(and(eq(costosSku.empresaId, empresaId), eq(costosSku.skuCodigo, codigo)))
  );
  return fila ?? null;
}

async function stockYKardex(empresaId: string, skuId: string) {
  return dbComoEmpresa(empresaId, async (tx) => ({
    stock: await tx
      .select({ bodegaId: stockBodega.bodegaId, disponible: stockBodega.disponible, reservado: stockBodega.reservado })
      .from(stockBodega)
      .where(and(eq(stockBodega.empresaId, empresaId), eq(stockBodega.skuId, skuId))),
    kardex: await tx
      .select({ id: kardexMovimientos.id })
      .from(kardexMovimientos)
      .where(and(eq(kardexMovimientos.empresaId, empresaId), eq(kardexMovimientos.skuId, skuId))),
  }));
}

describe("actualización masiva de productos (Refs #280)", () => {
  let c: ContextoDosEmpresas;
  let bodegaA: string;

  beforeAll(async () => {
    c = await crearDosEmpresas();
    await hacerDueno(c.empresaAId, c.usuarioAId);
    await hacerDueno(c.empresaBId, c.usuarioBId);
    ({ id: bodegaA } = await crearBodega(c.empresaAId, c.usuarioAId, { nombre: "Principal", tipo: "propia" }));
  });

  it("A actualiza categoría y nombre sin tocar el stock ni el kardex", async () => {
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, {
      codigo: "UPD-1",
      nombre: "Viejo",
      stockInicial: 4,
      bodegaId: bodegaA,
      operacionId: randomUUID(),
    });
    const antes = await stockYKardex(c.empresaAId, skuId);
    const resultado = await confirmarActualizacionMasiva(
      c.empresaAId,
      c.usuarioAId,
      archivo(["sku", "nombre", "categoria", "stock"], ["upd-1", "Nuevo nombre", "Hogar", "999"])
    );
    expect(resultado).toEqual({ actualizados: 1, sinCambios: 0, omitidos: 0 });
    const fila = await skuDe(c.empresaAId, skuId);
    expect(fila?.nombre).toBe("Nuevo nombre");
    expect(fila?.categoria).toBe("hogar");
    expect(fila?.codigo).toBe("UPD-1");
    expect(await stockYKardex(c.empresaAId, skuId)).toEqual(antes);
  });

  it("B no ve ni cambia un SKU de A, ni la fila de costos de A", async () => {
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "AIS-UPD", nombre: "De A", costo: "100", operacionId: randomUUID() });
    const costosAntes = await costosDe(c.empresaAId, "AIS-UPD");
    const vista = await previsualizarActualizacionMasiva(c.empresaBId, c.usuarioBId, archivo(["sku", "nombre", "costo"], ["AIS-UPD", "Robado", "1"]));
    expect(vista.lineas[0].estado).toBe("error");
    expect(vista.lineas[0].motivos[0]).toMatch(/No existe un SKU/);
    await expect(
      confirmarActualizacionMasiva(c.empresaBId, c.usuarioBId, archivo(["sku", "nombre", "costo"], ["AIS-UPD", "Robado", "1"]))
    ).rejects.toBeInstanceOf(ActualizacionInvalidaError);
    expect((await skuDe(c.empresaAId, skuId))?.nombre).toBe("De A");
    expect(await costosDe(c.empresaAId, "AIS-UPD")).toEqual(costosAntes);
  });

  it("costo/precio: crea la fila de costos si no existía; si existía, no pisa el empaque", async () => {
    await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "CST-1", nombre: "Sin costos", operacionId: randomUUID() });
    await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "CST-2", nombre: "Con empaque", costo: "100", operacionId: randomUUID() });
    await dbComoEmpresa(c.empresaAId, (tx) =>
      tx.update(costosSku).set({ empaque: "300" }).where(and(eq(costosSku.empresaId, c.empresaAId), eq(costosSku.skuCodigo, "CST-2")))
    );
    expect(await costosDe(c.empresaAId, "CST-1")).toBeNull();

    await confirmarActualizacionMasiva(c.empresaAId, c.usuarioAId, archivo(["sku", "costo", "precio"], ["CST-1", "5.000", ""], ["CST-2", "", "9.900"]));
    const nueva = await costosDe(c.empresaAId, "CST-1");
    expect(Number(nueva?.costo)).toBe(5000);
    expect(nueva?.precioVenta).toBeNull();
    const conEmpaque = await costosDe(c.empresaAId, "CST-2");
    expect(Number(conEmpaque?.costo)).toBe(100);
    expect(Number(conEmpaque?.precioVenta)).toBe(9900);
    expect(Number(conEmpaque?.empaque)).toBe(300);
  });

  it("un archivado se actualiza y sigue archivado", async () => {
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "ARC-UPD", nombre: "Archivado", operacionId: randomUUID() });
    await archivarProducto(c.empresaAId, c.usuarioAId, skuId);
    const vista = await previsualizarActualizacionMasiva(c.empresaAId, c.usuarioAId, archivo(["sku", "categoria"], ["ARC-UPD", "salud"]));
    expect(vista.lineas[0]).toMatchObject({ estado: "cambia", archivado: true });
    await confirmarActualizacionMasiva(c.empresaAId, c.usuarioAId, archivo(["sku", "categoria"], ["ARC-UPD", "salud"]));
    const fila = await skuDe(c.empresaAId, skuId);
    expect(fila?.categoria).toBe("salud");
    expect(fila?.archivadoEn).not.toBeNull();
  });

  it("confirmar dos veces el mismo archivo: la segunda no actualiza nada", async () => {
    await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "DOS-1", nombre: "Dos veces", operacionId: randomUUID() });
    const entrada = archivo(["sku", "producto_base"], ["DOS-1", "Familia"]);
    expect((await confirmarActualizacionMasiva(c.empresaAId, c.usuarioAId, entrada)).actualizados).toBe(1);
    const vista = await previsualizarActualizacionMasiva(c.empresaAId, c.usuarioAId, entrada);
    expect(vista.resumen).toMatchObject({ aCambiar: 0, sinCambios: 1 });
    await expect(confirmarActualizacionMasiva(c.empresaAId, c.usuarioAId, entrada)).rejects.toBeInstanceOf(ActualizacionInvalidaError);
  });

  it("auditoría: modificar_sku por SKU y un resumen actualizacion_masiva_productos", async () => {
    const { skuId } = await crearProducto(c.empresaAId, c.usuarioAId, { codigo: "AUD-UPD", nombre: "Auditado", operacionId: randomUUID() });
    await confirmarActualizacionMasiva(c.empresaAId, c.usuarioAId, archivo(["sku", "nombre"], ["AUD-UPD", "Auditado 2"]));
    const filas = await dbComoEmpresa(c.empresaAId, (tx) =>
      tx
        .select({ accion: auditoria.accion, entidadId: auditoria.entidadId, detalle: auditoria.detalle })
        .from(auditoria)
        .where(eq(auditoria.empresaId, c.empresaAId))
    );
    const delSku = filas.filter((f) => f.accion === "modificar_sku" && f.entidadId === skuId);
    expect(delSku).toHaveLength(1);
    expect(delSku[0].detalle).toBe("Actualización masiva: modificó nombre del producto AUD-UPD.");
    expect(filas.some((f) => f.accion === "actualizacion_masiva_productos" && /1 modificado\(s\)/.test(f.detalle ?? ""))).toBe(true);
  });
});
