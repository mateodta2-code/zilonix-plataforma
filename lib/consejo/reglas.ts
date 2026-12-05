// Consejo Zilonix — reglas puras (sin base ni Next).
export const PREFIJO_FALLO = "⚠ No pudo responder: ";
export const ETIQUETA_RONDA: Record<number, string> = { 0: "Mensaje", 1: "Ronda 1 · cada uno por separado", 2: "Ronda 2 · cuestionan y ajustan", 3: "Cierre del Consejo" };
export const TEMA_MAXIMO = 2000;
export const INACTIVIDAD_MAXIMA_MS = 10 * 60_000;

export type MensajeConsejo = { autorNombre: string; ronda: number; contenido: string; fallo?: boolean };

export function esFallo(contenido: string): boolean {
  return contenido.startsWith(PREFIJO_FALLO);
}

export function mensajeFallo(error: string): string {
  return `${PREFIJO_FALLO}${error.slice(0, 400)}`;
}

export function validarTema(tema: string): string | null {
  const t = tema.trim();
  if (!t) return "Escribe el tema o la pregunta para el Consejo.";
  if (t.length > TEMA_MAXIMO) return `El tema es demasiado largo (máximo ${TEMA_MAXIMO} caracteres).`;
  return null;
}

const bloque = (titulo: string, cuerpo: string) => `### ${titulo}\n${cuerpo}`;

// Memoria + historial + el mensaje actual: lo que ve un agente al empezar la ronda 1.
export function contextoRonda1(args: { tema: string; mensajeActual: string; memoria: string[]; historial: MensajeConsejo[] }): string {
  const partes = [bloque("Tema de la sesión", args.tema)];
  if (args.memoria.length) partes.push(bloque("Memoria del Consejo (decisiones y notas anteriores)", args.memoria.map((m) => `- ${m}`).join("\n")));
  if (args.historial.length) partes.push(bloque("Conversación anterior en esta sesión", args.historial.map((m) => `[${m.autorNombre}] ${m.contenido}`).join("\n\n")));
  partes.push(bloque("Mensaje de los socios ahora", args.mensajeActual));
  return partes.join("\n\n");
}

export const INSTRUCCION_RONDA_1 =
  "RONDA 1. Responde por separado: ninguno de los otros gerentes ve tu respuesta todavía. Da tu postura clara, con datos de tus herramientas si te hacen falta. Máximo 250 palabras, en lista corta.";

export function contextoRonda2(args: { propia: string; otras: { autorNombre: string; contenido: string }[]; extra?: string }): string {
  const otras = args.otras.map((o) => `[${o.autorNombre}]\n${o.contenido}`).join("\n\n");
  return [
    bloque("Tu respuesta de la ronda 1", args.propia),
    bloque("Respuestas de los otros en la ronda 1", otras || "(los demás no pudieron responder)"),
    "RONDA 2. Lee a los otros: cuestiona lo que no te convence, reconoce lo que sí, y ajusta tu postura. Di claramente en qué cambias y en qué no. Máximo 250 palabras.",
    args.extra ?? "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export const INSTRUCCION_PABLO_PARA_DAVID = "Pablo (coordinador técnico) participa en esta sesión: revisa y cuestiona sus propuestas con datos; él debe responder a tus objeciones.";

export const INSTRUCCION_CIERRE = `CIERRE DEL CONSEJO. Redacta el cierre con estos cuatro apartados, en este orden y con estos títulos:
**Acuerdo** — en qué coinciden los gerentes.
**Desacuerdos** — en qué no coinciden y por qué.
**Ruta recomendada** — qué hacer, en orden.
**Tareas propuestas** — una tabla Markdown con las columnas: Tarea | Responsable | Fecha | Terminado cuando.
Sé concreto. No inventes datos. Los socios tienen la última palabra.`;

export function contextoCierre(args: { tema: string; mensajeActual: string; ronda1: MensajeConsejo[]; ronda2: MensajeConsejo[] }): string {
  const lista = (ms: MensajeConsejo[]) => ms.filter((m) => !m.fallo).map((m) => `[${m.autorNombre}]\n${m.contenido}`).join("\n\n") || "(sin respuestas)";
  const fallaron = [...args.ronda1, ...args.ronda2].filter((m) => m.fallo).map((m) => m.autorNombre);
  return [
    bloque("Tema", args.tema),
    bloque("Mensaje de los socios", args.mensajeActual),
    bloque("Ronda 1", lista(args.ronda1)),
    bloque("Ronda 2", lista(args.ronda2)),
    fallaron.length ? `Nota: no pudieron responder en alguna ronda: ${[...new Set(fallaron)].join(", ")}.` : "",
    INSTRUCCION_CIERRE,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// Saca la tabla de «Tareas propuestas» del cierre, para el botón «Copiar tareas».
export function extraerTareas(resumen: string): string | null {
  const lineas = resumen.split("\n");
  const inicio = lineas.findIndex((l) => /tareas propuestas/i.test(l));
  if (inicio < 0) return null;
  const tabla = lineas.slice(inicio + 1).filter((l) => l.trim().startsWith("|"));
  return tabla.length ? tabla.join("\n") : null;
}
