import { inArray } from "drizzle-orm";
import { codigosParaMaestra, parsearComboSku, resolverCostoSku, type MaestraSku } from "@/lib/finanzas/combo-sku";
import { normalizarSkuCodigo } from "@/lib/sku-normalizar";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku, promocionesReglas } from "@/db/schema";
import { aplicaToleranciaCompartida, netoVendedorCompartida } from "@/lib/ml/promocionesReglasTexto";
import { idOfertaPromocionMl, leerItemParaPromocionMl, leerPromocionesItemMl, listarItemsActivosMl, type PromocionCrudaMl } from "@/lib/ml/cliente";

// Rama feat-promociones — motor de reglas puro, portado de
// zilonix-os-web (lib/mercadolibre-promo.js, ver
// docs/investigacion/promociones-mercado-libre.md de ese repo para la
// evidencia real de cada regla) y generalizado para cualquier empresa:
//
// - Nunca una app de Mercado Libre aparte: usa el token normal de la
//   cuenta (lib/ml/cuentas.ts), vía lib/trabajos/buscarPromocionesMultiCuenta.ts.
// - Nunca una regla global ni la clasificación suplemento/importación
//   de Zilonix OS — reglas por cuenta (promociones_reglas).
// - Por defecto el piso SALE de costos_sku (aplicarPiso = true): sin SKU
//   o sin precio mínimo cargado, un producto queda bloqueado para
//   participar O modificar — nunca se inventa un precio. Excepción
//   explícita y única, decisión de Mateo: la regla «Participar en todas
//   las promociones disponibles» (lib/ml/promocionesPublicaciones.ts)
//   llama con aplicarPiso = false — ahí NO se exige piso y el precio es
//   el que Mercado Libre ya sugiere en la promoción (nunca uno
//   inventado: sin precio sugerido, la fila se omite). Esto PUEDE
//   dejar un producto vendiéndose bajo su costo; el resto de los
//   caminos (tabla maestra, máximo %, flujo viejo de Buscar/aprobar,
//   Participar individual) siguen siempre con piso.

// Tarea "Promociones-Ajustes-1" — PRICE_DISCOUNT SALIÓ de esta lista
// (antes estaba acá por un intento viejo mal diagnosticado como
// "Invalid promotion type"): la doc oficial de Mercado Libre
// ("price-discountt") sí documenta POST/PUT reales para este tipo —
// descuento entre 5% y 80% del precio original, vigencia máxima de 14
// días, mismo endpoint que el resto (seller-promotions/items).
// `descuentoFueraDeRangoPriceDiscount` (más abajo) y
// `fechasParaParticipar` (abajo del todo) aplican esos dos límites
// propios del tipo. Quedan sin escritura: LIGHTNING (términos fijos no
// editables), SMART y UNHEALTHY_STOCK ("Offer id is required", 48 y
// 399 intentos reales fallidos respectivamente). Confirmar de nuevo en
// vivo antes de production si pasa mucho tiempo — Mercado Libre puede
// haber cambiado esto.
export const TIPOS_SIN_ESCRITURA_API = ["LIGHTNING", "UNHEALTHY_STOCK"];

// SMART («Precio inteligente») salió de la lista de arriba el 5-dic-2026
// (pedido de Mateo: «sí entran las SMART» si respetan la regla). No se
// escribe con deal_price: se ACEPTA la propuesta de ML tal cual, con su
// offer_id (lib/ml/cliente.ts, aceptarOfertaPromocionMl). El precio lo fija
// Mercado Libre: el motor solo decide si ese precio respeta el piso (o la
// tolerancia) y nunca propone otro. Sin offer_id en la respuesta, se omite.
export const TIPOS_ACEPTAR_CON_OFERTA: readonly string[] = ["SMART"];

export function esAceptarConOferta(tipoPromocion: string): boolean {
  return TIPOS_ACEPTAR_CON_OFERTA.includes(tipoPromocion);
}

export const MOTIVO_SIN_OFERTA = "Mercado Libre no mandó el id de la oferta de esta propuesta — acéptala desde la Central de Promociones de Mercado Libre.";

function formatoNumero(n: number): string {
  // Sin símbolo (el motor no conoce el sitio), con punto de miles siempre:
  // «es» a secas no agrupa 4 cifras («5000»).
  return new Intl.NumberFormat("es", { useGrouping: "always" }).format(Math.round(n));
}

// Motivo cuando una compartida NO cumple la regla de tolerancia guardada
// (Mateo, 5-dic-2026: «si detecta que alguna no cumplió la regla de
// tolerancia, debe avisar a la tienda» — la alerta sale en Auditar).
export function motivoNoCumpleTolerancia(piso: number, precio: number, aporteMeli: number | null | undefined, tolerancia: number): string {
  const neto = netoVendedorCompartida(precio, aporteMeli);
  const desglose = aporteMeli != null && aporteMeli > 0 ? ` (precio ${formatoNumero(precio)} + aporte de Mercado Libre ${formatoNumero(aporteMeli)})` : "";
  return `No cumple tu regla de tolerancia: recibirías ${formatoNumero(neto)}${desglose}, ${formatoNumero(piso - neto)} menos que el piso (${formatoNumero(piso)}); tu tolerancia es ${formatoNumero(tolerancia)}.`;
}

// Rama fix-promociones-aprobadas-participando, punto 3 — "primero
// investiga en la doc oficial de ML qué tipos permiten salir por API"
// (DELETE /seller-promotions/items/{item_id}?promotion_type=...).
// Investigado el 2026-10-30 contra developers.mercadolibre.com
// ("Manage Promotions" → cada tipo tiene su propia página; la de
// Daily Deal/Lightning Deal advierte un comportamiento DISTINTO del
// que uno asumiría por la lista de arriba — confirmar de nuevo en vivo
// si pasa mucho tiempo, Mercado Libre puede haber cambiado esto):
//
// - PRICE_DISCOUNT: su propia página ("price-discountt") documenta un
//   DELETE real que borra la oferta completa — sí se puede salir por
//   API (y, desde Promociones-Ajustes-1, también unirse/modificar por
//   esta misma API — ver TIPOS_SIN_ESCRITURA_API, arriba).
// - UNHEALTHY_STOCK y PRE_NEGOTIATED: documentados juntos
//   ("pre-negotiated-discount-per-item"), con ejemplos reales de
//   DELETE a nivel de ítem (promotion_id + offer_id) — sí se puede.
// - SMART y PRICE_MATCHING: documentados juntos
//   ("smart-campaigns" = "Automated co-participation and competitive
//   pricing"), con DELETE a nivel de ítem — sí se puede, aunque SMART
//   tampoco se pueda unir/modificar por API (mismo caso que PRICE_DISCOUNT
//   antes de este cambio).
// - DEAL ("Traditional Campaigns" — campaña tradicional, NO es la
//   "Oferta del día" real): corregido en Promociones-Ajustes-1, bug
//   real de etiquetado (confirmado por Mateo en staging, cuenta
//   sharel) — la pantalla llamaba "Oferta del día" a este tipo, y por
//   esa confusión se bloqueó su salida por error. Su página SÍ muestra
//   un ejemplo real de DELETE con promotion_type=DEAL — se puede salir
//   por API. La "Oferta del día" REAL de Mercado Libre es "DOD" (Daily
//   Deal), un tipo distinto que esta plataforma todavía no diferenciaba
//   — ver DOD abajo.
// - DOD (Daily Deal, la "Oferta del día" real) y LIGHTNING (Lightning
//   Deal): sus páginas ESPECÍFICAS dicen textual "Once activated,
//   offers cannot be deleted... if the seller does not want to
//   maintain the offer, they can pause the item" — una vez activa
//   (started/pending, que es justo el caso de la pestaña
//   "Participando"), la API NO deja salir con DELETE, solo pausar
//   (operación distinta, no implementada). DUDA REAL sin resolver: la
//   doc de Daily Deal usa "DOD" en sus ejemplos de URL, pero el campo
//   `type` que de verdad devuelve `GET /seller-promotions/items/{id}`
//   para una oferta del día real NUNCA se confirmó en vivo contra una
//   cuenta con una — si Mercado Libre en la práctica manda "DEAL" para
//   esto también (alias viejo de la doc), este mapa fallaría sobre una
//   Oferta del día real activa. Confirmar con Mateo apenas aparezca
//   una cuenta con una oferta del día real antes de dar esto por
//   cerrado.
// - SELLER_CAMPAIGN: su DELETE real (`seller-campaigns`) es a nivel de
//   CAMPAÑA completa (`/seller-promotions/promotions/{promotion_id}`),
//   no de un ítem puntual — borra la campaña entera, con TODOS sus
//   ítems, no solo el que se está mirando en una fila. Queda afuera a
//   propósito: el grado de esta operación no coincide con lo que
//   promete el botón "Dejar de participar" de un solo producto, sería
//   peligroso exponerlo así.
// - Cualquier tipo no listado acá: por defecto NO se puede (nunca se
//   asume que un tipo nuevo o no visto todavía admite DELETE).
export const TIPOS_SALIR_API: Readonly<Record<string, boolean>> = {
  PRICE_DISCOUNT: true,
  UNHEALTHY_STOCK: true,
  PRE_NEGOTIATED: true,
  SMART: true,
  PRICE_MATCHING: true,
  VOLUME: true,
  MARKETPLACE_CAMPAIGN: true,
  SELLER_COUPON_CAMPAIGN: true,
  DEAL: true,
  DOD: false,
  LIGHTNING: false,
  SELLER_CAMPAIGN: false,
};

export function puedeSalirPorApi(tipoPromocion: string): boolean {
  return TIPOS_SALIR_API[tipoPromocion] === true;
}

// Motivo de una promoción de un tipo sin escritura por API: una sola frase
// para la fila, el resumen del lote y la bitácora.
export const MOTIVO_SOLO_EN_ML = "Solo se puede aceptar desde la Central de Promociones de Mercado Libre.";

export type ReglasCuentaPromocion = {
  descuentoMaximoPct: number;
  participarCompartidas: boolean;
  igualarAlPiso: boolean;
};

// Code review de Pablo — "saca un helper de validación si el route
// queda más limpio": estas 2 lecturas vivían DUPLICADAS, privadas
// dentro de lib/trabajos/buscarPromocionesMultiCuenta.ts; ahora viven
// acá (el módulo del motor, donde reglas/piso son insumos de verdad
// del cálculo) y las usan tanto el trabajo de búsqueda como
// lib/ml/promocionesEjecucion.ts (HIGH 2 — releer reglas/piso FRESCOS
// justo antes de escribir en Mercado Libre, nunca confiar en lo que
// mandó el cliente ni en el snapshot viejo).
// ¿La cuenta entra en promociones compartidas con Mercado Libre? Sí con el
// interruptor viejo (participar_compartidas, que solo existe en la pantalla
// vieja) o con la regla adicional de tolerancia guardada y válida: quien
// escribió «se puede participar en compartidas respetando piso» ya lo
// habilitó (4-dic-2026, caso SOZSTORE; decisión A CONFIRMAR con Mateo).
// El piso no cambia: la tolerancia sigue acotada por aplicaToleranciaCompartida.
export function participaEnCompartidas(reglas: ReglasCuentaPromocion, toleranciaCompartidaBajoPiso: number | null | undefined): boolean {
  return reglas.participarCompartidas || (toleranciaCompartidaBajoPiso != null && toleranciaCompartidaBajoPiso > 0);
}

// Aporte de Mercado Libre en pesos en una promoción compartida. La doc
// oficial («smart-campaigns», ejemplos de SMART_LIGHTNING y
// PRICE_MATCHING_MELI_ALL) muestra que meli_percentage y seller_percentage
// son % sobre original_price: 12.000 con 5,2 % + 1,7 % → 11.167,2. Solo se
// calcula si vienen LOS DOS porcentajes y el precio original; si falta
// alguno, null (se cuenta 0, nunca se inventa un aporte).
export function aporteMeliDePromocion(promo: PromocionCrudaMl, precioOriginal: number | null): number | null {
  const meli = typeof promo.meli_percentage === "number" ? promo.meli_percentage : Number.NaN;
  const vendedor = typeof promo.seller_percentage === "number" ? promo.seller_percentage : Number.NaN;
  if (!Number.isFinite(meli) || !Number.isFinite(vendedor) || meli <= 0 || vendedor < 0) return null;
  if (precioOriginal == null || precioOriginal <= 0) return null;
  return Math.round((precioOriginal * meli) / 100);
}

export const REGLAS_POR_DEFECTO: ReglasCuentaPromocion = { descuentoMaximoPct: 20, participarCompartidas: false, igualarAlPiso: true };

export async function leerReglasFrescasCuenta(empresaId: string, cuentaMlId: string): Promise<ReglasCuentaPromocion> {
  const filas = await dbComoEmpresa(empresaId, (tx) => tx.select().from(promocionesReglas).where(inArray(promocionesReglas.cuentaMlId, [cuentaMlId])));
  const fila = filas[0];
  if (!fila) return REGLAS_POR_DEFECTO;
  return { descuentoMaximoPct: fila.descuentoMaximoPct, participarCompartidas: fila.participarCompartidas, igualarAlPiso: fila.igualarAlPiso };
}

export type PisoYCostoFrescos = { precioMinimo: number | null; costo: number | null };

// Batcheada — para el trabajo de búsqueda, que necesita el piso de
// potencialmente cientos de SKUs de una sola cuenta en una pasada
// (nunca un N+1, una consulta por SKU).
export async function leerPisosYCostosFrescos(empresaId: string, skuCodigos: string[]): Promise<Map<string, PisoYCostoFrescos>> {
  const mapa = new Map<string, PisoYCostoFrescos>();
  if (skuCodigos.length === 0) return mapa;
  // Mismo criterio que Finanzas (trim + mayúsculas): el SKU de la publicación
  // puede venir en minúsculas y la maestra siempre guarda la llave normalizada.
  const normalizados = new Map<string, string>();
  for (const original of skuCodigos) {
    try {
      normalizados.set(original, normalizarSkuCodigo(original));
    } catch {
      // SKU vacío: sin piso ni costo, igual que sin SKU.
    }
  }
  if (normalizados.size === 0) return mapa;
  // Cada SKU y, si es combo (X2 … X99 o con guion), sus bases — una sola
  // regla (combo-sku.ts).
  const codigos = codigosParaMaestra([...normalizados.values()]);
  const filas = await dbComoEmpresa(empresaId, (tx) => tx.select().from(costosSku).where(inArray(costosSku.skuCodigo, codigos)));
  const porCodigo = new Map(filas.map((f) => [f.skuCodigo, f]));
  const maestra = new Map<string, MaestraSku>(
    filas.map((f) => [f.skuCodigo, { costo: f.costo ?? null, empaque: null, empaqueProveedor: null, envioAgencia: null }]),
  );
  for (const [original, sku] of normalizados) {
    const exacta = porCodigo.get(sku);
    const combo = parsearComboSku(sku);
    const base = combo ? porCodigo.get(combo.base) : undefined;
    // Costo con la regla del congelado: fila exacta, X2 … X99 de una base
    // o combo por partes (3-dic-2026: antes un X4 … X99 sin fila propia
    // salía sin costo aunque la base lo tuviera).
    const { costoUnitario } = resolverCostoSku(sku, maestra);
    // Sin fila en costos_sku (ni exacta, ni base X2/X3, ni bases con
    // costo): nunca se inventa una.
    if (!exacta && !base && costoUnitario === null) continue;
    // Piso: el de la fila exacta gana; si no, el mínimo combo de la base.
    // Solo X2/X3 tienen mínimo combo en la maestra: para X4 … X99 no se
    // inventa piso (queda null y el motor lo bloquea como sin piso).
    let precioMinimo: number | null = null;
    if (exacta?.precioMinimoUnidad != null) {
      precioMinimo = Number(exacta.precioMinimoUnidad);
    } else if (combo && base) {
      const minCombo = combo.multiplicador === 2 ? base.precioMinimoComboX2 : base.precioMinimoComboX3;
      if (minCombo != null) precioMinimo = Number(minCombo);
    }
    mapa.set(original, { precioMinimo, costo: costoUnitario != null ? Number(costoUnitario) : null });
  }
  return mapa;
}

// Un solo SKU — para lib/ml/promocionesEjecucion.ts (HIGH 2), que
// revalida UN candidato puntual justo antes de escribir en Mercado
// Libre, nunca un lote entero.
export async function leerPisoYCostoFresco(empresaId: string, skuCodigo: string | null): Promise<PisoYCostoFrescos> {
  if (!skuCodigo) return { precioMinimo: null, costo: null };
  const mapa = await leerPisosYCostosFrescos(empresaId, [skuCodigo]);
  return mapa.get(skuCodigo) ?? { precioMinimo: null, costo: null };
}

export type ItemConPromociones = {
  itemId: string;
  cuentaMlId: string;
  nickname: string;
  tituloProducto: string | null;
  thumbnail: string | null;
  skuCodigo: string | null;
  tieneVariantes: boolean;
  // Review de Pablo (PR #304) — true cuando las variaciones de este
  // ítem tienen SKU distinto entre sí (ver lib/ml/cliente.ts,
  // leerItemParaPromocionMl): skuCodigo ya viene null en ese caso,
  // nunca el de la primera variación a ciegas.
  skuVariantesDistintas: boolean;
  promociones: PromocionCrudaMl[];
};

export type CandidatoCalculado = {
  cuentaMlId: string;
  itemId: string;
  skuCodigo: string | null;
  tituloProducto: string | null;
  thumbnail: string | null;
  tieneVariantes: boolean;
  tipoPromocion: string;
  promotionIdMl: string | null;
  estadoMl: string;
  esCompartida: boolean;
  soloEnMl: boolean;
  precioOriginal: number | null;
  precioActual: number | null;
  precioMinimo: number | null;
  precioSugerido: number | null;
  maxDiscountedPrice: number | null;
  // Aporte de Mercado Libre en pesos (solo compartidas con los dos % de ML);
  // null = no se sabe y se cuenta 0.
  aporteMeli?: number | null;
  // Id de la oferta del ítem en la promoción (offer_id o ref_id), o null.
  offerIdMl?: string | null;
  // true = compartida que no cumplió la regla de tolerancia guardada (alerta en Auditar).
  noCumpleTolerancia?: boolean;
  gananciaEstimada: number | null;
  cumpleReglas: boolean;
  // Una de "participar" | "modificar" | null (nada que hacer, o
  // bloqueado — ver motivoRevisarManual para el porqué).
  accionSugerida: "participar" | "modificar" | null;
  motivoRevisarManual: string | null;
  // Nombre real y fechas tal como las manda Mercado Libre (null = no vino;
  // nunca se inventa). PRICE_DISCOUNT no trae nombre.
  nombreMl: string | null;
  fechaInicioMl: string | null;
  fechaFinMl: string | null;
};

function textoNoVacioOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function precioFinal(promo: PromocionCrudaMl): number | null {
  if (Number(promo.price) > 0) return Number(promo.price);
  if (Number(promo.suggested_discounted_price) > 0) return Number(promo.suggested_discounted_price);
  return null;
}

function numeroOrNull(valor: unknown): number | null {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Fechas en formato local Colombia (UTC-5 fijo, sin horario de verano)
// — confirmado en zilonix-os-web contra una cuenta real: "-05:00" y
// solo-fecha-sin-hora son rechazados por Mercado Libre, solo este
// formato (YYYY-MM-DDTHH:mm:ss, sin zona) funciona.
function ahoraLocalColombia(): string {
  const ahora = new Date(Date.now() - 5 * 60 * 60 * 1000);
  return ahora.toISOString().slice(0, 10) + "T00:00:00";
}
function finDeMesLocalColombia(): string {
  const ahora = new Date(Date.now() - 5 * 60 * 60 * 1000);
  const ultimoDia = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth() + 1, 0));
  return ultimoDia.toISOString().slice(0, 10) + "T23:59:59";
}

// PRICE_DISCOUNT tiene vigencia máxima de 14 días (doc oficial,
// "price-discountt") — "fin de mes" por defecto (el respaldo de
// siempre) puede superar eso fácil si se participa a principio de
// mes. 13 días más hoy = 14 días contados completos.
const DIAS_MAXIMOS_PRICE_DISCOUNT = 14;

function finPriceDiscountLocalColombia(): string {
  const ahora = new Date(Date.now() - 5 * 60 * 60 * 1000);
  const fin = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate() + (DIAS_MAXIMOS_PRICE_DISCOUNT - 1)));
  return fin.toISOString().slice(0, 10) + "T23:59:59";
}

// Tarea "Promociones-Ajustes-1" — el respaldo (cuando Mercado Libre no
// mandó start_date/finish_date, el caso normal al participar por
// primera vez) ahora depende del tipo: PRICE_DISCOUNT nunca puede usar
// "fin de mes" sin arriesgarse a superar sus 14 días. Si ML SÍ mandó
// fechas reales (una promoción ya activa), esas se respetan tal cual
// — nunca se las recorta, son un dato real de ML, no algo que este
// código adivine.
export function fechasParaParticipar(promo: PromocionCrudaMl): { fechaInicio: string; fechaFin: string } {
  const inicio = typeof promo.start_date === "string" ? promo.start_date.slice(0, 19) : null;
  const fin = typeof promo.finish_date === "string" ? promo.finish_date.slice(0, 19) : null;
  const tipoPromocion = typeof promo.type === "string" ? promo.type : "";
  const finPorDefecto = tipoPromocion === "PRICE_DISCOUNT" ? finPriceDiscountLocalColombia() : finDeMesLocalColombia();
  return { fechaInicio: inicio || ahoraLocalColombia(), fechaFin: fin || finPorDefecto };
}

// PRICE_DISCOUNT exige un descuento real entre 5% y 80% frente al
// precio original (misma doc) — un precio mínimo de Finanzas que
// implique menos de 5% o más de 80% de descuento, Mercado Libre lo
// rechazaría al escribir; se frena acá ANTES de intentar, con un
// motivo claro (nunca se manda a ciegas para "ver si Mercado Libre lo
// acepta"). `nuevoPrecio` es el precio que se va a mandar como
// deal_price (el piso de Finanzas en el camino automático, o el
// precio elegido a mano en el camino manual — ver validarCalculado,
// lib/ml/promocionesEjecucion.ts).
export const DESCUENTO_MINIMO_PRICE_DISCOUNT = 5;
export const DESCUENTO_MAXIMO_PRICE_DISCOUNT = 80;

export function descuentoFueraDeRangoPriceDiscount(
  tipoPromocion: string,
  precioOriginal: number | null,
  nuevoPrecio: number,
  // Sin piso (regla «todas») el precio sale del sugerido de Mercado
  // Libre, no del piso de Finanzas — el motivo tiene que decirlo bien.
  origenPrecio: "piso" | "sugerido-ml" = "piso"
): string | null {
  if (tipoPromocion !== "PRICE_DISCOUNT" || precioOriginal == null || precioOriginal <= 0) return null;
  const descuentoPct = ((precioOriginal - nuevoPrecio) / precioOriginal) * 100;
  const descuentoRedondeado = Math.round(descuentoPct * 10) / 10;
  const inicio = origenPrecio === "piso" ? "Con el precio mínimo de Finanzas" : "Con el precio sugerido por Mercado Libre";
  if (descuentoPct < DESCUENTO_MINIMO_PRICE_DISCOUNT) {
    return `${inicio}, el descuento quedaría en ${descuentoRedondeado}% — "Descuento de precio" exige un mínimo de ${DESCUENTO_MINIMO_PRICE_DISCOUNT}%, se revisa a mano.`;
  }
  if (descuentoPct > DESCUENTO_MAXIMO_PRICE_DISCOUNT) {
    return `${inicio}, el descuento quedaría en ${descuentoRedondeado}% — "Descuento de precio" no permite más de ${DESCUENTO_MAXIMO_PRICE_DISCOUNT}%, se revisa a mano.`;
  }
  return null;
}

// Modo «sin piso» (regla «Participar en todas») — se llama DESPUÉS de
// los frenos 1 (variantes) y 2 (tipos sin escritura), que no dependen
// del piso. No hay "modificar": una promoción ya activa se deja como
// está (igualar al piso no aplica sin piso). Para una candidata el
// precio es el que Mercado Libre ya devuelve en la promoción
// (precioFinal: price, o suggested_discounted_price); si ML no da
// ninguno, se omite con motivo claro — NUNCA se inventa un precio.
function calcularSinPiso(base: CandidatoCalculado, promo: PromocionCrudaMl, estadoMl: string, esCompartida: boolean, reglas: ReglasCuentaPromocion, costo: number | null): CandidatoCalculado {
  const { maxDiscountedPrice, precioOriginal, tipoPromocion } = base;
  // Candidata: primero el sugerido explícito de ML; si no vino, el precio que
  // ya devuelve la promoción (precioFinal). Activa: el precio actual.
  const precioActual = estadoMl === "candidate" ? numeroOrNull(promo.suggested_discounted_price) ?? base.precioActual : base.precioActual;
  const gananciaEn = (precio: number | null) => (costo != null && precio != null ? precio - costo : null);

  if (estadoMl === "started" || estadoMl === "pending") {
    return { ...base, cumpleReglas: true, precioSugerido: precioActual, gananciaEstimada: gananciaEn(precioActual) };
  }
  if (estadoMl !== "candidate") {
    return { ...base, motivoRevisarManual: `Estado de Mercado Libre no reconocido ("${estadoMl}") — se revisa a mano.` };
  }
  // El gate de "compartida" SÍ se respeta sin piso (decisión pendiente
  // de confirmar por Mateo).
  if (esCompartida && !reglas.participarCompartidas) {
    return { ...base, motivoRevisarManual: "Promoción compartida con Mercado Libre (+Meli) — esta cuenta no tiene habilitado participar en estas. Se revisa a mano." };
  }
  if (precioActual == null) {
    return { ...base, motivoRevisarManual: "Mercado Libre no sugiere un precio para esta promoción — no se puede participar sin elegir el precio a mano." };
  }
  if (maxDiscountedPrice != null && precioActual > maxDiscountedPrice) {
    return {
      ...base,
      precioSugerido: precioActual,
      gananciaEstimada: gananciaEn(precioActual),
      motivoRevisarManual: `El precio sugerido por Mercado Libre (${precioActual}) supera el máximo que permite esta promoción puntual (${maxDiscountedPrice}) — se revisa a mano.`,
    };
  }
  const motivoFueraDeRango = descuentoFueraDeRangoPriceDiscount(tipoPromocion, precioOriginal, precioActual, "sugerido-ml");
  if (motivoFueraDeRango) {
    return { ...base, precioSugerido: precioActual, gananciaEstimada: gananciaEn(precioActual), motivoRevisarManual: motivoFueraDeRango };
  }
  return { ...base, cumpleReglas: true, accionSugerida: "participar", precioSugerido: precioActual, gananciaEstimada: gananciaEn(precioActual) };
}

// SMART con piso: el precio es el que Mercado Libre propone (price o, si no
// vino, suggested_discounted_price) y no se negocia. Entra si ese precio
// cubre el piso, o si lo que recibe el vendedor (precio + aporte de ML) queda
// dentro de la tolerancia guardada — misma regla acotada que el resto
// (aplicaToleranciaCompartida, con el precio de ML como «máximo»). El tope
// de % de la cuenta se mide sobre la parte del vendedor. Una ya activa no se
// puede «modificar» (no hay precio que mandar): nada que hacer.
function calcularPrecioFijoMl(
  base: CandidatoCalculado,
  estadoMl: string,
  reglas: ReglasCuentaPromocion,
  precioMinimo: number,
  costo: number | null,
  conCompartidas: boolean,
  tolerancia: number | null
): CandidatoCalculado {
  const precio = base.precioActual;
  const gananciaEn = (p: number | null) => (costo != null && p != null ? netoVendedorCompartida(p, base.aporteMeli) - costo : null);
  if (estadoMl === "started" || estadoMl === "pending") {
    return { ...base, cumpleReglas: true, precioSugerido: precio, gananciaEstimada: gananciaEn(precio) };
  }
  if (estadoMl !== "candidate") {
    return { ...base, motivoRevisarManual: `Estado de Mercado Libre no reconocido ("${estadoMl}") — se revisa a mano.` };
  }
  if (base.esCompartida && !conCompartidas) {
    return { ...base, motivoRevisarManual: "Promoción compartida con Mercado Libre (+Meli) — esta cuenta no tiene habilitado participar en estas. Se revisa a mano." };
  }
  if (precio == null) {
    return { ...base, motivoRevisarManual: "Mercado Libre no mandó el precio de esta propuesta — se revisa a mano." };
  }
  const conPrecio = { ...base, precioSugerido: precio, gananciaEstimada: gananciaEn(precio) };
  if (precio < precioMinimo) {
    const entra = conCompartidas && aplicaToleranciaCompartida({ esCompartida: base.esCompartida, precioMinimo, maxDiscountedPrice: precio, aporteMeli: base.aporteMeli }, tolerancia);
    if (!entra) {
      if (base.esCompartida && tolerancia != null && tolerancia > 0) {
        return { ...conPrecio, noCumpleTolerancia: true, motivoRevisarManual: motivoNoCumpleTolerancia(precioMinimo, precio, base.aporteMeli, tolerancia) };
      }
      return { ...conPrecio, motivoRevisarManual: `El precio que propone Mercado Libre (${formatoNumero(precio)}) queda por debajo del piso (${formatoNumero(precioMinimo)}) — no se acepta.` };
    }
  }
  const original = base.precioOriginal;
  if (original != null && original > 0) {
    const descuentoPct = ((original - netoVendedorCompartida(precio, base.aporteMeli)) / original) * 100;
    if (descuentoPct > reglas.descuentoMaximoPct) {
      return {
        ...conPrecio,
        motivoRevisarManual: `Aceptar esta propuesta implica ${Math.round(descuentoPct * 10) / 10}% de descuento a tu cargo, por encima del tope configurado para esta cuenta (${reglas.descuentoMaximoPct}%) — se revisa a mano.`,
      };
    }
  }
  return { ...conPrecio, cumpleReglas: true, accionSugerida: "participar" };
}

// El corazón de las reglas — calculado en código, NUNCA le toca a la
// IA (lib/ia/) decidir un número: esa es la causa real del bug de
// Zilonix OS donde una IA proponía descuentos por encima del tope
// permitido. La IA, si está conectada, solo EXPLICA este resultado ya
// calculado (ver lib/ia/resumenPromociones.ts).
export function calcularCandidatosItem(
  item: ItemConPromociones,
  reglas: ReglasCuentaPromocion,
  precioMinimo: number | null,
  costo: number | null,
  // true (por defecto) = el piso de costos_sku manda, como siempre.
  // false = modo «sin piso» (solo la regla «todas», ver el comentario
  // de arriba): no se exige SKU ni precio mínimo, no se aplica el tope
  // de % de la cuenta, y el precio es el que Mercado Libre sugiere.
  aplicarPiso: boolean = true,
  // ÚNICA excepción al piso (decisión de Mateo): monto de la «tolerancia en
  // promociones compartidas» guardada en la cuenta (reglas adicionales), o
  // null. Solo se usa con piso, con participarCompartidas prendido y en
  // promociones compartidas (meli_percentage > 0) cuyo max_discounted_price
  // queda por debajo del piso por <= monto: entonces el precio es ese
  // máximo. En cualquier otro caso el piso sigue mandando.
  toleranciaCompartidaBajoPiso: number | null = null
): CandidatoCalculado[] {
  const original = numeroOrNull(item.promociones.find((p) => numeroOrNull(p.original_price))?.original_price);

  return item.promociones.map((promo): CandidatoCalculado => {
    const tipoPromocion = typeof promo.type === "string" ? promo.type : "desconocido";
    const estadoMl = typeof promo.status === "string" ? promo.status : "desconocido";
    const promotionIdMl = typeof promo.id === "string" ? promo.id : null;
    const esCompartida = Number(promo.meli_percentage || 0) > 0;
    const soloEnMl = TIPOS_SIN_ESCRITURA_API.includes(tipoPromocion);
    const precioActual = precioFinal(promo);
    const maxDiscountedPrice = numeroOrNull(promo.max_discounted_price);

    const base: CandidatoCalculado = {
      cuentaMlId: item.cuentaMlId,
      itemId: item.itemId,
      skuCodigo: item.skuCodigo,
      tituloProducto: item.tituloProducto,
      thumbnail: item.thumbnail,
      tieneVariantes: item.tieneVariantes,
      tipoPromocion,
      promotionIdMl,
      estadoMl,
      esCompartida,
      soloEnMl,
      precioOriginal: original,
      precioActual,
      precioMinimo,
      precioSugerido: null,
      maxDiscountedPrice,
      aporteMeli: esCompartida ? aporteMeliDePromocion(promo, original) : null,
      offerIdMl: idOfertaPromocionMl(promo),
      gananciaEstimada: null,
      cumpleReglas: false,
      accionSugerida: null,
      motivoRevisarManual: null,
      nombreMl: textoNoVacioOrNull(promo.name),
      fechaInicioMl: textoNoVacioOrNull(promo.start_date),
      fechaFinMl: textoNoVacioOrNull(promo.finish_date),
    };

    // 1) Variantes — SIEMPRE a mano, sin importar el tipo ni el estado
    // (confirmado en vivo en zilonix-os-web: ajustar por item_id solo
    // tocaba una variante y dejaba otra desactualizada).
    if (item.tieneVariantes) {
      // Review de Pablo (PR #304) — motivo más específico cuando el
      // SKU no es el mismo entre variaciones (item.skuCodigo ya viene
      // null en ese caso, lib/ml/cliente.ts): nunca se adivina cuál
      // variación manda, así que tampoco hay piso que calcular — el
      // chip de precio mínimo queda oculto solo (depende de que
      // precioMinimo exista, y acá nunca existe).
      if (item.skuVariantesDistintas) {
        return {
          ...base,
          motivoRevisarManual: "Revisar a mano (variantes con SKU distinto) — cada variación tiene su propio SKU en Mercado Libre, no hay un único piso de Finanzas que calcular para todo el ítem.",
        };
      }
      return { ...base, motivoRevisarManual: "Este producto tiene variantes (colores/modelos) — Mercado Libre no deja ajustar todas por esta vía, se revisa a mano." };
    }

    // 2) Tipos que Mercado Libre no deja escribir por esta API.
    if (soloEnMl) {
      return { ...base, motivoRevisarManual: `${MOTIVO_SOLO_EN_ML} (tipo "${tipoPromocion}")` };
    }

    // SMART: sin offer_id no hay forma de aceptarla por API.
    if (esAceptarConOferta(tipoPromocion) && estadoMl === "candidate" && !base.offerIdMl) {
      return { ...base, motivoRevisarManual: MOTIVO_SIN_OFERTA };
    }

    if (!aplicarPiso) return calcularSinPiso(base, promo, estadoMl, esCompartida, reglas, costo);

    // 3) Precio mínimo — freno real de Mateo: sin un piso real de
    // costos_sku, ni "participar" ni "modificar" se calculan — nunca se
    // inventa un precio con el sugerido de Mercado Libre como respaldo
    // (salvo en el modo explícito aplicarPiso=false, arriba).
    if (precioMinimo == null) {
      return { ...base, motivoRevisarManual: "Falta precio mínimo para este SKU en Finanzas — no se puede participar ni ajustar hasta que se cargue." };
    }

    const conCompartidas = participaEnCompartidas(reglas, toleranciaCompartidaBajoPiso);
    if (esAceptarConOferta(tipoPromocion)) return calcularPrecioFijoMl(base, estadoMl, reglas, precioMinimo, costo, conCompartidas, toleranciaCompartidaBajoPiso);
    const entraBajoPiso = conCompartidas && aplicaToleranciaCompartida({ esCompartida, precioMinimo, maxDiscountedPrice, aporteMeli: base.aporteMeli }, toleranciaCompartidaBajoPiso);
    // Precio con el que se entra: el piso, salvo la excepción de arriba.
    const precioDeEntrada = entraBajoPiso && maxDiscountedPrice != null ? maxDiscountedPrice : precioMinimo;
    const gananciaEstimada = costo != null ? precioDeEntrada - costo : null;

    // 4) Ya confirmada (started/pending) — igualar al piso si está por
    // encima, solo si la cuenta tiene esa regla prendida.
    if (estadoMl === "started" || estadoMl === "pending") {
      if (!reglas.igualarAlPiso) {
        return { ...base, cumpleReglas: true, precioSugerido: precioActual, gananciaEstimada: costo != null && precioActual != null ? precioActual - costo : null };
      }
      if (precioActual != null && precioActual > precioDeEntrada) {
        if (maxDiscountedPrice != null && precioMinimo > maxDiscountedPrice && !entraBajoPiso) {
          return {
            ...base,
            precioSugerido: precioMinimo,
            gananciaEstimada,
            motivoRevisarManual: `El piso (${precioMinimo}) está por encima del máximo que permite esta promoción puntual (${maxDiscountedPrice}) — no se puede ajustar sin quedar por encima de lo que Mercado Libre deja.`,
          };
        }
        const motivoFueraDeRango = descuentoFueraDeRangoPriceDiscount(tipoPromocion, original, precioDeEntrada);
        if (motivoFueraDeRango) {
          return { ...base, precioSugerido: precioDeEntrada, gananciaEstimada, motivoRevisarManual: motivoFueraDeRango };
        }
        return { ...base, cumpleReglas: true, accionSugerida: "modificar", precioSugerido: precioDeEntrada, gananciaEstimada };
      }
      return { ...base, cumpleReglas: true, precioSugerido: precioActual, gananciaEstimada: costo != null && precioActual != null ? precioActual - costo : null };
    }

    // 5) Candidata nueva (todavía no se unió) — "participar".
    if (estadoMl === "candidate") {
      if (esCompartida && !conCompartidas) {
        return { ...base, motivoRevisarManual: "Promoción compartida con Mercado Libre (+Meli) — esta cuenta no tiene habilitado participar en estas. Se revisa a mano." };
      }
      if (maxDiscountedPrice != null && precioMinimo > maxDiscountedPrice && !entraBajoPiso) {
        if (esCompartida && toleranciaCompartidaBajoPiso != null && toleranciaCompartidaBajoPiso > 0) {
          return {
            ...base,
            precioSugerido: maxDiscountedPrice,
            gananciaEstimada,
            noCumpleTolerancia: true,
            motivoRevisarManual: motivoNoCumpleTolerancia(precioMinimo, maxDiscountedPrice, base.aporteMeli, toleranciaCompartidaBajoPiso),
          };
        }
        return {
          ...base,
          precioSugerido: precioMinimo,
          gananciaEstimada,
          motivoRevisarManual: `El piso (${precioMinimo}) está por encima del máximo que permite esta promoción puntual (${maxDiscountedPrice}) — no hay forma de participar sin quedar por debajo del piso.`,
        };
      }
      if (original != null && original > 0) {
        // El tope de la cuenta mide el descuento que pone el VENDEDOR: en una
        // compartida, lo que recibe es el precio + el aporte de ML (caso
        // FULMar5893: 87.203 + 2.616 → 18,3 %, no 20,65 %).
        const descuentoPct = ((original - netoVendedorCompartida(precioDeEntrada, base.aporteMeli)) / original) * 100;
        if (descuentoPct > reglas.descuentoMaximoPct) {
          return {
            ...base,
            precioSugerido: precioDeEntrada,
            gananciaEstimada,
            motivoRevisarManual: `Igualar al piso implica ${Math.round(descuentoPct * 10) / 10}% de descuento, por encima del tope configurado para esta cuenta (${reglas.descuentoMaximoPct}%) — se revisa a mano.`,
          };
        }
      }
      const motivoFueraDeRango = descuentoFueraDeRangoPriceDiscount(tipoPromocion, original, precioDeEntrada);
      if (motivoFueraDeRango) {
        return { ...base, precioSugerido: precioDeEntrada, gananciaEstimada, motivoRevisarManual: motivoFueraDeRango };
      }
      return { ...base, cumpleReglas: true, accionSugerida: "participar", precioSugerido: precioDeEntrada, gananciaEstimada };
    }

    return { ...base, motivoRevisarManual: `Estado de Mercado Libre no reconocido ("${estadoMl}") — se revisa a mano.` };
  });
}

// Lee TODAS las publicaciones activas de una cuenta (paginado, sin
// tope fijo propio — al revés de la versión vieja de Zilonix OS, que
// paraba en 250) y, por cada una, sus promociones reales. El llamador
// (lib/trabajos/buscarPromocionesMultiCuenta.ts) decide la
// concurrencia y reporta progreso — esta función solo sabe leer UNA
// cuenta de punta a punta.
const TAMANO_PAGINA_ITEMS = 50;

export type ResultadoListadoActivos = { ids: string[]; catalogoIncompleto: boolean };

// Code review de Pablo — MED 8: `GET /users/{id}/items/search` por
// `offset` es real pero NO infinito: Mercado Libre lo corta cerca de
// offset+limit = 1000 (comportamiento real conocido de su búsqueda
// por offset, no confirmado con una prueba propia contra una cuenta
// con más de 1000 publicaciones — este repo tampoco usa todavía
// ningún `scroll_id`/`search_type=scan` como respaldo, así que no hay
// nada que reusar). En vez de adivinar el límite exacto o inventar un
// scroll que nunca se confirmó, esto se defiende así: si una página
// falla DESPUÉS de haber leído al menos una página con éxito, se
// corta ahí (nunca se tira abajo toda la cuenta) y se avisa con
// `catalogoIncompleto: true` — el trabajo lo muestra en el progreso,
// nunca en silencio.
export async function listarTodosLosItemsActivos(cuentaIdExterna: string, token: string): Promise<ResultadoListadoActivos> {
  const ids: string[] = [];
  let offset = 0;
  while (true) {
    let pagina;
    try {
      pagina = await listarItemsActivosMl(cuentaIdExterna, token, offset, TAMANO_PAGINA_ITEMS);
    } catch (error) {
      if (ids.length > 0) return { ids, catalogoIncompleto: true };
      throw error;
    }
    ids.push(...pagina.ids);
    if (pagina.ids.length < TAMANO_PAGINA_ITEMS || ids.length >= pagina.totalCatalogo) break;
    offset += TAMANO_PAGINA_ITEMS;
  }
  return { ids, catalogoIncompleto: false };
}

// Code review real (rama fix-promociones-buscar, Refs #44) — antes
// esta función devolvía `null` para "sin promos" Y para cualquier
// fallo de leerPromocionesItemMl (403/401/5xx), exactamente igual —
// río abajo (buscarPromocionesCuenta) no podía distinguir un catálogo
// sano sin promociones activas de una cuenta sin el scope de
// Promociones. Ahora el resultado trae el motivo real, para que el
// llamador pueda contar cada caso y decidir si la cuenta entera hay
// que frenarla (ver UMBRAL_SIN_PERMISO_PROMOCIONES).
export type ResultadoItemConPromociones =
  | { estado: "sin_promos" }
  | { estado: "con_promos"; item: ItemConPromociones }
  | { estado: "sin_permiso" }
  | { estado: "no_autorizado" }
  | { estado: "otro_error" };

export async function leerPromocionesDeItem(
  itemId: string,
  cuentaMlId: string,
  nickname: string,
  token: string
): Promise<ResultadoItemConPromociones> {
  const resultado = await leerPromocionesItemMl(itemId, token);
  if (resultado.estado === "sin_permiso") return { estado: "sin_permiso" };
  if (resultado.estado === "no_autorizado") return { estado: "no_autorizado" };
  if (resultado.estado === "otro_error") return { estado: "otro_error" };
  if (resultado.promociones.length === 0) return { estado: "sin_promos" };

  const detalle = await leerItemParaPromocionMl(itemId, token);
  return {
    estado: "con_promos",
    item: {
      itemId,
      cuentaMlId,
      nickname,
      tituloProducto: detalle?.title ?? null,
      thumbnail: detalle?.thumbnail ?? null,
      skuCodigo: detalle?.skuCodigo ?? null,
      tieneVariantes: detalle?.tieneVariantes ?? false,
      skuVariantesDistintas: detalle?.skuVariantesDistintas ?? false,
      promociones: resultado.promociones,
    },
  };
}
