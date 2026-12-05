import { contextoCierre, contextoRonda1, contextoRonda2, INSTRUCCION_PABLO_PARA_DAVID, INSTRUCCION_RONDA_1, mensajeFallo, type MensajeConsejo } from "./reglas";

// Núcleo del orquestador (spec §8): ronda 1 en paralelo y sin verse, ronda 2
// con las respuestas de los otros, cierre. Sin base ni red: todo lo externo
// entra por `deps`, así se prueba con datos falsos. Si una IA falla, la sesión
// sigue con las otras y queda marcado cuál falló.
export type Participante = { id: string; nombre: string };

export type Deps = {
  conversar(agente: Participante, contexto: string, instruccion: string, ronda: 1 | 2 | 3): Promise<{ texto: string; tokensEntrada: number; tokensSalida: number; costoUsd: number }>;
  guardarMensaje(m: { agenteId: string; ronda: 1 | 2 | 3; contenido: string; tokensEntrada?: number; tokensSalida?: number; costoUsd?: number }): Promise<void>;
  cambiarEstado(estado: "ronda_1" | "ronda_2" | "cierre"): Promise<void>;
  // Lo que ve la Oficina de cada agente.
  trabajando(agente: Participante, descripcion: string): Promise<void>;
};

export type ResultadoConsejo = { resumen: string | null; fallaron: string[]; error: string | null };

const mensajeError = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function rondaEnParalelo(participantes: Participante[], deps: Deps, ronda: 1 | 2, contextoDe: (p: Participante) => string, instruccionDe: (p: Participante) => string) {
  const respuestas = await Promise.allSettled(
    participantes.map(async (p) => {
      await deps.trabajando(p, `Consejo · ronda ${ronda}`);
      return deps.conversar(p, contextoDe(p), instruccionDe(p), ronda);
    })
  );
  const salida: (MensajeConsejo & { agenteId: string })[] = [];
  for (let i = 0; i < participantes.length; i++) {
    const p = participantes[i];
    const r = respuestas[i];
    if (r.status === "fulfilled") {
      await deps.guardarMensaje({ agenteId: p.id, ronda, contenido: r.value.texto, tokensEntrada: r.value.tokensEntrada, tokensSalida: r.value.tokensSalida, costoUsd: r.value.costoUsd });
      salida.push({ agenteId: p.id, autorNombre: p.nombre, ronda, contenido: r.value.texto });
    } else {
      const contenido = mensajeFallo(mensajeError(r.reason));
      await deps.guardarMensaje({ agenteId: p.id, ronda, contenido });
      salida.push({ agenteId: p.id, autorNombre: p.nombre, ronda, contenido, fallo: true });
    }
  }
  return salida;
}

export async function correrConsejo(args: {
  participantes: Participante[];
  cierrePreferidoId: string | null;
  tema: string;
  mensajeActual: string;
  memoria: string[];
  historial: MensajeConsejo[];
  deps: Deps;
}): Promise<ResultadoConsejo> {
  const { participantes, deps } = args;
  if (!participantes.length) return { resumen: null, fallaron: [], error: "No hay ningún agente activo en el Consejo. Crea los agentes semilla en /superadmin/agentes." };

  // Ronda 1
  await deps.cambiarEstado("ronda_1");
  const ronda1 = await rondaEnParalelo(
    participantes,
    deps,
    1,
    () => contextoRonda1({ tema: args.tema, mensajeActual: args.mensajeActual, memoria: args.memoria, historial: args.historial }),
    () => INSTRUCCION_RONDA_1
  );
  const vivos = participantes.filter((p) => ronda1.some((m) => m.agenteId === p.id && !m.fallo));
  const fallaron = new Set(ronda1.filter((m) => m.fallo).map((m) => m.autorNombre));
  if (!vivos.length) {
    return { resumen: null, fallaron: [...fallaron], error: `Ningún agente pudo responder. ${ronda1[0]?.contenido ?? ""}`.trim() };
  }

  // Ronda 2: cada uno ve a los otros.
  await deps.cambiarEstado("ronda_2");
  const hayPablo = vivos.some((p) => p.nombre.toLowerCase() === "pablo");
  const ronda2 = await rondaEnParalelo(
    vivos,
    deps,
    2,
    (p) =>
      contextoRonda2({
        propia: ronda1.find((m) => m.agenteId === p.id)?.contenido ?? "",
        otras: ronda1.filter((m) => m.agenteId !== p.id && !m.fallo).map((m) => ({ autorNombre: m.autorNombre, contenido: m.contenido })),
        extra: hayPablo && p.nombre.toLowerCase() === "david" ? INSTRUCCION_PABLO_PARA_DAVID : undefined,
      }),
    () => ""
  );
  for (const m of ronda2) if (m.fallo) fallaron.add(m.autorNombre);

  // Cierre: el agente preferido (por defecto Stivenson); si falla, el siguiente que siga vivo.
  await deps.cambiarEstado("cierre");
  const contextoDelCierre = contextoCierre({ tema: args.tema, mensajeActual: args.mensajeActual, ronda1, ronda2 });
  const orden = [...vivos].sort((a, b) => (a.id === args.cierrePreferidoId ? -1 : b.id === args.cierrePreferidoId ? 1 : 0));
  let resumen: string | null = null;
  for (const cierre of orden) {
    try {
      await deps.trabajando(cierre, "Consejo · redactando el cierre");
      const r = await deps.conversar(cierre, contextoDelCierre, "", 3);
      await deps.guardarMensaje({ agenteId: cierre.id, ronda: 3, contenido: r.texto, tokensEntrada: r.tokensEntrada, tokensSalida: r.tokensSalida, costoUsd: r.costoUsd });
      resumen = r.texto;
      break;
    } catch (e) {
      fallaron.add(cierre.nombre);
      await deps.guardarMensaje({ agenteId: cierre.id, ronda: 3, contenido: mensajeFallo(mensajeError(e)) });
    }
  }
  return { resumen, fallaron: [...fallaron], error: resumen ? null : "Nadie pudo redactar el cierre." };
}
