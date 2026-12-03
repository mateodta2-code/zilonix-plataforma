import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasMl, kitComponentes, publicaciones, skus } from "@/db/schema";
import { crearDosEmpresas, type ContextoDosEmpresas } from "@/db/test-utils/aislamiento";
import { cifrarToken } from "@/lib/cifrado";
import { aplicarCombos, previsualizarCombos } from "./sku-combo-aplicar";

// Issue #128 — «Vincular combos» contra Postgres real: vista previa por
// estado, aplicación idempotente y nada cruza de una empresa a otra.
describe("vincular combos (issue #128)", () => {
  vi.setConfig({ testTimeout: 20_000 });
  let c: ContextoDosEmpresas;
  const pub: Record<string, string> = {};
  const sku: Record<string, string> = {};

  async function cuenta(empresaId: string) {
    const [fila] = await dbComoEmpresa(empresaId, (tx) =>
      tx
        .insert(cuentasMl)
        .values({
          empresaId,
          cuentaIdExterna: `ml-combo-${randomUUID()}`,
          nickname: "COMBO",
          accessTokenCifrado: cifrarToken("a"),
          refreshTokenCifrado: cifrarToken("r"),
          tokenExpiraTs: new Date(Date.now() + 3_600_000),
        })
        .returning({ id: cuentasMl.id })
    );
    return fila.id;
  }

  async function crearPub(empresaId: string, cuentaMlId: string, skuMl: string) {
    const [fila] = await dbComoEmpresa(empresaId, (tx) =>
      tx
        .insert(publicaciones)
        .values({ empresaId, cuentaMlId, publicacionIdExterno: `MCO${Math.floor(Math.random() * 1e9)}`, titulo: `Pub ${skuMl}`, precio: "1000", stock: 1, skuMl, skuMlSincronizadoTs: new Date() })
        .returning({ id: publicaciones.id })
    );
    return fila.id;
  }

  async function crearSku(empresaId: string, codigo: string) {
    const [fila] = await dbComoEmpresa(empresaId, (tx) => tx.insert(skus).values({ empresaId, codigo, nombre: codigo }).returning({ id: skus.id }));
    return fila.id;
  }

  beforeAll(async () => {
    c = await crearDosEmpresas();
    const a = c.empresaAId;
    for (const codigo of ["FULANT5514", "FULCHAS512", "SIMPLEX2"]) sku[codigo] = await crearSku(a, codigo);
    const cuentaA = await cuenta(a);
    pub.listo = await crearPub(a, cuentaA, "FULANT5514X3-FULCHAS512X3");
    pub.yaExiste = await crearPub(a, cuentaA, "SIMPLEX2");
    pub.falta = await crearPub(a, cuentaA, "FULANT5514X2-NOESTAX2");
    pub.noCombo = await crearPub(a, cuentaA, "FULANT5514");

    // Empresa B: mismo combo, sin SKU base. Nada de A le sirve.
    const cuentaB = await cuenta(c.empresaBId);
    pub.b = await crearPub(c.empresaBId, cuentaB, "FULANT5514X3-FULCHAS512X3");
  });

  it("vista previa: listo, ya existe y falta base; lo que no es combo no aparece", async () => {
    const v = await previsualizarCombos(c.empresaAId);
    const estado = new Map(v.filas.map((f) => [f.publicacionId, f]));
    expect(estado.get(pub.listo)?.estado).toBe("listo");
    expect(estado.get(pub.yaExiste)?.estado).toBe("ya_existe");
    expect(estado.get(pub.falta)?.estado).toBe("falta_base");
    expect(estado.get(pub.falta)?.faltantes).toEqual(["NOESTA"]);
    expect(estado.has(pub.noCombo)).toBe(false);
    expect(estado.has(pub.b)).toBe(false);
    expect(v.conteo).toEqual({ listo: 1, ya_existe: 1, falta_base: 1 });

    const vB = await previsualizarCombos(c.empresaBId);
    expect(vB.filas.map((f) => [f.publicacionId, f.estado])).toEqual([[pub.b, "falta_base"]]);
  });

  it("aplicar crea el kit, enlaza, respeta el SKU existente y es idempotente", async () => {
    const r1 = await aplicarCombos(c.empresaAId, c.usuarioAId, [pub.listo, pub.yaExiste, pub.falta, pub.b]);
    expect(r1).toEqual({ creados: 1, enlazados: 1, omitidos: 2, errores: 0 });

    await dbComoEmpresa(c.empresaAId, async (tx) => {
      const [kit] = await tx.select().from(skus).where(and(eq(skus.empresaId, c.empresaAId), eq(skus.codigo, "FULANT5514X3-FULCHAS512X3")));
      expect(kit.esKit).toBe(true);
      const comps = await tx.select().from(kitComponentes).where(eq(kitComponentes.skuKitId, kit.id));
      expect(comps.map((k) => [k.skuComponenteId, k.cantidad]).sort()).toEqual(
        [
          [sku.FULANT5514, 3],
          [sku.FULCHAS512, 3],
        ].sort()
      );
      const pubs = await tx.select({ id: publicaciones.id, skuId: publicaciones.skuId }).from(publicaciones).where(eq(publicaciones.empresaId, c.empresaAId));
      const skuDe = new Map(pubs.map((p) => [p.id, p.skuId]));
      expect(skuDe.get(pub.listo)).toBe(kit.id);
      expect(skuDe.get(pub.yaExiste)).toBe(sku.SIMPLEX2);
      expect(skuDe.get(pub.falta)).toBeNull();
      // El SKU existente no se convierte en kit.
      const [simple] = await tx.select({ esKit: skus.esKit }).from(skus).where(eq(skus.id, sku.SIMPLEX2));
      expect(simple.esKit).toBe(false);
    });

    // La publicación de B no se tocó (RLS + empresa_id explícito).
    const [pb] = await dbComoEmpresa(c.empresaBId, (tx) => tx.select({ skuId: publicaciones.skuId }).from(publicaciones).where(eq(publicaciones.id, pub.b)));
    expect(pb.skuId).toBeNull();

    const r2 = await aplicarCombos(c.empresaAId, c.usuarioAId, [pub.listo, pub.yaExiste]);
    expect(r2).toEqual({ creados: 0, enlazados: 0, omitidos: 2, errores: 0 });
    const kits = await dbComoEmpresa(c.empresaAId, (tx) => tx.select({ id: skus.id }).from(skus).where(and(eq(skus.empresaId, c.empresaAId), eq(skus.codigo, "FULANT5514X3-FULCHAS512X3"))));
    expect(kits).toHaveLength(1);
  });
});
