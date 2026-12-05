import { randomUUID } from "crypto";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { agentes, agentesPromptHistorial, auditoria, clavesIa, iaConsumo } from "@/db/schema";
import { inicioMesColombia } from "@/lib/ia/presupuesto";
import { modeloInicial, SEMILLAS } from "./semillas";
import { NOMBRES_DISPONIBLES, NOMBRES_HERRAMIENTAS } from "./catalogo";
import { validarAgente, type AgenteValido, type EntradaAgente } from "./reglas";

// Acceso a datos de los agentes (solo superadmin_user). Los agentes nunca se
// borran: se apagan. Cada cambio de prompt guarda su versión.
export class AgenteInvalidoError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "AgenteInvalidoError";
  }
}

export type Agente = typeof agentes.$inferSelect;
export type AgenteConCosto = Agente & { costoMesUsd: number };

export async function listarAgentes(): Promise<AgenteConCosto[]> {
  const filas = await dbSuperadmin.select().from(agentes).orderBy(agentes.area, agentes.nombre);
  const consumo = await dbSuperadmin
    .select({ agenteId: iaConsumo.agenteId, total: sql<string>`coalesce(sum(${iaConsumo.costoUsd}), 0)` })
    .from(iaConsumo)
    .where(gte(iaConsumo.creadoTs, inicioMesColombia()))
    .groupBy(iaConsumo.agenteId);
  const porAgente = new Map(consumo.map((c) => [c.agenteId, Number(c.total)]));
  return filas.map((a) => ({ ...a, costoMesUsd: porAgente.get(a.id) ?? 0 }));
}

export async function obtenerAgente(id: string): Promise<Agente | null> {
  const [fila] = await dbSuperadmin.select().from(agentes).where(eq(agentes.id, id));
  return fila ?? null;
}

// Una persona solo puede asignar a un agente SUS PROPIAS claves, activas.
async function exigirClavePropia(usuarioId: string, claveIaId: string, proveedor: string) {
  const [clave] = await dbSuperadmin.select().from(clavesIa).where(eq(clavesIa.id, claveIaId));
  if (!clave || clave.usuarioId !== usuarioId) throw new AgenteInvalidoError("Solo puedes asignar claves que tú conectaste.");
  if (!clave.activa) throw new AgenteInvalidoError("Esa clave está apagada. Enciéndela primero.");
  if (clave.proveedor !== proveedor) throw new AgenteInvalidoError("Esa clave es de otro proveedor distinto al del agente.");
}

export function validarEntrada(entrada: EntradaAgente): AgenteValido {
  const v = validarAgente(entrada, NOMBRES_HERRAMIENTAS);
  if (!v.ok) throw new AgenteInvalidoError(v.error);
  const noDisponible = v.agente.herramientas.find((h) => !NOMBRES_DISPONIBLES.includes(h));
  if (noDisponible) throw new AgenteInvalidoError(`La herramienta «${noDisponible}» todavía no está disponible.`);
  return v.agente;
}

function esNombreRepetido(e: unknown): boolean {
  return typeof e === "object" && e !== null && JSON.stringify(e).includes("agentes_nombre_unico");
}

export async function crearAgente(usuarioId: string, entrada: EntradaAgente): Promise<string> {
  const a = validarEntrada(entrada);
  if (a.origenClave === "personal" && a.claveIaId) await exigirClavePropia(usuarioId, a.claveIaId, a.proveedor);
  const id = randomUUID();
  try {
    await dbSuperadmin.transaction(async (tx) => {
      await tx.insert(agentes).values({ id, ...a, creadoPor: usuarioId });
      await tx.insert(agentesPromptHistorial).values({ id: randomUUID(), agenteId: id, promptSistema: a.promptSistema, creadoPor: usuarioId });
      await tx.insert(auditoria).values({ id: randomUUID(), usuarioId, actorTipo: "persona", accion: "crear_agente", entidad: "agente", entidadId: id, detalle: a.nombre });
    });
  } catch (e) {
    if (esNombreRepetido(e)) throw new AgenteInvalidoError("Ya existe un agente con ese nombre.");
    throw e;
  }
  return id;
}

export async function actualizarAgente(usuarioId: string, id: string, entrada: EntradaAgente): Promise<void> {
  const actual = await obtenerAgente(id);
  if (!actual) throw new AgenteInvalidoError("Ese agente ya no existe.");
  const a = validarEntrada(entrada);
  if (a.origenClave === "personal" && a.claveIaId && a.claveIaId !== actual.claveIaId) await exigirClavePropia(usuarioId, a.claveIaId, a.proveedor);
  try {
    await dbSuperadmin.transaction(async (tx) => {
      await tx.update(agentes).set({ ...a, actualizadoTs: new Date() }).where(eq(agentes.id, id));
      if (actual.promptSistema !== a.promptSistema) {
        await tx.insert(agentesPromptHistorial).values({ id: randomUUID(), agenteId: id, promptSistema: a.promptSistema, creadoPor: usuarioId });
      }
      await tx.insert(auditoria).values({
        id: randomUUID(),
        usuarioId,
        actorTipo: "persona",
        accion: a.activo === actual.activo ? "editar_agente" : a.activo ? "encender_agente" : "apagar_agente",
        entidad: "agente",
        entidadId: id,
        detalle: a.nombre,
      });
    });
  } catch (e) {
    if (esNombreRepetido(e)) throw new AgenteInvalidoError("Ya existe un agente con ese nombre.");
    throw e;
  }
}

export async function historialPrompt(agenteId: string) {
  return dbSuperadmin.select().from(agentesPromptHistorial).where(eq(agentesPromptHistorial.agenteId, agenteId)).orderBy(desc(agentesPromptHistorial.creadoTs));
}

export async function restaurarPrompt(usuarioId: string, agenteId: string, historialId: string): Promise<void> {
  const [version] = await dbSuperadmin
    .select()
    .from(agentesPromptHistorial)
    .where(and(eq(agentesPromptHistorial.id, historialId), eq(agentesPromptHistorial.agenteId, agenteId)));
  if (!version) throw new AgenteInvalidoError("Esa versión del prompt ya no existe.");
  await dbSuperadmin.transaction(async (tx) => {
    await tx.update(agentes).set({ promptSistema: version.promptSistema, actualizadoTs: new Date() }).where(eq(agentes.id, agenteId));
    await tx.insert(agentesPromptHistorial).values({ id: randomUUID(), agenteId, promptSistema: version.promptSistema, creadoPor: usuarioId });
    await tx.insert(auditoria).values({ id: randomUUID(), usuarioId, actorTipo: "persona", accion: "restaurar_prompt_agente", entidad: "agente", entidadId: agenteId, detalle: historialId });
  });
}

// Crea los agentes semilla que falten (por nombre, sin distinguir mayúsculas).
// Idempotente: nunca modifica uno que ya existe. Devuelve los nombres creados.
export async function sembrarAgentes(usuarioId: string): Promise<string[]> {
  const existentes = new Set((await dbSuperadmin.select({ nombre: agentes.nombre }).from(agentes)).map((a) => a.nombre.toLowerCase()));
  const creados: string[] = [];
  for (const s of SEMILLAS) {
    if (existentes.has(s.nombre.toLowerCase())) continue;
    await crearAgente(usuarioId, {
      nombre: s.nombre,
      rol: s.rol,
      area: s.area,
      proveedor: s.proveedor,
      modelo: modeloInicial(s.proveedor),
      promptSistema: s.promptSistema,
      herramientas: s.herramientas,
      permisos: "lectura",
      activo: true,
      origenClave: "empresa",
      claveIaId: null,
    });
    creados.push(s.nombre);
  }
  return creados;
}
