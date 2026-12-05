// ver_estado_produccion — /api/version y /api/salud de producción y staging.
// Solo lectura; los dos endpoints son públicos y solo traen números y estados.
const DEFECTO = { produccion: "https://seller.zilonix.com", staging: "https://web-staging-d979.up.railway.app" };

async function pedir(url: string): Promise<{ estado: number | null; cuerpo: unknown }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    const texto = await res.text();
    let cuerpo: unknown = texto.slice(0, 500);
    try {
      cuerpo = JSON.parse(texto);
    } catch {
      // no era JSON: se deja el texto recortado
    }
    return { estado: res.status, cuerpo };
  } catch (e) {
    return { estado: null, cuerpo: `Sin respuesta: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function verEstadoProduccion(env: Record<string, string | undefined> = process.env) {
  const ambientes = {
    produccion: (env.URL_PRODUCCION || DEFECTO.produccion).replace(/\/$/, ""),
    staging: (env.URL_STAGING || DEFECTO.staging).replace(/\/$/, ""),
  };
  const salida: Record<string, unknown> = {};
  for (const [nombre, base] of Object.entries(ambientes)) {
    const [version, salud] = await Promise.all([pedir(`${base}/api/version`), pedir(`${base}/api/salud`)]);
    salida[nombre] = { url: base, version, salud };
  }
  return salida;
}
