import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "./index";
import { dbSuperadmin } from "./superadmin-context";
import { agentes, clavesIa, iaConsumo, iaPrecios, usuarios } from "./schema";
import { descifrarClaveIa, cifrarClaveIa } from "../lib/cifrado";

// Claves de IA, precios y consumo (5-dic, migración 0082) — contra Postgres
// real: solo el superadmin las toca; app_user no ve nada; las claves nunca se
// editan ni se borran (solo `activa` y `ultimo_uso`); el consumo solo se agrega.
describe("claves_ia, ia_precios, ia_consumo (RLS, migración 0082)", () => {
  const sufijo = randomUUID().slice(0, 8);
  const usuarioId = randomUUID();
  let claveId: string;
  let agenteId: string;

  beforeAll(async () => {
    process.env.CLAVES_IA_CIFRADO_V1 ??= Buffer.alloc(32, 7).toString("base64");
    await db.insert(usuarios).values({ id: usuarioId, email: `claves-${sufijo}@zilonix.test`, nombre: "Dueña de clave", esSuperadmin: true });
    [{ id: claveId }] = await dbSuperadmin
      .insert(clavesIa)
      .values({ usuarioId, proveedor: "anthropic", alias: `Mi clave ${sufijo}`, claveCifrada: cifrarClaveIa("sk-ant-prueba-1234567890"), ultimos4: "7890" })
      .returning({ id: clavesIa.id });
    [{ id: agenteId }] = await dbSuperadmin
      .insert(agentes)
      .values({ nombre: `Agente clave ${sufijo}`, rol: "x", area: "consejo", proveedor: "anthropic", modelo: "m", promptSistema: "p", origenClave: "personal", claveIaId: claveId })
      .returning({ id: agentes.id });
  });

  it("la clave se guarda cifrada y se puede descifrar solo con la llave del servidor", async () => {
    const [fila] = await dbSuperadmin.select().from(clavesIa).where(eq(clavesIa.id, claveId));
    expect(JSON.stringify(fila.claveCifrada)).not.toContain("sk-ant-prueba");
    expect(descifrarClaveIa(fila.claveCifrada)).toBe("sk-ant-prueba-1234567890");
  });

  it("de una clave solo se puede cambiar activa y ultimo_uso; no se edita la clave ni se borra", async () => {
    await dbSuperadmin.update(clavesIa).set({ activa: false, ultimoUso: new Date() }).where(eq(clavesIa.id, claveId));
    await expect(dbSuperadmin.update(clavesIa).set({ alias: "otro" }).where(eq(clavesIa.id, claveId))).rejects.toThrow();
    await expect(dbSuperadmin.update(clavesIa).set({ claveCifrada: cifrarClaveIa("otra-clave-distinta-0000") }).where(eq(clavesIa.id, claveId))).rejects.toThrow();
    await expect(dbSuperadmin.update(clavesIa).set({ usuarioId: randomUUID() }).where(eq(clavesIa.id, claveId))).rejects.toThrow();
    await expect(dbSuperadmin.delete(clavesIa).where(eq(clavesIa.id, claveId))).rejects.toThrow();
  });

  it("la base rechaza un proveedor inválido o un alias vacío", async () => {
    const base = { usuarioId, claveCifrada: cifrarClaveIa("sk-ant-prueba-1234567890"), ultimos4: "7890" };
    await expect(dbSuperadmin.insert(clavesIa).values({ ...base, proveedor: "otro", alias: "x" })).rejects.toThrow();
    await expect(dbSuperadmin.insert(clavesIa).values({ ...base, proveedor: "openai", alias: "  " })).rejects.toThrow();
  });

  it("un agente con clave personal exige la clave y una de empresa no puede traerla", async () => {
    await expect(dbSuperadmin.update(agentes).set({ claveIaId: null }).where(eq(agentes.id, agenteId))).rejects.toThrow();
    await expect(dbSuperadmin.update(agentes).set({ origenClave: "empresa" }).where(eq(agentes.id, agenteId))).rejects.toThrow();
    await dbSuperadmin.update(agentes).set({ origenClave: "empresa", claveIaId: null }).where(eq(agentes.id, agenteId));
  });

  it("los precios se crean y se actualizan (no se repiten por proveedor y modelo), nunca se borran", async () => {
    const modelo = `modelo-${sufijo}`;
    await dbSuperadmin.insert(iaPrecios).values({ proveedor: "openai", modelo, usdEntradaMillon: "2.5000", usdSalidaMillon: "10.0000" });
    await expect(dbSuperadmin.insert(iaPrecios).values({ proveedor: "openai", modelo, usdEntradaMillon: "1", usdSalidaMillon: "1" })).rejects.toThrow();
    await dbSuperadmin.update(iaPrecios).set({ usdEntradaMillon: "3.0000" }).where(eq(iaPrecios.modelo, modelo));
    await expect(dbSuperadmin.insert(iaPrecios).values({ proveedor: "xai", modelo: `neg-${sufijo}`, usdEntradaMillon: "-1", usdSalidaMillon: "1" })).rejects.toThrow();
    await expect(dbSuperadmin.delete(iaPrecios).where(eq(iaPrecios.modelo, modelo))).rejects.toThrow();
  });

  it("el consumo solo se agrega: no se edita ni se borra, y rechaza valores inválidos", async () => {
    const [c] = await dbSuperadmin
      .insert(iaConsumo)
      .values({ agenteId, claveIaId: claveId, origen: "personal", proveedor: "anthropic", modelo: "m", contexto: "prueba", tokensEntrada: 10, tokensSalida: 5, costoUsd: "0.000100" })
      .returning({ id: iaConsumo.id });
    await expect(dbSuperadmin.update(iaConsumo).set({ costoUsd: "0" }).where(eq(iaConsumo.id, c.id))).rejects.toThrow();
    await expect(dbSuperadmin.delete(iaConsumo).where(eq(iaConsumo.id, c.id))).rejects.toThrow();
    const base = { agenteId, proveedor: "anthropic", modelo: "m", tokensEntrada: 1, tokensSalida: 1 };
    await expect(dbSuperadmin.insert(iaConsumo).values({ ...base, origen: "otro", contexto: "prueba" })).rejects.toThrow();
    await expect(dbSuperadmin.insert(iaConsumo).values({ ...base, origen: "empresa", contexto: "inventado" })).rejects.toThrow();
    await expect(dbSuperadmin.insert(iaConsumo).values({ ...base, origen: "empresa", contexto: "prueba", costoUsd: "-1" })).rejects.toThrow();
  });

  it("app_user (clientes) no ve ni toca claves, precios ni consumo", async () => {
    for (const t of [clavesIa, iaPrecios, iaConsumo]) await expect(db.select().from(t).limit(1)).rejects.toThrow();
    await expect(db.insert(clavesIa).values({ usuarioId, proveedor: "xai", alias: "colada", claveCifrada: cifrarClaveIa("x".repeat(24)), ultimos4: "xxxx" })).rejects.toThrow();
  });
});
