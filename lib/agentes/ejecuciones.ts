import { randomUUID } from "crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { agentesEjecuciones } from "@/db/schema";

// Lo que cada agente está haciendo ahora: alimenta la Oficina. Una ejecución
// abierta (sin fin) por agente a la vez: al abrir una nueva se cierra la anterior.
export type EstadoEjecucion = "trabajando" | "esperando_respuesta" | "en_reunion" | "terminado" | "error";

export async function iniciarEjecucion(agenteId: string, estado: EstadoEjecucion, descripcion: string, sesionId?: string | null): Promise<string> {
  await dbSuperadmin
    .update(agentesEjecuciones)
    .set({ estado: "terminado", finTs: new Date() })
    .where(and(eq(agentesEjecuciones.agenteId, agenteId), isNull(agentesEjecuciones.finTs), inArray(agentesEjecuciones.estado, ["trabajando", "esperando_respuesta", "en_reunion"])));
  const id = randomUUID();
  await dbSuperadmin.insert(agentesEjecuciones).values({ id, agenteId, estado, descripcion: descripcion.slice(0, 300), sesionId: sesionId ?? null });
  return id;
}

export async function terminarEjecucion(id: string, estado: "terminado" | "error", resumen?: string, error?: string): Promise<void> {
  await dbSuperadmin
    .update(agentesEjecuciones)
    .set({ estado, finTs: new Date(), resultadoResumen: resumen?.slice(0, 500) ?? null, error: error?.slice(0, 500) ?? null })
    .where(eq(agentesEjecuciones.id, id));
}

// Última ejecución de cada agente (para la Oficina y la pantalla de agentes).
export async function ultimasEjecuciones(limite = 400) {
  const filas = await dbSuperadmin.select().from(agentesEjecuciones).orderBy(desc(agentesEjecuciones.inicioTs)).limit(limite);
  const porAgente = new Map<string, (typeof filas)[number]>();
  for (const f of filas) if (!porAgente.has(f.agenteId)) porAgente.set(f.agenteId, f);
  return porAgente;
}
