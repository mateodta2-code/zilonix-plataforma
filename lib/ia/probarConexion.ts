import { obtenerConexionIAConClavePorId } from "./conexion";
import { ErrorProveedorIA, llamarIA } from "./proveedores";

export type ResultadoProbarIA = { ok: true } | { ok: false; error: string };

export const ERRORES_PROBAR_IA = {
  llave: "La llave no es válida o no tiene permiso.",
  modelo: "El modelo no existe para esta cuenta.",
  solicitud: "El proveedor rechazó la solicitud: revisa el nombre del modelo.",
  cuota: "Tu cuenta no tiene cuota o saldo para este modelo: activa la facturación en el proveedor o elige otro modelo.",
  saturado: "El proveedor está saturado o con fallas: intenta de nuevo en unos minutos.",
  tiempo: "La IA no respondió a tiempo.",
  noEncontrada: "No se encontró esa conexión.",
  generico: "No se pudo probar la conexión.",
} as const;

// El nombre del modelo lo escribe la empresa: al log va solo con
// caracteres seguros y cortado.
function modeloParaLog(modelo: string): string {
  return modelo.replace(/[^a-zA-Z0-9._:/-]/g, "").slice(0, 60);
}

// Una llamada mínima con ESA conexión. Mensajes FIJOS: nunca el texto
// crudo del proveedor ni la key.
//
// 30-nov: Mateo probó Gemini con gemini-3.8-flash y salía «No se pudo
// probar la conexión» sin pista; con gemini-3.5-flash-lite y la MISMA llave
// funcionó. Google respondía 429 (cuenta sin cuota para ese modelo, típico
// de una llave sin facturación) y ese código caía en el genérico. Ahora 402/
// 429 y 5xx dicen el motivo, y el log guarda proveedor, modelo y estado
// (nunca la llave) para diagnosticar sin adivinar.
export async function probarConexionIA(empresaId: string, id: string): Promise<ResultadoProbarIA> {
  const conexion = await obtenerConexionIAConClavePorId(empresaId, id);
  if (!conexion) return { ok: false, error: ERRORES_PROBAR_IA.noEncontrada };
  try {
    await llamarIA(conexion, "Responde solo: ok", { maxTokens: 16 });
    return { ok: true };
  } catch (error) {
    const estado = error instanceof ErrorProveedorIA ? Number(/\((\d{3})\)/.exec(error.message)?.[1]) : NaN;
    console.warn(
      `[ia] Probar conexión falló: proveedor=${conexion.proveedor} modelo=${modeloParaLog(conexion.modelo)} estado=${Number.isFinite(estado) ? estado : "sin estado"} (${error instanceof Error ? error.name : "desconocido"})`,
    );
    if (error instanceof ErrorProveedorIA) {
      if (estado === 401 || estado === 403) return { ok: false, error: ERRORES_PROBAR_IA.llave };
      if (estado === 404) return { ok: false, error: ERRORES_PROBAR_IA.modelo };
      if (estado === 400 || estado === 422) return { ok: false, error: ERRORES_PROBAR_IA.solicitud };
      if (estado === 402 || estado === 429) return { ok: false, error: ERRORES_PROBAR_IA.cuota };
      if (estado >= 500 && estado <= 599) return { ok: false, error: ERRORES_PROBAR_IA.saturado };
      if (/a tiempo/.test(error.message)) return { ok: false, error: ERRORES_PROBAR_IA.tiempo };
    }
    return { ok: false, error: ERRORES_PROBAR_IA.generico };
  }
}
