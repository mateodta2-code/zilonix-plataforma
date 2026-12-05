import {
  LimiteMercadoLibreError,
  MlNoAutorizadoError,
  MlNoDisponibleError,
  MlSinPermisoAppError,
  pedirLecturaMl,
  type RespuestaLecturaMl,
} from "@/lib/ml/cliente";

// Gastos de Mercado Libre que Seller no cuenta en ningún lado (fase 1:
// solo leer y mostrar). Mercado Pago solo muestra el débito "Facturas
// vencidas de Mercado Libre", sin detalle; el detalle vive en la API de
// Reportes de Facturación (developers.mercadolibre.com.co/es_co/provisiones,
// revisada el 2026-12-03):
// - /billing/integration/periods/key/{KEY}/group/ML/full/details →
//   cargos de Fulfillment, con `fulfillment_info.type` (WAREHOUSING, AGING…).
// - /billing/integration/periods/key/{KEY}/group/ML/details → el resto
//   (cargo por venta, envíos, publicidad, publicaciones…).
// Ambas paginan con `limit` (máx. 1000) y `from_id` = `last_id` de la
// respuesta anterior. La doc pide consumo secuencial y advierte de 429
// por IP: por eso una cuenta, un periodo y una página a la vez, sin
// Promise.all.

export const PATRON_PERIODO = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const LIMITE_PAGINA = 1000;
// Tope de seguridad: 30 páginas × 1000 = 30.000 detalles por consulta.
// Si se llega, la lectura queda marcada incompleta en vez de seguir.
const MAX_PAGINAS = 30;

export type DocumentoFacturacion = "BILL" | "CREDIT_NOTE";
const DOCUMENTOS: DocumentoFacturacion[] = ["BILL", "CREDIT_NOTE"];

export type OrigenCargoMl = "full" | "ml";

// Un cargo ya normalizado, con el signo aplicado: negativo si es nota de
// crédito o bonificación (resta), positivo si es un cobro.
export type CargoMl = {
  idCargo: string; // `${origen}:${detail_id}` — estable entre lecturas
  detailId: string;
  origen: OrigenCargoMl;
  documento: DocumentoFacturacion;
  fecha: string | null; // creation_date_time tal como llega (hora local de ML)
  subtipo: string | null; // charge_info.detail_sub_type (CV, CXD, PADS, CFCB…)
  tipoDetalle: string | null; // charge_info.detail_type (CHARGE, BONUS…)
  tipoFull: string | null; // fulfillment_info.type, solo origen "full"
  detalle: string | null; // charge_info.transaction_detail
  // charge_info.detail_amount con signo. La doc no dice si incluye IVA:
  // se confirma contra una factura real antes de la fase 2 (guardar).
  monto: number;
  moneda: string | null;
  ordenId: string | null;
  envioId: string | null;
};

export type EstadoLecturaFacturacion = "completa" | "incompleta";

export type LecturaFacturacionMl = {
  estado: EstadoLecturaFacturacion;
  avisos: string[];
  cargos: CargoMl[];
};

export const MENSAJE_SIN_PERMISO_FACTURACION = "La cuenta no tiene permiso de facturación; reconéctala en Seller";
export const MENSAJE_LIMITE_FACTURACION = "Mercado Libre está limitando las consultas de facturación; espera un minuto y vuelve a consultar.";

// Error con un texto fijo para la pantalla. Nunca lleva el cuerpo de la
// respuesta de Mercado Libre (puede traer ids de la cuenta).
export class FacturacionMlError extends Error {
  readonly motivo: "sin_permiso" | "limite" | "no_autorizado" | "no_disponible" | "respuesta";
  constructor(motivo: FacturacionMlError["motivo"], mensaje: string) {
    super(mensaje);
    this.name = "FacturacionMlError";
    this.motivo = motivo;
  }
}

// --- Normalización (pura) ---

type Objeto = Record<string, unknown>;
const esObjeto = (v: unknown): v is Objeto => typeof v === "object" && v !== null && !Array.isArray(v);
const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const idTexto = (v: unknown): string | null =>
  typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" && v.trim() ? v.trim() : null;

function numero(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

// Signo: una nota de crédito, una bonificación o la cancelación de un
// espacio Full devuelven plata — restan. Se toma el valor absoluto y se
// aplica el signo una sola vez, así no importa si ML ya lo manda negativo.
export function signoCargo(documento: DocumentoFacturacion, tipoDetalle: string | null, tipoFull: string | null): 1 | -1 {
  if (documento === "CREDIT_NOTE") return -1;
  if (tipoDetalle && tipoDetalle.toUpperCase() === "BONUS") return -1;
  if (tipoFull === "SPACE_CANCELLATION") return -1;
  return 1;
}

export function normalizarDetalleMl(fila: unknown, origen: OrigenCargoMl, documento: DocumentoFacturacion): CargoMl | null {
  if (!esObjeto(fila) || !esObjeto(fila.charge_info)) return null;
  const cobro = fila.charge_info;
  const detailId = idTexto(cobro.detail_id);
  const montoCrudo = numero(cobro.detail_amount);
  if (!detailId || montoCrudo === null) return null;

  const full = esObjeto(fila.fulfillment_info) ? fila.fulfillment_info : null;
  const tipoFull = full ? texto(full.type)?.toUpperCase() ?? null : null;
  const tipoDetalle = texto(cobro.detail_type);

  const ventas = Array.isArray(fila.sales_info) ? fila.sales_info.filter(esObjeto) : [];
  const envio = esObjeto(fila.shipping_info) ? fila.shipping_info : null;
  const moneda = esObjeto(fila.currency_info) ? texto(fila.currency_info.currency_id) : null;

  return {
    idCargo: `${origen}:${detailId}`,
    detailId,
    origen,
    documento,
    fecha: texto(cobro.creation_date_time),
    subtipo: texto(cobro.detail_sub_type)?.toUpperCase() ?? null,
    tipoDetalle,
    tipoFull,
    detalle: texto(cobro.transaction_detail),
    monto: Math.abs(montoCrudo) * signoCargo(documento, tipoDetalle, tipoFull),
    moneda,
    ordenId: ventas.map((v) => idTexto(v.order_id)).find((id) => id !== null) ?? null,
    envioId: envio ? idTexto(envio.shipping_id) : null,
  };
}

// Siguiente from_id: el `last_id` que manda ML; si no viene, el mayor
// detail_id de la página (orden por ID ascendente, el default de la API).
export function siguienteFromId(data: Objeto, filas: unknown[]): string | null {
  const ultimo = idTexto(data.last_id);
  if (ultimo) return ultimo;
  let mayor: bigint | null = null;
  for (const fila of filas) {
    const id = esObjeto(fila) && esObjeto(fila.charge_info) ? idTexto(fila.charge_info.detail_id) : null;
    if (id && /^\d+$/.test(id) && (mayor === null || BigInt(id) > mayor)) mayor = BigInt(id);
  }
  return mayor === null ? null : mayor.toString();
}

// --- Lectura (una cuenta, un periodo) ---

function traducirError(error: unknown): never {
  if (error instanceof MlSinPermisoAppError) throw new FacturacionMlError("sin_permiso", MENSAJE_SIN_PERMISO_FACTURACION);
  if (error instanceof LimiteMercadoLibreError) throw new FacturacionMlError("limite", MENSAJE_LIMITE_FACTURACION);
  if (error instanceof MlNoAutorizadoError) throw new FacturacionMlError("no_autorizado", error.message);
  if (error instanceof MlNoDisponibleError) throw new FacturacionMlError("no_disponible", error.message);
  throw error;
}

const RUTA_POR_ORIGEN: Record<OrigenCargoMl, string> = {
  full: "/group/ML/full/details",
  ml: "/group/ML/details",
};

async function leerGrupo(
  token: string,
  periodo: string,
  origen: OrigenCargoMl,
  documento: DocumentoFacturacion,
  lectura: LecturaFacturacionMl
): Promise<void> {
  const ruta = `/billing/integration/periods/key/${periodo}${RUTA_POR_ORIGEN[origen]}`;
  const nombre = origen === "full" ? "Full" : "Mercado Libre";
  let fromId = "0";
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    let resp: RespuestaLecturaMl<unknown>;
    try {
      resp = await pedirLecturaMl<unknown>(ruta, token, {
        // sort_by=ID&order_by=ASC: la doc de buenas prácticas lo pide para que
        // from_id = last_id pagine sin saltos ni duplicados.
        query: `?document_type=${documento}&limit=${LIMITE_PAGINA}&from_id=${fromId}&sort_by=ID&order_by=ASC`,
      });
    } catch (error) {
      traducirError(error);
    }
    if (!resp.ok) {
      // 404: el periodo todavía no tiene detalle de este grupo. No es un error.
      if (resp.status === 404) return;
      throw new FacturacionMlError("respuesta", `Mercado Libre respondió ${resp.status} al leer la facturación ${nombre}.`);
    }
    const data = esObjeto(resp.data) ? resp.data : {};
    const filas = Array.isArray(data.results) ? data.results : [];
    const errores = Array.isArray(data.errors) ? data.errors.length : 0;
    if (resp.status === 206 || errores > 0) {
      lectura.estado = "incompleta";
      lectura.avisos.push(`Mercado Libre entregó incompleto el detalle ${nombre} (${documento === "BILL" ? "facturas" : "notas de crédito"}); vuelve a consultar más tarde.`);
    }
    for (const fila of filas) {
      const cargo = normalizarDetalleMl(fila, origen, documento);
      if (cargo) lectura.cargos.push(cargo);
    }
    if (filas.length < LIMITE_PAGINA) return;
    const siguiente = siguienteFromId(data, filas);
    if (!siguiente || siguiente === fromId) return;
    fromId = siguiente;
  }
  lectura.estado = "incompleta";
  lectura.avisos.push(`El detalle ${nombre} tiene más de ${MAX_PAGINAS * LIMITE_PAGINA} registros; se muestra solo una parte.`);
}

// Lee Full y el resto de ML para un periodo (KEY = primer día del mes).
// Si un mismo detail_id llega por las dos rutas, queda el de Full (trae
// fulfillment_info, que es lo que sirve para clasificar).
export async function leerFacturacionMl(token: string, periodo: string): Promise<LecturaFacturacionMl> {
  if (!PATRON_PERIODO.test(periodo)) throw new Error("Periodo inválido — no se llamó a Mercado Libre.");
  const lectura: LecturaFacturacionMl = { estado: "completa", avisos: [], cargos: [] };
  for (const origen of ["full", "ml"] as const) {
    for (const documento of DOCUMENTOS) {
      await leerGrupo(token, periodo, origen, documento, lectura);
    }
  }
  const vistos = new Set<string>();
  lectura.cargos = lectura.cargos.filter((c) => {
    const clave = `${c.documento}:${c.detailId}`;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
  return lectura;
}
