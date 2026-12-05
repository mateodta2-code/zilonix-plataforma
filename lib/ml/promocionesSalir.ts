import { idOfertaPromocionMl, leerPromocionesItemMl, LimiteMercadoLibreError, salirDePromocionMl, TIPOS_SALIR_CON_OFERTA, type PromocionCrudaMl, type RespuestaPromocionMl } from "@/lib/ml/cliente";
import { msDeReintento429 } from "@/lib/ml/reintento-429";

// Extraído de app/api/ml/promociones/participando/salir/route.ts para
// que la salida individual y la salida masiva («Dejar de participar en
// todas», lib/ml/promocionesSalirTodas.ts) usen UNA sola copia del
// DELETE con reintento — nunca dos que se desalineen.
//
// Un solo reintento corto para 429 (con el Retry-After real de
// Mercado Libre si vino) y para 423 (Locked — no está en la doc
// pública de esta API, pero se vio real contra Mercado Libre: el ítem
// tiene otra operación de precio/promoción en curso; sin Retry-After,
// espera fija y corta).
const REINTENTOS_DELETE_ML = 1;
const ESPERA_BASE_429_MS = 1500;
const ESPERA_423_MS = 1500;

function esperar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type ResultadoSalirConReintento = RespuestaPromocionMl | { bloqueadoPorLimite: true; mensaje: string };

// Offer id de la promoción recién leída (SMART y compañía lo exigen).
// Si un tipo que lo necesita llega sin él, se avisa en el log SOLO con
// los nombres de los campos que mandó ML (nunca valores) para poder
// ajustar el nombre del campo, y se intenta igual: el error real de ML
// queda visible tal cual, nunca se adivina.
const tiposAvisados = new Set<string>();
export function ofertaParaSalir(promo: PromocionCrudaMl, promotionType: string): string | null {
  const offerId = idOfertaPromocionMl(promo);
  if (!offerId && TIPOS_SALIR_CON_OFERTA.includes(promotionType) && !tiposAvisados.has(promotionType)) {
    tiposAvisados.add(promotionType);
    console.warn(`[promociones] ${promotionType} sin offer_id/ref_id en GET /seller-promotions/items; campos recibidos: ${Object.keys(promo).sort().join(",")}`);
  }
  return offerId;
}

export async function salirDePromocionConReintento(
  itemId: string,
  token: string,
  promotionId: string,
  promotionType: string,
  offerId: string | null = null
): Promise<ResultadoSalirConReintento> {
  for (let intento = 0; ; intento++) {
    try {
      const respuesta = offerId
        ? await salirDePromocionMl(itemId, token, promotionId, promotionType, offerId)
        : await salirDePromocionMl(itemId, token, promotionId, promotionType);
      if (respuesta.status === 423 && intento < REINTENTOS_DELETE_ML) {
        await esperar(ESPERA_423_MS);
        continue;
      }
      return respuesta;
    } catch (error) {
      if (error instanceof LimiteMercadoLibreError && intento < REINTENTOS_DELETE_ML) {
        await esperar(msDeReintento429(ESPERA_BASE_429_MS, error.retryAfterMs));
        continue;
      }
      if (error instanceof LimiteMercadoLibreError) {
        return { bloqueadoPorLimite: true, mensaje: `Mercado Libre está limitando las peticiones ahora mismo (${error.message}) — probar de nuevo en unos segundos.` };
      }
      throw error;
    }
  }
}

// Caso real (4-dic, Frank ML BGT): en «Precio inteligente» ML acepta el
// DELETE (200) pero, si la cuenta tiene la participación automática
// prendida, vuelve a inscribir el producto solo (de ACTIVA pasa a
// PROGRAMADA). Tras una salida exitosa se espera un momento y se vuelve a
// leer: devuelve los tipos (de los pedidos) que SIGUEN started/pending.
// null = no se pudo releer (entonces no se afirma nada y queda «Salió»).
let esperaAntesDeReleerMs = 2000;
// Solo para pruebas: sin la espera real de 2 s.
export function fijarEsperaReleerParaPruebas(ms: number): void {
  esperaAntesDeReleerMs = ms;
}
export async function tiposQueSiguenActivos(itemId: string, token: string, tipos: string[]): Promise<Set<string> | null> {
  if (tipos.length === 0) return new Set();
  await esperar(esperaAntesDeReleerMs);
  try {
    const lectura = await leerPromocionesItemMl(itemId, token);
    if (lectura.estado !== "ok") return null;
    const siguen = new Set<string>();
    for (const p of lectura.promociones) {
      if (typeof p.type === "string" && tipos.includes(p.type) && (p.status === "started" || p.status === "pending")) siguen.add(p.type);
    }
    return siguen;
  } catch {
    return null; // releer es solo para avisar; nunca convierte un éxito en error
  }
}
