import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { cifrarToken } from "../lib/cifrado";
import { guardarSkuPublicacion } from "../lib/ml/sku-publicacion";
import { dbComoEmpresa } from "./empresa-context";
import { cuentasMl, publicaciones, publicacionesVariaciones } from "./schema";
import { afirmarAislamiento, crearDosEmpresas, type ContextoDosEmpresas } from "./test-utils/aislamiento";

// Issue #128 — publicaciones_variaciones: RLS por empresa_id y FK
// compuesta (empresa_id, publicacion_id) → publicaciones(empresa_id, id).

async function crearPublicacion(empresaId: string): Promise<string> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [cuenta] = await tx
      .insert(cuentasMl)
      .values({
        empresaId,
        cuentaIdExterna: `ml-var-${randomUUID()}`,
        nickname: "VARIACIONES",
        accessTokenCifrado: cifrarToken("a"),
        refreshTokenCifrado: cifrarToken("r"),
        tokenExpiraTs: new Date(Date.now() + 3_600_000),
      })
      .returning({ id: cuentasMl.id });
    const [pub] = await tx
      .insert(publicaciones)
      .values({ empresaId, cuentaMlId: cuenta.id, publicacionIdExterno: `MCO${Date.now()}${Math.floor(Math.random() * 1000)}`, titulo: "Con variaciones", precio: "1000", stock: 1 })
      .returning({ id: publicaciones.id });
    return pub.id;
  });
}

describe("publicaciones_variaciones (RLS, issue #128)", () => {
  let c: ContextoDosEmpresas;
  let publicacionA: string;
  let variacionA: string;

  beforeAll(async () => {
    c = await crearDosEmpresas();
    publicacionA = await crearPublicacion(c.empresaAId);
    const fila = await afirmarAislamiento(c, publicacionesVariaciones, (tx, empresaId) =>
      tx.insert(publicacionesVariaciones).values({ empresaId, publicacionId: publicacionA, variationIdExterno: "111", sku: "ROJO" }).returning({ id: publicacionesVariaciones.id })
    );
    variacionA = fila.id;
  });

  it("el dueño ve y reemplaza las suyas con guardarSkuPublicacion", async () => {
    await guardarSkuPublicacion(c.empresaAId, publicacionA, {
      skuMl: null,
      variaciones: [
        { variationIdExterno: "111", sku: "ROJO" },
        { variationIdExterno: "222", sku: "AZUL" },
      ],
    });
    const filas = await dbComoEmpresa(c.empresaAId, (tx) => tx.select().from(publicacionesVariaciones).where(eq(publicacionesVariaciones.publicacionId, publicacionA)));
    expect(filas.map((f) => f.sku).sort()).toEqual(["AZUL", "ROJO"]);
    const [pub] = await dbComoEmpresa(c.empresaAId, (tx) => tx.select().from(publicaciones).where(eq(publicaciones.id, publicacionA)));
    expect(pub.skuMlSincronizadoTs).not.toBeNull();
    expect(pub.ultimoErrorSkuMl).toBeNull();
  });

  it("empresa B no ve, no edita ni borra las de A, ni escribe con el id de A", async () => {
    expect(await dbComoEmpresa(c.empresaBId, (tx) => tx.select().from(publicacionesVariaciones))).toHaveLength(0);
    const editadas = await dbComoEmpresa(c.empresaBId, (tx) =>
      tx.update(publicacionesVariaciones).set({ sku: "HACK" }).where(eq(publicacionesVariaciones.publicacionId, publicacionA)).returning({ id: publicacionesVariaciones.id })
    );
    expect(editadas).toHaveLength(0);
    await expect(
      dbComoEmpresa(c.empresaBId, (tx) => tx.insert(publicacionesVariaciones).values({ empresaId: c.empresaAId, publicacionId: publicacionA, variationIdExterno: "999", sku: "X" }))
    ).rejects.toThrow();
    // Con su propio empresa_id tampoco puede colgarse de una publicación de A (FK compuesta).
    await expect(
      dbComoEmpresa(c.empresaBId, (tx) => tx.insert(publicacionesVariaciones).values({ empresaId: c.empresaBId, publicacionId: publicacionA, variationIdExterno: "999", sku: "X" }))
    ).rejects.toThrow();
    // guardarSkuPublicacion como B sobre la publicación de A no toca nada.
    await guardarSkuPublicacion(c.empresaBId, publicacionA, { skuMl: "HACK", variaciones: [] });
    const filas = await dbComoEmpresa(c.empresaAId, (tx) => tx.select().from(publicacionesVariaciones).where(eq(publicacionesVariaciones.publicacionId, publicacionA)));
    expect(filas).toHaveLength(2);
    expect(variacionA).toBeTruthy();
  });

  it("la base rechaza un SKU sin normalizar", async () => {
    await expect(
      dbComoEmpresa(c.empresaAId, (tx) => tx.insert(publicacionesVariaciones).values({ empresaId: c.empresaAId, publicacionId: publicacionA, variationIdExterno: "333", sku: " rojo" }))
    ).rejects.toThrow();
    await expect(dbComoEmpresa(c.empresaAId, (tx) => tx.update(publicaciones).set({ skuMl: "abc" }).where(eq(publicaciones.id, publicacionA)))).rejects.toThrow();
  });
});
