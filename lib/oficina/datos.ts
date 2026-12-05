import { desc, inArray } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { agentesHerramientasLog, consejoSesiones } from "@/db/schema";
import { listarAgentes } from "@/lib/agentes/db";
import { ultimasEjecuciones } from "@/lib/agentes/ejecuciones";
import { estadoDeEjecucion, type EstadoVisible } from "./escena";

// Lo que la Oficina necesita saber de cada agente, ya listo para pintar y
// serializable (el cliente 3D lo recibe como props). Nada de claves: solo si
// la clave es de la empresa o personal.
export type AgenteOficina = {
  id: string;
  nombre: string;
  rol: string;
  area: string;
  proveedor: string;
  modelo: string;
  origenClave: string;
  activo: boolean;
  estado: EstadoVisible;
  descripcion: string | null;
  ultimaEntrega: string | null;
  error: string | null;
  desde: string | null;
  herramientas: { herramienta: string; ok: boolean; ts: string; resumen: string | null }[];
};

export type SesionActiva = { id: string; tema: string; estado: string } | null;

export async function cargarOficina(ahora = new Date()): Promise<{ agentes: AgenteOficina[]; sesionActiva: SesionActiva }> {
  const [agentes, ejecuciones, logs, sesiones] = await Promise.all([
    listarAgentes(),
    ultimasEjecuciones(),
    dbSuperadmin.select().from(agentesHerramientasLog).orderBy(desc(agentesHerramientasLog.creadoTs)).limit(200),
    dbSuperadmin.select().from(consejoSesiones).where(inArray(consejoSesiones.estado, ["abierta", "ronda_1", "ronda_2", "cierre"])).orderBy(desc(consejoSesiones.creadoTs)).limit(1),
  ]);
  const logsPorAgente = new Map<string, typeof logs>();
  for (const l of logs) {
    const lista = logsPorAgente.get(l.agenteId) ?? [];
    if (lista.length < 5) lista.push(l);
    logsPorAgente.set(l.agenteId, lista);
  }
  const salida: AgenteOficina[] = agentes.map((a) => {
    const e = ejecuciones.get(a.id);
    return {
      id: a.id,
      nombre: a.nombre,
      rol: a.rol,
      area: a.area,
      proveedor: a.proveedor,
      modelo: a.modelo,
      origenClave: a.origenClave,
      activo: a.activo,
      estado: estadoDeEjecucion(e, a.activo, ahora),
      descripcion: e?.descripcion ?? null,
      ultimaEntrega: e?.resultadoResumen ?? null,
      error: e?.error ?? null,
      desde: e ? e.inicioTs.toISOString() : null,
      herramientas: (logsPorAgente.get(a.id) ?? []).map((l) => ({ herramienta: l.herramienta, ok: l.ok, ts: l.creadoTs.toISOString(), resumen: l.resultadoResumen })),
    };
  });
  const sesion = sesiones[0];
  return { agentes: salida, sesionActiva: sesion ? { id: sesion.id, tema: sesion.tema, estado: sesion.estado } : null };
}
