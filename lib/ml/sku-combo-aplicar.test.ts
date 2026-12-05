import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { auditoria, costosSku, cuentasMl, kitComponentes, publicaciones, skus } from "@/db/schema";
import { crearDosEmpresas, type ContextoDosEmpresas } from "@/db/test-utils/aislamiento";
import { cifrarToken } from "@/lib/cifrado";
import { guardarCostoSku } from "@/lib/costos-sku";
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
    // Refs #128 — MAESTRA1 está solo en la maestra (no en skus): «Falta en
    // inventario». NOESTA no está en ningún lado: sigue siendo «Falta base».
    await guardarCostoSku({ empresaId: a, usuarioId: c.usuarioAId, skuCodigo: "FULANT5514", datos: { costo: "1000" } });
    await guardarCostoSku({ empresaId: a, usuarioId: c.usuarioAId, skuCodigo: "MAESTRA1", datos: { nombreProducto: "Producto de la maestra", costo: "2000" } });
    pub.faltaInv = await crearPub(a, cuentaA, "FULANT5514X2-MAESTRA1X2");

    // Empresa B: mismo combo, sin SKU base. Nada de A le sirve (ni su maestra).
    const cuentaB = await cuenta(c.empresaBId);
    pub.b = await crearPub(c.empresaBId, cuentaB, "FULANT5514X3-FULCHAS512X3");
    pub.bMaestra = await crearPub(c.empresaBId, cuentaB, "FULANT5514X2-MAESTRA1X2");
  });

  it("vista previa: listo, ya existe y falta base; lo que no es combo no aparece", async () => {
    const v = await previsualizarCombos(c.empresaAId);
    const estado = new Map(v.filas.map((f) => [f.publicacionId, f]));
    expect(estado.get(pub.listo)?.estado).toBe("listo");
    expect(estado.get(pub.yaExiste)?.estado).toBe("ya_existe");
    expect(estado.get(pub.falta)?.estado).toBe("falta_base");
    expect(estado.get(pub.falta)?.faltantes).toEqual(["NOESTA"]);
    expect(estado.get(pub.faltaInv)).toMatchObject({ estado: "falta_inventario", aCrear: ["MAESTRA1"], faltantes: [] });
    expect(estado.has(pub.noCombo)).toBe(false);
    expect(estado.has(pub.b)).toBe(false);
    expect(v.conteo).toEqual({ listo: 1, ya_existe: 1, falta_inventario: 1, falta_base: 1 });

    const vB = await previsualizarCombos(c.empresaBId);
    expect(new Map(vB.filas.map((f) => [f.publicacionId, f.estado]))).toEqual(
      new Map([
        [pub.b, "falta_base"],
        [pub.bMaestra, "falta_base"],
      ])
    );
  });

  it("aplicar crea el kit, enlaza, respeta el SKU existente y es idempotente", async () => {
    const r1 = await aplicarCombos(c.empresaAId, c.usuarioAId, [pub.listo, pub.yaExiste, pub.falta, pub.b]);
    expect(r1).toEqual({ creados: 1, enlazados: 1, omitidos: 2, errores: 0, basesCreadas: 0 });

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
    expect(r2).toEqual({ creados: 0, enlazados: 0, omitidos: 2, errores: 0, basesCreadas: 0 });
    const kits = await dbComoEmpresa(c.empresaAId, (tx) => tx.select({ id: skus.id }).from(skus).where(and(eq(skus.empresaId, c.empresaAId), eq(skus.codigo, "FULANT5514X3-FULCHAS512X3"))));
    expect(kits).toHaveLength(1);
  });

  it("«Falta en inventario»: crea la base desde la maestra sin tocarla, arma el kit y enlaza", async () => {
    const antes = await dbComoEmpresa(c.empresaAId, (tx) =>
      tx.select().from(costosSku).where(and(eq(costosSku.empresaId, c.empresaAId), eq(costosSku.skuCodigo, "MAESTRA1")))
    );

    // B intenta aplicar su copia: allá MAESTRA1 no está en la maestra.
    expect(await aplicarCombos(c.empresaBId, c.usuarioBId, [pub.bMaestra])).toEqual({ creados: 0, enlazados: 0, omitidos: 1, errores: 0, basesCreadas: 0 });
    // A no puede aplicar la publicación de B (RLS + empresa_id explícito).
    expect(await aplicarCombos(c.empresaAId, c.usuarioAId, [pub.bMaestra])).toMatchObject({ creados: 0, omitidos: 1 });

    const r1 = await aplicarCombos(c.empresaAId, c.usuarioAId, [pub.faltaInv]);
    expect(r1).toEqual({ creados: 1, enlazados: 0, omitidos: 0, errores: 0, basesCreadas: 1 });

    await dbComoEmpresa(c.empresaAId, async (tx) => {
      const [base] = await tx.select().from(skus).where(and(eq(skus.empresaId, c.empresaAId), eq(skus.codigo, "MAESTRA1")));
      expect(base).toMatchObject({ nombre: "Producto de la maestra", esKit: false });
      const [kit] = await tx.select().from(skus).where(and(eq(skus.empresaId, c.empresaAId), eq(skus.codigo, "FULANT5514X2-MAESTRA1X2")));
      expect(kit.esKit).toBe(true);
      const comps = await tx.select().from(kitComponentes).where(eq(kitComponentes.skuKitId, kit.id));
      expect(comps.map((k) => [k.skuComponenteId, k.cantidad]).sort()).toEqual(
        [
          [sku.FULANT5514, 2],
          [base.id, 2],
        ].sort()
      );
      const [p] = await tx.select({ skuId: publicaciones.skuId }).from(publicaciones).where(eq(publicaciones.id, pub.faltaInv));
      expect(p.skuId).toBe(kit.id);
      const auditadas = await tx.select({ entidadId: auditoria.entidadId }).from(auditoria).where(and(eq(auditoria.empresaId, c.empresaAId), eq(auditoria.entidadId, base.id)));
      expect(auditadas.length).toBeGreaterThan(0);
      // La maestra no se tocó.
      const despues = await tx.select().from(costosSku).where(and(eq(costosSku.empresaId, c.empresaAId), eq(costosSku.skuCodigo, "MAESTRA1")));
      expect(despues).toEqual(antes);
    });

    // Idempotente: ya enlazada, se omite y no duplica la base.
    expect(await aplicarCombos(c.empresaAId, c.usuarioAId, [pub.faltaInv])).toMatchObject({ creados: 0, omitidos: 1, basesCreadas: 0 });
    const bases = await dbComoEmpresa(c.empresaAId, (tx) => tx.select({ id: skus.id }).from(skus).where(and(eq(skus.empresaId, c.empresaAId), eq(skus.codigo, "MAESTRA1"))));
    expect(bases).toHaveLength(1);
    // En B no se creó nada.
    const enB = await dbComoEmpresa(c.empresaBId, (tx) => tx.select({ id: skus.id }).from(skus).where(eq(skus.empresaId, c.empresaBId)));
    expect(enB).toHaveLength(0);
  });
});
