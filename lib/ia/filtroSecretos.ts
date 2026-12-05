// Consejo Zilonix — filtro de salida: antes de guardar o mostrar cualquier
// respuesta de un agente o de una herramienta, se enmascara todo lo que
// parezca una clave o un token. Es la última red de seguridad: lo primero es
// que ninguna herramienta devuelva secretos.
const PATRONES: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{10,}/g, // Anthropic
  /sk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, // OpenAI
  /xai-[A-Za-z0-9]{20,}/g, // xAI
  /gh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
  /github_pat_[A-Za-z0-9_]{20,}/g, // GitHub (grano fino)
  /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/gi,
  /(?:postgres(?:ql)?|mysql):\/\/[^\s"']+/gi, // cadenas de conexión con contraseña
  /(?:APP_USR|TG|APP)-[0-9]{6,}-[0-9]{6}-[A-Za-z0-9]{16,}-[0-9]+/g, // tokens de Mercado Libre/Pago
  /\b[A-Za-z0-9+/]{40,}={0,2}\b/g, // cadenas largas en base64 (claves de 32 bytes o más)
];

export const MARCA_ENMASCARADO = "[clave oculta]";

export function enmascararSecretos(texto: string): string {
  let salida = texto;
  for (const patron of PATRONES) salida = salida.replace(patron, MARCA_ENMASCARADO);
  return salida;
}

// Mismo filtro para un objeto cualquiera (parámetros y resultados de herramientas).
export function enmascararEnObjeto<T>(valor: T): T {
  return JSON.parse(enmascararSecretos(JSON.stringify(valor ?? null))) as T;
}
