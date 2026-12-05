import { enmascararSecretos } from "./filtroSecretos";

// Convierte un error inesperado al guardar una clave en una frase corta y
// segura para mostrar en pantalla. Sin esto, Next.js solo enseña «Application
// error» y nadie sabe qué falló. Nunca incluye la consulta SQL ni sus
// parámetros (drizzle los mete en el mensaje); sí el código y el mensaje del
// error de Postgres (p. ej. «permission denied for table …») y los errores de
// configuración de las claves de cifrado, que son del servidor y no secretos.
export function describirErrorInesperado(e: unknown): string {
  if (!(e instanceof Error)) return "Error desconocido.";
  if (e.name === "ClaveCifradoError") return enmascararSecretos(e.message).slice(0, 220);
  const causa = (e as Error & { cause?: unknown }).cause;
  if (causa instanceof Error) {
    const codigo = (causa as Error & { code?: string }).code;
    return enmascararSecretos(`${codigo ? `${codigo}: ` : ""}${causa.message}`).slice(0, 220);
  }
  const sinConsulta = e.message.split(/\bparams:/i)[0].split(/\bFailed query:/i)[0].trim();
  return enmascararSecretos(`${e.name}${sinConsulta ? `: ${sinConsulta}` : ""}`).slice(0, 220);
}
