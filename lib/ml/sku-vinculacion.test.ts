import { randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasMl, publicaciones, publicacionesVariaciones, skus } from "@/db/schema";
import { crearDosEmpresas, type ContextoDosEmpresas } from "@/db/test-utils/aislamiento";
import { cifrarToken } from "@/lib/cifrado";
import { guardarCostoSku } from "@/lib/costos-sku";
import { parsearComboEntero, parsearComboMulti } from "@/lib/sku/combo";
import { contarSkuSinVincular } from "@/lib/panel-kpis";
import {
  contarEnMaestraSinInventario,
  contarPublicacionesSinSku,
  listarPublicacionesSinSku,
  listarPublicacionesSinSkuFiltradas,
  skuEnMaestraSql,
} from "./sku";

// Issue #128 — nueva definición de «vinculada» contra Postgres real: un
// comercio de dropshipping (sin inventario) cuenta como vinculada la
// publicación cuyo SKU de ML está en la maestra.
describe("regla de vinculación con la maestra (issue #128)", () => {
  vi.setConfig({ testTimeout: 20_000 });
  let c: ContextoDosEmpresas;
  const ids: Record<string, string> = {};

  async function crearPublicacion(empresaId: string, cuentaMlId: string, nombre: string, datos: { skuMl?: string | null; skuId?: string | null; variaciones?: (string | null)[] }) {
    const [fila] = await dbComoEmpresa(empresaId, (tx) =>
      tx
        .insert(publicaciones)
        .values({
          empresaId,
          cuentaMlId,
          publicacionIdExterno: `MCO${Math.floor(Math.random() * 1e9)}`,
          titulo: nombre,
          precio: "1000",
          stock: 1,
          skuMl: datos.skuMl ?? null,
          skuId: datos.skuId ?? null,
          skuMlSincronizadoTs: new Date(),
        })
        .returning({ id: publicaciones.id })
    );
    if (datos.variaciones?.length) {
      await dbComoEmpresa(empresaId, (tx) =>
        tx.insert(publicacionesVariaciones).values(datos.variaciones!.map((sku, i) => ({ empresaId, publicacionId: fila.id, variationIdExterno: String(1000 + i), sku })))
      );
    }
    ids[nombre] = fila.id;
    return fila.id;
  }

  async function cuenta(empresaId: string) {
    const [fila] = await dbComoEmpresa(empresaId, (tx) =>
      tx
        .insert(cuentasMl)
        .values({
          empresaId,
          cuentaIdExterna: `ml-vinc-${randomUUID()}`,
          nickname: "VINC",
          accessTokenCifrado: cifrarToken("a"),
          refreshTokenCifrado: cifrarToken("r"),
          tokenExpiraTs: new Date(Date.now() + 3_600_000),
        })
        .returning({ id: cuentasMl.id })
    );
    return fila.id;
  }

  beforeAll(async () => {
    c = await crearDosEmpresas();
    const a = c.empresaAId;
    for (const codigo of ["BASE", "ROJO", "AZUL", "BASE-9"]) await guardarCostoSku({ empresaId: a, usuarioId: c.usuarioAId, skuCodigo: codigo, datos: { costo: null } });
    const cuentaA = await cuenta(a);
    const [skuInv] = await dbComoEmpresa(a, (tx) => tx.insert(skus).values({ empresaId: a, codigo: "INV-1", nombre: "Inventario" }).returning({ id: skus.id }));

    await crearPublicacion(a, cuentaA, "con sku_id", { skuId: skuInv.id });
    await crearPublicacion(a, cuentaA, "sku_ml en maestra", { skuMl: "BASE" });
    await crearPublicacion(a, cuentaA, "combo X2", { skuMl: "BASEX2" });
    await crearPublicacion(a, cuentaA, "combo X4 por la base", { skuMl: "BASEX4" });
    // Refs #128 — combos de varias partes: vinculan si TODAS las bases están en la maestra.
    await crearPublicacion(a, cuentaA, "combo partes ok", { skuMl: "ROJOX3-AZULX2" });
    await crearPublicacion(a, cuentaA, "guion sin sufijo ok", { skuMl: "ROJO-AZUL" });
    await crearPublicacion(a, cuentaA, "combo partes falta una", { skuMl: "ROJOX2-VERDEX2" });
    // X10-X99 (3-dic-2026): BASEX25 es BASE × 25, así que vincula.
    await crearPublicacion(a, cuentaA, "X25 dentro de un combo", { skuMl: "BASEX25-ROJOX2" });
    await crearPublicacion(a, cuentaA, "X25 sin base", { skuMl: "FULBEN5952X25" });
    await crearPublicacion(a, cuentaA, "sin sku_ml", { skuMl: null });
    await crearPublicacion(a, cuentaA, "fuera de maestra", { skuMl: "NO-ESTA" });
    await crearPublicacion(a, cuentaA, "variaciones ok", { variaciones: ["ROJO", "AZUL"] });
    await crearPublicacion(a, cuentaA, "variacion sin sku", { variaciones: ["ROJO", null] });
    await crearPublicacion(a, cuentaA, "variacion fuera", { skuMl: null, variaciones: ["ROJO", "VERDE"] });
    // Decisión de Sharel (1-dic): el SKU del ítem en la maestra vincula
    // aunque las variaciones no traigan SKU propio (también por combo).
    await crearPublicacion(a, cuentaA, "padre en maestra, variaciones sin sku", { skuMl: "BASE", variaciones: [null, null] });
    await crearPublicacion(a, cuentaA, "padre combo X3, variaciones sin sku", { skuMl: "BASEX3", variaciones: [null] });
    await crearPublicacion(a, cuentaA, "padre fuera, variaciones sin sku", { skuMl: "OTRO", variaciones: [null] });

    // Empresa B: misma forma, sin maestra. Nada de A cuenta para B.
    const cuentaB = await cuenta(c.empresaBId);
    await crearPublicacion(c.empresaBId, cuentaB, "B con BASE", { skuMl: "BASE" });
  });

  it("vinculadas: sku_id, sku_ml en la maestra, combo X2 por la base y variaciones todas en la maestra", async () => {
    const sinVincular = new Set((await listarPublicacionesSinSku(c.empresaAId)).map((p) => p.id));
    for (const nombre of [
      "con sku_id",
      "sku_ml en maestra",
      "combo X2",
      "combo X4 por la base",
      "combo partes ok",
      "guion sin sufijo ok",
      "X25 dentro de un combo",
      "variaciones ok",
      "padre en maestra, variaciones sin sku",
      "padre combo X3, variaciones sin sku",
    ])
      expect(sinVincular.has(ids[nombre]), nombre).toBe(false);
    for (const nombre of [
      "combo partes falta una",
      "X25 sin base",
      "sin sku_ml",
      "fuera de maestra",
      "variacion sin sku",
      "variacion fuera",
      "padre fuera, variaciones sin sku",
    ]) {
      expect(sinVincular.has(ids[nombre]), nombre).toBe(true);
    }
  });

  it("el conteo (KPI de Inicio) coincide con la lista y con el total paginado", async () => {
    const [lista, total, kpi, paginada] = await Promise.all([
      listarPublicacionesSinSku(c.empresaAId),
      contarPublicacionesSinSku(c.empresaAId),
      contarSkuSinVincular(c.empresaAId),
      listarPublicacionesSinSkuFiltradas(c.empresaAId),
    ]);
    expect(total).toBe(7);
    expect(lista).toHaveLength(total);
    expect(kpi).toBe(total);
    expect(paginada.total).toBe(total);
  });

  it("cada fila trae su motivo", async () => {
    const { publicaciones: filas } = await listarPublicacionesSinSkuFiltradas(c.empresaAId);
    const motivo = (nombre: string) => filas.find((f) => f.id === ids[nombre])?.motivo;
    expect(motivo("sin sku_ml")).toBe("Sin SKU en Mercado Libre");
    expect(motivo("fuera de maestra")).toBe("SKU NO-ESTA no está en la maestra");
    expect(motivo("variacion sin sku")).toBe("1 variación sin SKU en ML");
    expect(motivo("variacion fuera")).toBe("Variación 1001: SKU VERDE no está en la maestra");
    expect(motivo("padre fuera, variaciones sin sku")).toBe("SKU OTRO no está en la maestra y 1 variación sin SKU en ML");
  });

  it("empresa B no ve las de A ni usa la maestra de A", async () => {
    const deB = await listarPublicacionesSinSku(c.empresaBId);
    expect(deB.map((p) => p.id)).toEqual([ids["B con BASE"]]);
    expect(await contarPublicacionesSinSku(c.empresaBId)).toBe(1);
  });

  it("el aviso «en la maestra pero no enlazadas al inventario» no entra al KPI", async () => {
    // A tiene un SKU vigente: sku_ml en maestra, combo X2, variaciones ok y los dos padres en maestra.
    expect(await contarEnMaestraSinInventario(c.empresaAId)).toBe(9);
    // B no tiene inventario: el aviso no aplica.
    expect(await contarEnMaestraSinInventario(c.empresaBId)).toBe(0);
    expect(await contarPublicacionesSinSku(c.empresaAId)).toBe(7);
  });

  // Cruza el SQL con los dos parsers de TS: el SKU entero como BASE × N
  // sin partir por guion (parsearComboEntero, X2 a X99) y el combo de
  // varias partes (parsearComboMulti).
  it("el patrón de combo en SQL es el mismo que parsearComboEntero y parsearComboMulti", async () => {
    const maestra = new Set(["BASE", "ROJO", "AZUL", "BASE-9"]);
    const casos = [
      "BASEX2", "BASEX3", "BASEX1", "BASEX4", "BASEX9", "BASEX12", "X2", "AGUJA2", "BASE",
      "ROJOX3-AZULX2", "ROJO-AZUL", "ROJO-VERDE", "ROJOX2-VERDEX2", "BASEX25-ROJOX2", "ROJOX2--AZUL",
      "-ROJO", "ROJO-", "BASE-X2", "AZULX2-AZUL", "NO-ESTA", "INV-1",
      // X10-X99 (3-dic-2026): mismo resultado en SQL y en TS.
      // Base con guion: se lee entera (BASE-9 × N), no BASE + 9 × N.
      "BASE-9X2", "BASE-9X25", "BASE-9X100", "BASE-8X25",
      "BASEX10", "BASEX25", "BASEX99", "BASEX100", "BASEX01", "X25", "FULBEN5952X25", "FOOX25-BARX2", "BASEX25-ROJOX12",
    ];
    for (const codigo of casos) {
      const [fila] = (await dbComoEmpresa(c.empresaAId, (tx) =>
        tx.execute(sql`select ${skuEnMaestraSql(c.empresaAId, sql`${codigo}::text`)} as esta`)
      )) as unknown as { esta: boolean }[];
      const simple = parsearComboEntero(codigo);
      const partes = parsearComboMulti(codigo);
      const esperado =
        maestra.has(codigo) || (simple !== null && maestra.has(simple.codigoBase)) || (partes !== null && partes.every((p) => maestra.has(p.codigoBase)));
      expect(fila.esta, codigo).toBe(esperado);
    }
  });
});
