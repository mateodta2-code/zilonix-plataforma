import { randomUUID } from "crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { cuentasFalabella, listadosFalabella } from "./schema";
import { afirmarAislamiento, crearDosEmpresas, type ContextoDosEmpresas } from "./test-utils/aislamiento";

// Fase A1 de stock en Falabella (2-dic-2026, Refs #847): B nunca ve, edita
// ni borra un listado de A, ni cuelga uno de la cuenta de A.
describe("listados_falabella (RLS)", () => {
  let contexto: ContextoDosEmpresas;
  let cuentaAId: string;

  const fila = (empresaId: string, extra: Partial<typeof listadosFalabella.$inferInsert> = {}) => ({
    empresaId,
    cuentaFalabellaId: cuentaAId,
    skuVendedor: `FULKit${randomUUID().slice(0, 8)}fulfy`,
    skuNormalizado: `FULKIT${randomUUID().slice(0, 8).toUpperCase()}FULFY`,
    estadoVenta: "active",
    ...extra,
  });

  beforeAll(async () => {
    contexto = await crearDosEmpresas();
    const [cuenta] = await dbComoEmpresa(contexto.empresaAId, (tx) =>
      tx
        .insert(cuentasFalabella)
        .values({
          empresaId: contexto.empresaAId,
          userId: `lis-a-${randomUUID()}@ejemplo.com`,
          apiKeyCifrada: { version: 1, iv: "x", authTag: "y", datos: "z" },
          sellerId: "TIENDA_A",
          nickname: "Tienda A",
        })
        .returning({ id: cuentasFalabella.id })
    );
    cuentaAId = cuenta.id;
  });

  it("B no ve, no edita ni borra un listado de A", async () => {
    await afirmarAislamiento(contexto, listadosFalabella, (tx, empresaId) =>
      tx.insert(listadosFalabella).values(fila(empresaId)).returning({ id: listadosFalabella.id })
    );
  });

  it("B no puede colgar un listado de la cuenta de A (FK compuesta)", async () => {
    await expect(dbComoEmpresa(contexto.empresaBId, (tx) => tx.insert(listadosFalabella).values(fila(contexto.empresaBId)))).rejects.toThrow();
  });

  it("solo acepta los estados válidos (CHECK)", async () => {
    await expect(
      dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(listadosFalabella).values(fila(contexto.empresaAId, { estadoVenta: "inventado" })))
    ).rejects.toThrow();
  });

  it("rechaza url e imagen que no sean https (CHECK)", async () => {
    await expect(
      dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(listadosFalabella).values(fila(contexto.empresaAId, { url: "http://x.com/p" })))
    ).rejects.toThrow();
    await expect(
      dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(listadosFalabella).values(fila(contexto.empresaAId, { imagenUrl: "javascript:alert(1)" })))
    ).rejects.toThrow();
  });

  it("rechaza un sku_normalizado sin normalizar o vacío (CHECK)", async () => {
    await expect(
      dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(listadosFalabella).values(fila(contexto.empresaAId, { skuNormalizado: " abc" })))
    ).rejects.toThrow();
    await expect(
      dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(listadosFalabella).values(fila(contexto.empresaAId, { skuNormalizado: "" })))
    ).rejects.toThrow();
  });

  it("no repite el mismo SKU en la misma cuenta (único)", async () => {
    const base = fila(contexto.empresaAId);
    await dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(listadosFalabella).values(base));
    await expect(dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(listadosFalabella).values({ ...base }))).rejects.toThrow();
  });
});
