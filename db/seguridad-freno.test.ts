import { randomUUID } from "crypto";
import { and, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { dbSuperadmin } from "./superadmin-context";
import { auditoria } from "./schema";
import { crearDosEmpresas, type ContextoDosEmpresas } from "./test-utils/aislamiento";
import { estadoFreno } from "../lib/seguridad/freno";
import { REGLAS_FRENO } from "../lib/seguridad/reglas-freno";

// Freno de seguridad (28-nov) contra Postgres real. Dentro de vitest el
// freno no corre salvo { forzar: true } (lib/seguridad/freno.ts).
async function sembrarAcciones(empresaId: string, usuarioId: string, accion: string, cantidad: number) {
  await dbComoEmpresa(empresaId, (tx) =>
    tx.insert(auditoria).values(
      Array.from({ length: cantidad }, () => ({ id: randomUUID(), empresaId, usuarioId, actorTipo: "persona" as const, accion, entidad: "prueba" }))
    )
  );
}

describe("freno de seguridad (28-nov)", () => {
  let c: ContextoDosEmpresas;
  beforeAll(async () => {
    c = await crearDosEmpresas();
  });

  it("sin forzar, dentro de las pruebas no frena (para no romper las demás suites)", async () => {
    expect(await estadoFreno(c.empresaAId, c.usuarioAId, "rafaga")).toEqual({ frenado: false });
  });

  it("ráfaga: frena al llegar al límite, deja la marca y sigue frenado sin volver a contar", async () => {
    await sembrarAcciones(c.empresaAId, c.usuarioAId, "modificar", REGLAS_FRENO.rafaga.limite - 1);
    expect(await estadoFreno(c.empresaAId, c.usuarioAId, "rafaga", { forzar: true })).toEqual({ frenado: false });
    await sembrarAcciones(c.empresaAId, c.usuarioAId, "modificar", 1);
    expect(await estadoFreno(c.empresaAId, c.usuarioAId, "rafaga", { forzar: true })).toMatchObject({ frenado: true, regla: "rafaga" });
    expect(await estadoFreno(c.empresaAId, c.usuarioAId, "rafaga", { forzar: true })).toMatchObject({ frenado: true });
    const marcas = await dbComoEmpresa(c.empresaAId, (tx) =>
      tx.select({ n: sql<number>`count(*)::int` }).from(auditoria).where(and(eq(auditoria.usuarioId, c.usuarioAId), eq(auditoria.accion, "seguridad.frenado")))
    );
    // Una sola marca: la segunda vez ya estaba frenado.
    expect(Number(marcas[0].n)).toBe(1);
  });

  it("el freno es por empresa y por persona: B y otra empresa no quedan frenados", async () => {
    expect(await estadoFreno(c.empresaBId, c.usuarioBId, "rafaga", { forzar: true })).toEqual({ frenado: false });
  });

  it("precios cuenta solo cambios de precio", async () => {
    await sembrarAcciones(c.empresaBId, c.usuarioBId, "cambiar_titulo_publicacion", 15);
    expect(await estadoFreno(c.empresaBId, c.usuarioBId, "precios", { forzar: true })).toEqual({ frenado: false });
    await sembrarAcciones(c.empresaBId, c.usuarioBId, "cambiar_precio_publicacion", REGLAS_FRENO.precios.limite);
    expect(await estadoFreno(c.empresaBId, c.usuarioBId, "precios", { forzar: true })).toMatchObject({ frenado: true, regla: "precios" });
  });

  it("el superadmin ve la alerta con nombre, correo y rol por su función, pero no lee la auditoría directo", async () => {
    const filas = (await dbSuperadmin.execute(sql`select * from superadmin_alertas_seguridad(200)`)) as unknown as { regla: string; usuario_email: string }[];
    expect(filas.some((f) => f.regla === "rafaga" && typeof f.usuario_email === "string" && f.usuario_email.length > 0)).toBe(true);
    await expect(dbSuperadmin.select().from(auditoria).limit(1)).rejects.toThrow();
  });
});
