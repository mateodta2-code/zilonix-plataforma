import { randomUUID } from "crypto";
import { asc, desc, eq, isNull } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { agentes, agentesEjecuciones, agentesMemoria, auditoria, consejoMensajes, consejoSesiones, usuarios } from "@/db/schema";
import { iniciarEjecucion, terminarEjecucion } from "@/lib/agentes/ejecuciones";
import { conversar } from "@/lib/agentes/ejecutar";
import { correrConsejo, type Participante } from "./nucleo";
import { esFallo, INACTIVIDAD_MAXIMA_MS, validarTema, type MensajeConsejo } from "./reglas";

// Orquestador del Consejo Zilonix (spec §8): conecta el núcleo (nucleo.ts) con
// la base. Una sesión corre en segundo plano en el servidor (Railway es un
// proceso Node vivo): la pantalla consulta el estado cada pocos segundos.
export class SesionConsejoError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "SesionConsejoError";
  }
}

const EN_CURSO = ["ronda_1", "ronda_2", "cierre"] as const;

export function nombreAgenteCierre(env: Record<string, string | undefined> = process.env): string {
  return (env.CONSEJO_AGENTE_CIERRE || "Stivenson").toLowerCase();
}

// Crea la sesión con el primer mensaje de los socios y arranca el debate sin esperarlo.
export async function abrirSesion(usuarioId: string, tema: string, invitados: string[] = []): Promise<string> {
  const error = validarTema(tema);
  if (error) throw new SesionConsejoError(error);
  const id = randomUUID();
  await dbSuperadmin.transaction(async (tx) => {
    await tx.insert(consejoSesiones).values({ id, tema: tema.trim(), creadoPor: usuarioId });
    await tx.insert(consejoMensajes).values({ id: randomUUID(), sesionId: id, autorTipo: "humano", usuarioId, ronda: 0, contenido: tema.trim() });
    await tx.insert(auditoria).values({ id: randomUUID(), usuarioId, actorTipo: "persona", accion: "abrir_sesion_consejo", entidad: "consejo_sesion", entidadId: id, detalle: tema.trim().slice(0, 200) });
  });
  arrancar(id, tema.trim(), invitados);
  return id;
}

// Un mensaje nuevo de los socios en una sesión existente: otro ciclo completo.
export async function enviarMensaje(usuarioId: string, sesionId: string, texto: string, invitados: string[] = []): Promise<void> {
  const error = validarTema(texto);
  if (error) throw new SesionConsejoError(error);
  const [sesion] = await dbSuperadmin.select().from(consejoSesiones).where(eq(consejoSesiones.id, sesionId));
  if (!sesion) throw new SesionConsejoError("Esa sesión ya no existe.");
  await exigirLibre(sesion.id, sesion.estado);
  await dbSuperadmin.insert(consejoMensajes).values({ id: randomUUID(), sesionId, autorTipo: "humano", usuarioId, ronda: 0, contenido: texto.trim() });
  arrancar(sesionId, texto.trim(), invitados);
}

async function exigirLibre(sesionId: string, estado: string) {
  if (!(EN_CURSO as readonly string[]).includes(estado)) return;
  const [ultimo] = await dbSuperadmin.select({ ts: consejoMensajes.creadoTs }).from(consejoMensajes).where(eq(consejoMensajes.sesionId, sesionId)).orderBy(desc(consejoMensajes.creadoTs)).limit(1);
  // Si lleva mucho sin actividad se asume que el servidor se reinició a medias y se deja reintentar.
  if (ultimo && Date.now() - ultimo.ts.getTime() < INACTIVIDAD_MAXIMA_MS) throw new SesionConsejoError("El Consejo todavía está debatiendo. Espera a que cierre.");
}

function arrancar(sesionId: string, mensajeActual: string, invitados: string[]) {
  void ejecutarCiclo(sesionId, mensajeActual, invitados).catch(async (e) => {
    console.error("[consejo] la sesión falló:", e instanceof Error ? e.message : e);
    await dbSuperadmin.update(consejoSesiones).set({ estado: "error" }).where(eq(consejoSesiones.id, sesionId)).catch(() => undefined);
  });
}

async function ejecutarCiclo(sesionId: string, mensajeActual: string, invitados: string[]) {
  const [sesion] = await dbSuperadmin.select().from(consejoSesiones).where(eq(consejoSesiones.id, sesionId));
  if (!sesion) return;

  const mensajes = await dbSuperadmin
    .select({ m: consejoMensajes, agenteNombre: agentes.nombre, usuarioNombre: usuarios.nombre })
    .from(consejoMensajes)
    .leftJoin(agentes, eq(agentes.id, consejoMensajes.agenteId))
    .leftJoin(usuarios, eq(usuarios.id, consejoMensajes.usuarioId))
    .where(eq(consejoMensajes.sesionId, sesionId))
    .orderBy(asc(consejoMensajes.creadoTs));

  // Participantes: el Consejo + los invitados + quienes ya hablaron en esta sesión.
  const yaHablaron = mensajes.map((x) => x.m.agenteId).filter((x): x is string => !!x);
  const filas = await dbSuperadmin.select().from(agentes).where(eq(agentes.activo, true));
  const elegidos = filas.filter((a) => a.area === "consejo" || invitados.includes(a.id) || yaHablaron.includes(a.id));
  const participantes: Participante[] = elegidos.map((a) => ({ id: a.id, nombre: a.nombre }));
  const porId = new Map(elegidos.map((a) => [a.id, a]));
  const cierre = elegidos.find((a) => a.nombre.toLowerCase() === nombreAgenteCierre());

  // Lo que ya se dijo antes de este mensaje (sus cierres y los mensajes de los socios).
  const ultimoHumano = [...mensajes].reverse().find((x) => x.m.ronda === 0);
  const historial: MensajeConsejo[] = mensajes
    .filter((x) => (x.m.ronda === 0 || x.m.ronda === 3) && x !== ultimoHumano && !esFallo(x.m.contenido))
    .map((x) => ({ autorNombre: x.agenteNombre ?? x.usuarioNombre ?? "Socio", ronda: x.m.ronda, contenido: x.m.contenido }));
  const memoria = (await dbSuperadmin.select().from(agentesMemoria).where(isNull(agentesMemoria.agenteId)).orderBy(desc(agentesMemoria.creadoTs)).limit(8)).map((m) => m.contenido);

  // Paso 1 del spec: los agentes del consejo pasan a «en reunión» (la Oficina los manda a la sala).
  const ejecuciones = new Map<string, string>();
  for (const p of participantes) ejecuciones.set(p.id, await iniciarEjecucion(p.id, "en_reunion", "Consejo · abriendo la sesión", sesionId));

  await dbSuperadmin.update(consejoSesiones).set({ estado: "ronda_1" }).where(eq(consejoSesiones.id, sesionId));

  const resultado = await correrConsejo({
    participantes,
    cierrePreferidoId: cierre?.id ?? null,
    tema: sesion.tema,
    mensajeActual,
    memoria,
    historial,
    deps: {
      async conversar(p, contexto, instruccion, ronda) {
        const a = porId.get(p.id)!;
        const r = await conversar({
          agente: { id: a.id, nombre: a.nombre, proveedor: a.proveedor as "anthropic" | "xai" | "openai", modelo: a.modelo, origenClave: a.origenClave, claveIaId: a.claveIaId, promptSistema: a.promptSistema, herramientas: a.herramientas },
          mensajes: [{ rol: "user", contenido: contexto }],
          instruccion: ronda === 3 ? undefined : instruccion || undefined,
          contexto: "consejo",
          sesionId,
        });
        return { texto: r.texto, tokensEntrada: r.tokensEntrada, tokensSalida: r.tokensSalida, costoUsd: r.costoUsd };
      },
      async guardarMensaje(m) {
        await dbSuperadmin.insert(consejoMensajes).values({
          id: randomUUID(),
          sesionId,
          autorTipo: "agente",
          agenteId: m.agenteId,
          ronda: m.ronda,
          contenido: m.contenido,
          tokensEntrada: m.tokensEntrada ?? null,
          tokensSalida: m.tokensSalida ?? null,
          costoUsd: m.costoUsd !== undefined ? m.costoUsd.toFixed(6) : null,
        });
      },
      async cambiarEstado(estado) {
        await dbSuperadmin.update(consejoSesiones).set({ estado }).where(eq(consejoSesiones.id, sesionId));
      },
      async trabajando(p, descripcion) {
        const id = ejecuciones.get(p.id);
        if (id) await dbSuperadmin.update(agentesEjecuciones).set({ descripcion }).where(eq(agentesEjecuciones.id, id));
      },
    },
  });

  if (resultado.resumen) {
    await dbSuperadmin.update(consejoSesiones).set({ estado: "cerrada", resumenFinal: resultado.resumen }).where(eq(consejoSesiones.id, sesionId));
    await dbSuperadmin.insert(agentesMemoria).values({ id: randomUUID(), agenteId: null, contenido: `${sesion.tema.slice(0, 200)} → ${resultado.resumen.slice(0, 1500)}`, fuente: `sesion:${sesionId}` });
  } else {
    await dbSuperadmin.update(consejoSesiones).set({ estado: "error" }).where(eq(consejoSesiones.id, sesionId));
  }
  for (const p of participantes) {
    const fallo = resultado.fallaron.includes(p.nombre);
    await terminarEjecucion(ejecuciones.get(p.id)!, fallo ? "error" : "terminado", fallo ? undefined : "Participó en el Consejo", fallo ? resultado.error ?? "No pudo responder en el Consejo" : undefined);
  }
}

