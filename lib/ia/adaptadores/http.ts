import { ErrorProveedorIA } from "./tipos";

// POST JSON con tiempo máximo y reintento con espera ante 429 y 5xx.
// Un 4xx distinto de 429 (clave mala, modelo inexistente) no se reintenta.
const TIEMPO_MAXIMO_MS = 90_000;
const REINTENTOS = 2;

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function postJson<T>(url: string, cabeceras: Record<string, string>, cuerpo: unknown, espera = dormir): Promise<T> {
  let ultimoError: ErrorProveedorIA | null = null;
  for (let intento = 0; intento <= REINTENTOS; intento++) {
    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), TIEMPO_MAXIMO_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...cabeceras },
        body: JSON.stringify(cuerpo),
        signal: control.signal,
      });
      if (res.ok) return (await res.json()) as T;
      const texto = await res.text().catch(() => "");
      ultimoError = new ErrorProveedorIA(`El proveedor respondió ${res.status}: ${texto.slice(0, 300)}`, res.status);
      if (res.status !== 429 && res.status < 500) throw ultimoError;
    } catch (e) {
      if (e instanceof ErrorProveedorIA && e.estado && e.estado !== 429 && e.estado < 500) throw e;
      if (e instanceof ErrorProveedorIA) ultimoError = e;
      else if (e instanceof Error && e.name === "AbortError") ultimoError = new ErrorProveedorIA("El proveedor tardó demasiado en responder.");
      else ultimoError = new ErrorProveedorIA(`No se pudo conectar con el proveedor: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      clearTimeout(reloj);
    }
    if (intento < REINTENTOS) await espera(1000 * 2 ** intento);
  }
  throw ultimoError ?? new ErrorProveedorIA("Falló la llamada al proveedor.");
}
