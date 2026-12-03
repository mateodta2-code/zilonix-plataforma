import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { dbComoEmpresa } from "../db/empresa-context";
import { auditoria, costosSku, cuentasFalabella, pedidoItems, pedidosFalabella, publicaciones, publicacionesFalabella, publicacionesVariaciones, skus } from "../db/schema";
import { crearDosEmpresas } from "../db/test-utils/aislamiento";
import { crearCuentaMlDePrueba, crearVentaDePrueba, lineaDePrueba } from "../db/test-utils/venta";
import {
  CONFIRMACION_ELIMINAR_VARIOS,
  CostoSkuNoEliminableError,
  eliminarCostoSku,
  eliminarCostosSkuVarios,
  guardarCostoSku,
  leerCostoSku,
} from "./costos-sku";

// Rama sharel/maestra-eliminar-sku (Refs #127) — borrar una fila de la
// maestra solo si no tiene usos, contra Postgres real (RLS no se simula).

async function empresaConSku(sku: string, datos: Parameters<typeof guardarCostoSku>[0]["datos"] = { costo: "1000" }) {
  const contexto = await crearDosEmpresas();
  await guardarCostoSku({ empresaId: contexto.empresaAId, usuarioId: contexto.usuarioAId, skuCodigo: sku, datos });
  return contexto;
}

async function ventaConSku(empresaId: string, skuCodigo: string) {
  const { pedidoId } = await crearVentaDePrueba(empresaId);
  await dbComoEmpresa(empresaId, (tx) => tx.insert(pedidoItems).values({ ...lineaDePrueba(empresaId, pedidoId, 1), skuCodigo }));
}

async function cuentaFalabella(empresaId: string): Promise<string> {
  const [fila] = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .insert(cuentasFalabella)
      .values({
        empresaId,
        userId: `maestra-${randomUUID()}@ejemplo.com`,
        apiKeyCifrada: { version: 1, iv: "x", authTag: "y", datos: "z" },
        sellerId: `SELLER-${randomUUID()}`,
        nickname: "FALA_PRUEBA",
      })
      .returning({ id: cuentasFalabella.id })
  );
  return fila.id;
}

describe("eliminarCostoSku", () => {
  it("un SKU sin usos se borra y queda en la auditoría con su fila anterior", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("LIBRE-1", { nombreProducto: "Sin uso", costo: "1500" });
    const antes = await leerCostoSku(empresaAId, "LIBRE-1");

    expect(await eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: " libre-1", codigoConfirmacion: "libre-1 " })).toEqual({
      sku: "LIBRE-1",
    });
    expect(await leerCostoSku(empresaAId, "LIBRE-1")).toBeNull();

    const [registro] = await dbComoEmpresa(empresaAId, (tx) =>
      tx.select().from(auditoria).where(and(eq(auditoria.entidadId, antes!.id), eq(auditoria.accion, "eliminar")))
    );
    expect(registro.entidad).toBe("costo_sku");
    expect(registro.valorAnterior).toContain("sku=LIBRE-1");
    expect(registro.valorAnterior).toContain("costo=1500.00");
  });

  it("confirmación incorrecta o vacía no borra nada", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("CONF-1");
    for (const codigoConfirmacion of ["", "CONF-2", "CONF"]) {
      await expect(eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "CONF-1", codigoConfirmacion })).rejects.toBeInstanceOf(
        CostoSkuNoEliminableError
      );
    }
    expect(await leerCostoSku(empresaAId, "CONF-1")).not.toBeNull();
  });

  it("bloquea si tiene ventas, y la venta no cambia", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("VEND-1");
    await ventaConSku(empresaAId, "VEND-1");

    await expect(eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "VEND-1", codigoConfirmacion: "VEND-1" })).rejects.toThrow(
      "No se puede eliminar: tiene ventas. Las ventas ya registradas no cambian."
    );
    expect(await leerCostoSku(empresaAId, "VEND-1")).not.toBeNull();
    const lineas = await dbComoEmpresa(empresaAId, (tx) => tx.select().from(pedidoItems).where(eq(pedidoItems.empresaId, empresaAId)));
    expect(lineas.map((l) => l.skuCodigo)).toEqual(["VEND-1"]);
  });

  it("bloquea si tiene publicación en Mercado Libre (por el código del catálogo)", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("PUB-1");
    const cuentaMlId = await crearCuentaMlDePrueba(empresaAId);
    await dbComoEmpresa(empresaAId, async (tx) => {
      const [sku] = await tx.insert(skus).values({ empresaId: empresaAId, codigo: "pub-1", nombre: "Publicado" }).returning({ id: skus.id });
      await tx.insert(publicaciones).values({
        empresaId: empresaAId,
        cuentaMlId,
        publicacionIdExterno: `MCO${randomUUID().slice(0, 8)}`,
        titulo: "Pub",
        precio: "1000",
        stock: 1,
        skuId: sku.id,
      });
    });

    await expect(eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "PUB-1", codigoConfirmacion: "PUB-1" })).rejects.toThrow(
      /tiene publicaciones en Mercado Libre/
    );
    expect(await leerCostoSku(empresaAId, "PUB-1")).not.toBeNull();
  });

  it("bloquea por el SKU de ML (sku_ml o variación) y protege la base de un combo publicado (issue #128)", async () => {
    const { empresaAId, usuarioAId, empresaBId, usuarioBId } = await empresaConSku("DROP-1");
    await guardarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "VAR-1", datos: { costo: "10" } });
    await guardarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "BASE-9", datos: { costo: "10" } });
    const cuentaMlId = await crearCuentaMlDePrueba(empresaAId);
    await dbComoEmpresa(empresaAId, async (tx) => {
      const pub = (skuMl: string | null) => ({
        empresaId: empresaAId,
        cuentaMlId,
        publicacionIdExterno: `MCO${randomUUID().slice(0, 8)}`,
        titulo: "Drop",
        precio: "1000",
        stock: 1,
        skuMl,
      });
      const [, conVariacion] = await tx
        .insert(publicaciones)
        .values([pub("DROP-1"), pub(null), pub("BASE-9X2"), pub("BASE-9X25")])
        .returning({ id: publicaciones.id });
      await tx.insert(publicacionesVariaciones).values({ empresaId: empresaAId, publicacionId: conVariacion.id, variationIdExterno: "1", sku: "VAR-1" });
    });

    const intentar = (sku: string) => eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: sku, codigoConfirmacion: sku });
    await expect(intentar("DROP-1")).rejects.toThrow(/tiene publicaciones en Mercado Libre/);
    await expect(intentar("VAR-1")).rejects.toThrow(/tiene publicaciones en Mercado Libre/);
    // Base con guion: BASE-9X2 y BASE-9X25 se leen enteros (BASE-9 × N),
    // no partidos por guion (regresión del CI de #892).
    await expect(intentar("BASE-9")).rejects.toThrow("es la base del combo BASE-9X2 y BASE-9X25.");
    expect(await leerCostoSku(empresaAId, "DROP-1")).not.toBeNull();

    // La publicación de A no bloquea el mismo SKU en B.
    await guardarCostoSku({ empresaId: empresaBId, usuarioId: usuarioBId, skuCodigo: "DROP-1", datos: { costo: "1" } });
    expect(await eliminarCostoSku({ empresaId: empresaBId, usuarioId: usuarioBId, skuCodigo: "DROP-1", codigoConfirmacion: "DROP-1" })).toEqual({ sku: "DROP-1" });
  });

  it("bloquea si el SKU está en el catálogo de inventario, aunque no tenga publicación", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("CAT-1");
    await dbComoEmpresa(empresaAId, (tx) => tx.insert(skus).values({ empresaId: empresaAId, codigo: " cat-1", nombre: "Solo en catálogo" }));

    await expect(eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "CAT-1", codigoConfirmacion: "CAT-1" })).rejects.toThrow(
      "No se puede eliminar: está en el catálogo de inventario. Las ventas ya registradas no cambian."
    );
    expect(await leerCostoSku(empresaAId, "CAT-1")).not.toBeNull();
  });

  it("un SKU archivado del catálogo, sin otros usos, sí se elimina de la maestra", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("ARCH-1");
    await dbComoEmpresa(empresaAId, (tx) =>
      tx.insert(skus).values({ empresaId: empresaAId, codigo: "ARCH-1", nombre: "Archivado", archivadoEn: new Date("2026-11-01T12:00:00Z") })
    );

    expect(await eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "ARCH-1", codigoConfirmacion: "ARCH-1" })).toEqual({
      sku: "ARCH-1",
    });
    expect(await leerCostoSku(empresaAId, "ARCH-1")).toBeNull();
  });

  it("bloquea si es la base de un combo: con fila propia o con ventas del combo", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("BASE");
    await guardarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "BASEX2", datos: { precioMinimoComboX2: "5000" } });
    await ventaConSku(empresaAId, "BASEX3");

    await expect(eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "BASE", codigoConfirmacion: "BASE" })).rejects.toThrow(
      "No se puede eliminar: es la base del combo BASEX2 y BASEX3. Las ventas ya registradas no cambian."
    );
    expect(await leerCostoSku(empresaAId, "BASE")).not.toBeNull();
  });

  // 3-dic-2026: X10 … X99 también se costean con la base (FULBEN5952X25).
  it("bloquea si hay ventas de un combo X25 de esta base", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("FULBEN5952");
    await ventaConSku(empresaAId, "FULBEN5952X25");

    await expect(
      eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "FULBEN5952", codigoConfirmacion: "FULBEN5952" })
    ).rejects.toThrow("No se puede eliminar: es la base del combo FULBEN5952X25. Las ventas ya registradas no cambian.");
    expect(await leerCostoSku(empresaAId, "FULBEN5952")).not.toBeNull();
  });

  it("bloquea por el alias de Falabella: ventas o publicación con el alias", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("FUL-9", { costo: "1000", skuFalabella: "fulkit9" });
    await guardarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "FUL-10", datos: { costo: "1000", skuFalabella: "FULKIT10" } });
    const cuentaId = await cuentaFalabella(empresaAId);
    await dbComoEmpresa(empresaAId, async (tx) => {
      await tx.insert(pedidosFalabella).values({
        empresaId: empresaAId,
        cuentaFalabellaId: cuentaId,
        pedidoIdExterno: `maestra-${randomUUID()}`,
        fecha: new Date(),
        total: "1.00",
        moneda: "COP",
        estado: "delivered",
        items: [{ Sku: " fulkit9", Name: "Kit" }],
      });
      await tx.insert(publicacionesFalabella).values({
        empresaId: empresaAId,
        cuentaFalabellaId: cuentaId,
        sku: "FULKIT10",
        titulo: "Kit 10",
        borrador: {} as never,
      });
    });

    await expect(eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "FUL-9", codigoConfirmacion: "FUL-9" })).rejects.toThrow(
      /tiene ventas en Falabella/
    );
    await expect(eliminarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "FUL-10", codigoConfirmacion: "FUL-10" })).rejects.toThrow(
      /tiene publicaciones en Falabella/
    );
    expect(await leerCostoSku(empresaAId, "FUL-9")).not.toBeNull();
    expect(await leerCostoSku(empresaAId, "FUL-10")).not.toBeNull();
  });

  it("la empresa B no borra la fila de A, aunque B tenga el mismo SKU sin usos", async () => {
    const { empresaAId, empresaBId, usuarioBId } = await empresaConSku("COMPARTIDO");

    await expect(
      eliminarCostoSku({ empresaId: empresaBId, usuarioId: usuarioBId, skuCodigo: "COMPARTIDO", codigoConfirmacion: "COMPARTIDO" })
    ).rejects.toThrow(/no está en la tabla maestra/);
    expect(await leerCostoSku(empresaAId, "COMPARTIDO")).not.toBeNull();

    // Ni con un DELETE directo: RLS lo deja en 0 filas.
    const borradas = await dbComoEmpresa(empresaBId, (tx) =>
      tx.delete(costosSku).where(eq(costosSku.skuCodigo, "COMPARTIDO")).returning({ id: costosSku.id })
    );
    expect(borradas).toHaveLength(0);
    expect(await leerCostoSku(empresaAId, "COMPARTIDO")).not.toBeNull();
  });

  it("varios: borra solo los libres y lista los bloqueados con su motivo; sin confirmación no borra nada", async () => {
    const { empresaAId, usuarioAId } = await empresaConSku("LOTE-1");
    await guardarCostoSku({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigo: "LOTE-2", datos: { costo: "1" } });
    await ventaConSku(empresaAId, "LOTE-2");

    await expect(
      eliminarCostosSkuVarios({ empresaId: empresaAId, usuarioId: usuarioAId, skuCodigos: ["LOTE-1"], confirmacion: "si" })
    ).rejects.toBeInstanceOf(CostoSkuNoEliminableError);
    expect(await leerCostoSku(empresaAId, "LOTE-1")).not.toBeNull();

    const resultado = await eliminarCostosSkuVarios({
      empresaId: empresaAId,
      usuarioId: usuarioAId,
      skuCodigos: ["lote-1", "LOTE-2", "LOTE-1"],
      confirmacion: CONFIRMACION_ELIMINAR_VARIOS,
    });
    expect(resultado.eliminados).toEqual(["LOTE-1"]);
    expect(resultado.bloqueados).toEqual([{ sku: "LOTE-2", resumen: "tiene ventas", motivo: expect.stringContaining("tiene ventas") }]);
    expect(await leerCostoSku(empresaAId, "LOTE-1")).toBeNull();
    expect(await leerCostoSku(empresaAId, "LOTE-2")).not.toBeNull();
  });
});
