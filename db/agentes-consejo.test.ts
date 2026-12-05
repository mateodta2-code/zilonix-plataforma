import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "./index";
import { dbSuperadmin } from "./superadmin-context";
import {
  agentes,
  agentesEjecuciones,
  agentesHerramientasLog,
  agentesMemoria,
  agentesPromptHistorial,
  consejoMensajes,
  consejoSesiones,
} from "./schema";

// Consejo Zilonix (5-dic, migración 0081) — contra Postgres real: las siete
// tablas son SOLO del superadmin. Los clientes (app_user) no leen ni
// escriben nada; el superadmin nunca borra; el historial, el log, los
// mensajes y la memoria no se editan.
describe("agentes y consejo (RLS, migración 0081)", () => {
  const sufijo = randomUUID().slice(0, 8);
  const agenteBase = {
    nombre: `Agente prueba ${sufijo}`,
    rol: "Prueba",
    area: "consejo",
    proveedor: "anthropic",
    modelo: "modelo-de-prueba",
    promptSistema: "Eres un agente de prueba.",
  };

  async function crearAgente(extra: Partial<typeof agenteBase> & Record<string, unknown> = {}) {
    const [a] = await dbSuperadmin
      .insert(agentes)
      .values({ ...agenteBase, nombre: `Agente ${randomUUID().slice(0, 8)}`, ...extra })
      .returning();
    return a;
  }

  it("el superadmin crea un agente con valores por defecto seguros (solo lectura, activo, clave de la empresa)", async () => {
    const a = await crearAgente();
    expect(a.permisos).toBe("lectura");
    expect(a.activo).toBe(true);
    expect(a.origenClave).toBe("empresa");
    expect(a.herramientas).toEqual([]);
  });

  it("el superadmin apaga un agente, pero no lo borra", async () => {
    const a = await crearAgente();
    await dbSuperadmin.update(agentes).set({ activo: false }).where(eq(agentes.id, a.id));
    const [despues] = await dbSuperadmin.select().from(agentes).where(eq(agentes.id, a.id));
    expect(despues.activo).toBe(false);
    await expect(dbSuperadmin.delete(agentes).where(eq(agentes.id, a.id))).rejects.toThrow();
  });

  it("la base rechaza valores inválidos aunque se salte la lib", async () => {
    await expect(crearAgente({ proveedor: "otro" })).rejects.toThrow();
    await expect(crearAgente({ area: "marte" })).rejects.toThrow();
    await expect(crearAgente({ permisos: "todo" })).rejects.toThrow();
    await expect(crearAgente({ nombre: "   " })).rejects.toThrow();
    // Clave personal sin clave asignada, o clave asignada siendo de la empresa.
    await expect(crearAgente({ origenClave: "personal" })).rejects.toThrow();
    await expect(crearAgente({ claveIaId: randomUUID() })).rejects.toThrow();
  });

  it("el nombre del agente es único sin importar mayúsculas", async () => {
    const nombre = `Unico ${sufijo}`;
    await crearAgente({ nombre });
    await expect(crearAgente({ nombre: nombre.toUpperCase() })).rejects.toThrow();
  });

  it("el historial de prompts, el log de herramientas y la memoria solo se agregan", async () => {
    const a = await crearAgente();
    const [h] = await dbSuperadmin.insert(agentesPromptHistorial).values({ agenteId: a.id, promptSistema: "v1" }).returning();
    const [l] = await dbSuperadmin
      .insert(agentesHerramientasLog)
      .values({ agenteId: a.id, herramienta: "ver_equipo", parametros: {}, resultadoResumen: "ok", ok: true })
      .returning();
    const [m] = await dbSuperadmin.insert(agentesMemoria).values({ agenteId: null, contenido: "memoria compartida", fuente: "manual" }).returning();

    await expect(dbSuperadmin.update(agentesPromptHistorial).set({ promptSistema: "x" }).where(eq(agentesPromptHistorial.id, h.id))).rejects.toThrow();
    await expect(dbSuperadmin.delete(agentesPromptHistorial).where(eq(agentesPromptHistorial.id, h.id))).rejects.toThrow();
    await expect(dbSuperadmin.update(agentesHerramientasLog).set({ ok: false }).where(eq(agentesHerramientasLog.id, l.id))).rejects.toThrow();
    await expect(dbSuperadmin.delete(agentesHerramientasLog).where(eq(agentesHerramientasLog.id, l.id))).rejects.toThrow();
    await expect(dbSuperadmin.update(agentesMemoria).set({ contenido: "x" }).where(eq(agentesMemoria.id, m.id))).rejects.toThrow();
    await expect(dbSuperadmin.delete(agentesMemoria).where(eq(agentesMemoria.id, m.id))).rejects.toThrow();
  });

  it("una sesión del consejo con mensajes humano y de agente; los mensajes no se editan ni se borran", async () => {
    const a = await crearAgente();
    const [s] = await dbSuperadmin.insert(consejoSesiones).values({ tema: `Tema ${sufijo}` }).returning();
    expect(s.estado).toBe("abierta");
    await dbSuperadmin.update(consejoSesiones).set({ estado: "ronda_1" }).where(eq(consejoSesiones.id, s.id));

    const [humano] = await dbSuperadmin
      .insert(consejoMensajes)
      .values({ sesionId: s.id, autorTipo: "humano", ronda: 0, contenido: "¿Qué hacemos?" })
      .returning();
    await dbSuperadmin.insert(consejoMensajes).values({
      sesionId: s.id,
      autorTipo: "agente",
      agenteId: a.id,
      ronda: 1,
      contenido: "Propongo X",
      tokensEntrada: 100,
      tokensSalida: 50,
      costoUsd: "0.001200",
    });

    await expect(dbSuperadmin.update(consejoMensajes).set({ contenido: "x" }).where(eq(consejoMensajes.id, humano.id))).rejects.toThrow();
    await expect(dbSuperadmin.delete(consejoMensajes).where(eq(consejoMensajes.id, humano.id))).rejects.toThrow();
    await expect(dbSuperadmin.delete(consejoSesiones).where(eq(consejoSesiones.id, s.id))).rejects.toThrow();

    // Un mensaje de agente sin agente, o de humano con agente, o ronda 9: la base los rechaza.
    await expect(dbSuperadmin.insert(consejoMensajes).values({ sesionId: s.id, autorTipo: "agente", ronda: 1, contenido: "x" })).rejects.toThrow();
    await expect(dbSuperadmin.insert(consejoMensajes).values({ sesionId: s.id, autorTipo: "humano", agenteId: a.id, ronda: 0, contenido: "x" })).rejects.toThrow();
    await expect(dbSuperadmin.insert(consejoMensajes).values({ sesionId: s.id, autorTipo: "humano", ronda: 9, contenido: "x" })).rejects.toThrow();
    await expect(dbSuperadmin.update(consejoSesiones).set({ estado: "inventado" }).where(eq(consejoSesiones.id, s.id))).rejects.toThrow();
  });

  it("las ejecuciones (Oficina) se crean y se actualizan, pero no se borran", async () => {
    const a = await crearAgente();
    const [e] = await dbSuperadmin.insert(agentesEjecuciones).values({ agenteId: a.id, estado: "trabajando", descripcion: "Revisando" }).returning();
    await dbSuperadmin.update(agentesEjecuciones).set({ estado: "terminado", finTs: new Date() }).where(eq(agentesEjecuciones.id, e.id));
    await expect(dbSuperadmin.delete(agentesEjecuciones).where(eq(agentesEjecuciones.id, e.id))).rejects.toThrow();
    await expect(dbSuperadmin.insert(agentesEjecuciones).values({ agenteId: a.id, estado: "inventado", descripcion: "x" })).rejects.toThrow();
  });

  it("app_user (clientes) no lee ni escribe ninguna de las siete tablas", async () => {
    const a = await crearAgente();
    const tablas = [agentes, agentesPromptHistorial, consejoSesiones, consejoMensajes, agentesEjecuciones, agentesHerramientasLog, agentesMemoria];
    for (const t of tablas) {
      await expect(db.select().from(t).limit(1)).rejects.toThrow();
    }
    await expect(db.insert(agentes).values({ ...agenteBase, nombre: `Colado ${sufijo}` })).rejects.toThrow();
    await expect(db.update(agentes).set({ activo: false }).where(eq(agentes.id, a.id))).rejects.toThrow();
    await expect(db.delete(agentes).where(eq(agentes.id, a.id))).rejects.toThrow();
  });
});
