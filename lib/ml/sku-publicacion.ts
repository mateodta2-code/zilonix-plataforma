// Issue #128 — SKU de las publicaciones de Mercado Libre, leído de ML y
// guardado en publicaciones.sku_ml + publicaciones_variaciones. Lo usan
// la importación inicial (lib/ml/importacion.ts) y el trabajo
// «Actualizar SKU desde ML» (lib/trabajos/actualizarSkuPublicacionesMl.ts).
//
// - Toda llamada a ML pasa por pedirLecturaMl (lib/ml/cliente.ts). Nunca
//   se loguea un token ni el cuerpo de ML.
// - Prioridad de SKU (la de leerItemParaPromocionMl y costos-item, ya en
//   producción): atributo SELLER_SKU, luego seller_custom_field, en el
//   ítem y en cada variación (lib/ml/sku-variacion.ts).
// - Con variaciones de SKU distinto, sku_ml queda null: nunca se adivina
//   uno. Las filas de variación se guardan igual.
// - Nunca escribe publicaciones.sku_id: enlazar al inventario dispara la
//   sincronización de stock (lib/trabajos/sincronizarStockMl.ts), y eso
//   lo decide una persona en /panel/sku/sin-vincular.

import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasMl, publicaciones, publicacionesVariaciones } from "@/db/schema";
import {
  cuerpoItemUsableMl,
  LimiteMercadoLibreError,
  leerItemsBulkMl,
  MlNoAutorizadoError,
  MlNoDisponibleError,
  MlSinPermisoAppError,
  PATRON_ID_PRODUCTO_O_ITEM,
  pedirLecturaMl,
  type RespuestaLecturaMl,
} from "@/lib/ml/cliente";
import { msDeReintento429 } from "@/lib/ml/reintento-429";
import { skuDeAtributosMl, skuDeVariacionMl } from "@/lib/ml/sku-variacion";
import { normalizarSkuCodigo } from "@/lib/sku-normalizar";

export const TAMANO_LOTE_ITEMS_SKU = 20;
const CAMPOS_ITEM = ["id", "title", "price", "available_quantity", "seller_custom_field", "attributes", "variations"];
const ATRIBUTOS = CAMPOS_ITEM.join(",");
const REINTENTOS_429 = 4;
const ESPERA_BASE_429_MS = 1_000;

// Issue #828 — un código por causa (ultimo_error_sku_ml es text, sin
// migración): mp_404 se separa de mp_http (el «otro»).
export type CodigoErrorSkuMl = "mp_401" | "mp_403" | "mp_404" | "mp_429" | "mp_http" | "mp_red";

// Motivo en español claro, para el aviso y el resumen de la pantalla.
export const MOTIVO_ERROR_SKU_ML: Record<CodigoErrorSkuMl, string> = {
  mp_401: "hay que reconectar la cuenta (401)",
  mp_403: "Mercado Libre negó el acceso (403)",
  mp_404: "Mercado Libre no encontró la publicación (404)",
  mp_429: "Mercado Libre pidió esperar (429)",
  mp_red: "Mercado Libre no respondió (red o caída)",
  mp_http: "respuesta inesperada de Mercado Libre",
};

export function motivoErrorSkuMl(codigo: string): string {
  return codigo in MOTIVO_ERROR_SKU_ML ? MOTIVO_ERROR_SKU_ML[codigo as CodigoErrorSkuMl] : "error desconocido";
}

function codigoPorStatus(status: number | null): CodigoErrorSkuMl {
  if (status === 401) return "mp_401";
  if (status === 403) return "mp_403";
  if (status === 404) return "mp_404";
  if (status === 429) return "mp_429";
  if (status !== null && status >= 500) return "mp_red";
  return "mp_http";
}

// Antes los fallos ítem por ítem no dejaban rastro en los logs (#828).
// Solo status y el code corto de ML: nunca token, cuerpo ni ids de cuenta.
function registrarFalloItem(status: number | string, codigoMl: string | null): void {
  console.warn(`[sku-ml] lectura de ítem falló — ${status}${codigoMl ? ` ${codigoMl.slice(0, 60)}` : ""}`);
}

// Issue #828 — fila de /items/bulk que no se pudo leer: status (o
// «sin_status») y los nombres de campo, ya filtrados y ordenados por
// filaItemsBulkMl. Sin valores, cuerpo, token ni ids. Una vez por forma
// distinta en cada corrida, para no repetir 254 líneas iguales.
function registrarFilaNoEntendida(status: number | null, claves: string[], yaLogueadas: Set<string>): void {
  const firma = `${status ?? "sin_status"}|${claves.join(",")}`;
  if (yaLogueadas.has(firma)) return;
  yaLogueadas.add(firma);
  console.warn(`[sku-ml] fila de /items/bulk no entendida — ${status ?? "sin_status"} claves=${claves.join(",") || "(ninguna)"}`);
}

export type VariacionSkuMl ={ variationIdExterno: string; sku: string | null };

export type ItemSkuMl = {
  id: string;
  titulo: string | null;
  precio: number | null;
  stock: number | null;
  skuMl: string | null;
  variaciones: VariacionSkuMl[];
};

export type Esperar = (ms: number) => Promise<void>;
const esperarDeVerdad: Esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizarOpcional(valor: string | null): string | null {
  if (!valor) return null;
  try {
    return normalizarSkuCodigo(valor);
  } catch {
    return null;
  }
}

function textoLimpio(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

// Cuerpo de GET /items/{id} (o body de una fila del multiget) → SKU del
// ítem y de cada variación. Función pura.
export function itemSkuDesdeCuerpoMl(cuerpo: unknown): ItemSkuMl | null {
  if (!cuerpo || typeof cuerpo !== "object") return null;
  const b = cuerpo as Record<string, unknown>;
  if (typeof b.id !== "string" || !b.id) return null;

  const variaciones: VariacionSkuMl[] = [];
  if (Array.isArray(b.variations)) {
    for (const v of b.variations as { id?: unknown }[]) {
      if (!v || (typeof v.id !== "number" && typeof v.id !== "string")) continue;
      // Un id repetido violaría el único (publicacion_id, variation_id_externo).
      if (variaciones.some((x) => x.variationIdExterno === String(v.id))) continue;
      variaciones.push({ variationIdExterno: String(v.id), sku: normalizarOpcional(skuDeVariacionMl(v)) });
    }
  }

  const skuItem = normalizarOpcional(skuDeAtributosMl(b.attributes) ?? textoLimpio(b.seller_custom_field));
  let skuMl: string | null;
  if (variaciones.length === 0) {
    skuMl = skuItem;
  } else {
    const distintos = new Set(variaciones.map((v) => v.sku).filter((s): s is string => s !== null));
    const todasConSku = variaciones.every((v) => v.sku !== null);
    if (distintos.size === 0) skuMl = skuItem; // ninguna variación trae SKU propio: el del ítem
    else if (distintos.size === 1 && todasConSku) skuMl = [...distintos][0]!;
    else skuMl = null; // SKUs distintos (o mezcla con y sin): no se adivina
  }

  return {
    id: b.id,
    titulo: typeof b.title === "string" ? b.title : null,
    precio: typeof b.price === "number" ? b.price : null,
    stock: typeof b.available_quantity === "number" ? b.available_quantity : null,
    skuMl,
    variaciones,
  };
}

export function codigoErrorSkuMl(error: unknown): CodigoErrorSkuMl {
  if (error instanceof MlNoAutorizadoError) return "mp_401";
  if (error instanceof MlSinPermisoAppError) return "mp_403";
  if (error instanceof LimiteMercadoLibreError) return "mp_429";
  if (error instanceof MlNoDisponibleError) return "mp_red";
  return "mp_http";
}

async function conReintento429<T>(pedir: () => Promise<T>, esperar: Esperar): Promise<T> {
  for (let intento = 0; ; intento++) {
    try {
      return await pedir();
    } catch (error) {
      if (!(error instanceof LimiteMercadoLibreError) || intento >= REINTENTOS_429) throw error;
      await esperar(msDeReintento429(ESPERA_BASE_429_MS * 2 ** intento, error.retryAfterMs ?? null));
    }
  }
}

function leerConReintento<T>(ruta: string, token: string, query: string, esperar: Esperar): Promise<RespuestaLecturaMl<T>> {
  return conReintento429(() => pedirLecturaMl<T>(ruta, token, { query }), esperar);
}

// Un ítem solo, con include_attributes=all (el SELLER_SKU de las
// variaciones solo llega así).
async function leerItem(id: string, token: string, esperar: Esperar): Promise<{ item: ItemSkuMl } | { error: CodigoErrorSkuMl }> {
  try {
    let resp = await leerConReintento<unknown>(`/items/${id}`, token, `?attributes=${ATRIBUTOS}&include_attributes=all`, esperar);
    // Mismo criterio que el lote: si ML rechaza include_attributes, se
    // repite sin él (se pierde solo el SELLER_SKU de las variaciones).
    if (!resp.ok && resp.status === 400) resp = await leerConReintento<unknown>(`/items/${id}`, token, `?attributes=${ATRIBUTOS}`, esperar);
    if (!resp.ok) {
      registrarFalloItem(resp.status, resp.error.code);
      return { error: codigoPorStatus(resp.status) };
    }
    const item = itemSkuDesdeCuerpoMl(resp.data);
    if (!item) registrarFalloItem(200, "cuerpo_sin_id");
    return item ? { item } : { error: "mp_http" };
  } catch (error) {
    // 401 y 429 agotado cortan toda la corrida: el llamador decide.
    if (error instanceof MlNoAutorizadoError || error instanceof LimiteMercadoLibreError) throw error;
    const codigo = codigoErrorSkuMl(error);
    registrarFalloItem(codigo === "mp_403" ? 403 : codigo === "mp_red" ? "red" : "otro", error instanceof MlSinPermisoAppError ? error.codigoPolitica : null);
    return { error: codigo };
  }
}

export type LecturaSkusMl = { items: Map<string, ItemSkuMl>; errores: Map<string, CodigoErrorSkuMl> };

// GET /items/bulk de a 20 (issue #828: /items?ids= quedó deprecado y
// responde 403). 400 en el lote → se repite sin include_attributes y,
// a los ítems con alguna variación sin SKU, se les pide el ítem solo con
// include_attributes=all. 403 en el lote → uno por uno (mismo criterio
// que rellenarImagenesPedidos). 429 se reintenta; agotado, se propaga
// (igual que 401) para que el llamador corte y la próxima corrida retome.
export async function leerSkusPublicacionesMl(token: string, ids: string[], opciones: { esperar?: Esperar } = {}): Promise<LecturaSkusMl> {
  const esperar = opciones.esperar ?? esperarDeVerdad;
  const validos = [...new Set(ids.filter((id) => PATRON_ID_PRODUCTO_O_ITEM.test(id)))];
  const items = new Map<string, ItemSkuMl>();
  const errores = new Map<string, CodigoErrorSkuMl>();
  const firmasLogueadas = new Set<string>();

  for (let i = 0; i < validos.length; i += TAMANO_LOTE_ITEMS_SKU) {
    const lote = validos.slice(i, i + TAMANO_LOTE_ITEMS_SKU);
    let conIncludeAll = true;
    let resp: Awaited<ReturnType<typeof leerItemsBulkMl>>;
    try {
      resp = await conReintento429(() => leerItemsBulkMl(lote, token, CAMPOS_ITEM, { includeAttributesAll: true }), esperar);
      if (!resp.ok && resp.status === 400) {
        conIncludeAll = false;
        resp = await conReintento429(() => leerItemsBulkMl(lote, token, CAMPOS_ITEM), esperar);
      }
    } catch (error) {
      if (error instanceof MlSinPermisoAppError) {
        for (const id of lote) {
          const r = await leerItem(id, token, esperar);
          if ("item" in r) items.set(id, r.item);
          else errores.set(id, r.error);
        }
        continue;
      }
      if (error instanceof MlNoDisponibleError) {
        for (const id of lote) errores.set(id, "mp_red");
        continue;
      }
      throw error;
    }

    if (!resp.ok) {
      registrarFalloItem(resp.status, resp.error.code);
      for (const id of lote) errores.set(id, codigoPorStatus(resp.status));
      continue;
    }
    const vistos = new Set<string>();
    for (const fila of resp.data) {
      // Issue #828 — sin status numérico pero con un ítem legible del lote
      // se toma como 200 (filaItemsBulkMl ya puso en body el ítem crudo de
      // la raíz, si vino así).
      // Un body con solo id (sin campos de ítem) no cuenta aunque el sobre
      // diga 200: va al respaldo GET /items/{id} de abajo, nunca se guarda
      // como leído con SKU vacío.
      const item = (fila.status === 200 || fila.status === null) && cuerpoItemUsableMl(fila.body) ? itemSkuDesdeCuerpoMl(fila.body) : null;
      if (!item || !lote.includes(item.id)) {
        if (fila.status !== null && fila.status !== 200) {
          // Fila con error propio (p. ej. status_code 404): código por causa.
          if (fila.id && lote.includes(fila.id) && !vistos.has(fila.id)) {
            registrarFalloItem(fila.status, null);
            errores.set(fila.id, codigoPorStatus(fila.status));
          }
        } else {
          // Fila que no se entiende: queda sin ver y va al respaldo uno a
          // uno de abajo. Solo status y nombres de campo, nunca valores.
          registrarFilaNoEntendida(fila.status, fila.claves, firmasLogueadas);
        }
        continue;
      }
      errores.delete(item.id);
      vistos.add(item.id);
      if (!conIncludeAll && item.variaciones.some((v) => v.sku === null)) {
        const r = await leerItem(item.id, token, esperar);
        if ("item" in r) items.set(item.id, r.item);
        else items.set(item.id, item); // lo que se pudo leer sin include_attributes
        continue;
      }
      items.set(item.id, item);
    }
    // Issue #828 — antes, un ítem del lote 2xx sin cuerpo legible quedaba
    // directo en mp_http (254 de 254 en JCR). Ahora se pide solo por
    // GET /items/{id}; mp_http únicamente si ese respaldo también falla.
    for (const id of lote) {
      if (vistos.has(id) || errores.has(id)) continue;
      const r = await leerItem(id, token, esperar);
      if ("item" in r && r.item.id === id) items.set(id, r.item);
      else errores.set(id, "error" in r ? r.error : "mp_http");
    }
  }
  return { items, errores };
}

// Persiste lo leído de una publicación: sku_ml, fecha de lectura y las
// variaciones (reemplazo completo). Limpia el último error. empresa_id
// explícito además de RLS.
export async function guardarSkuPublicacion(empresaId: string, publicacionId: string, item: Pick<ItemSkuMl, "skuMl" | "variaciones">): Promise<void> {
  await dbComoEmpresa(empresaId, async (tx) => {
    const actualizadas = await tx
      .update(publicaciones)
      .set({ skuMl: item.skuMl, skuMlSincronizadoTs: new Date(), ultimoErrorSkuMl: null })
      .where(and(eq(publicaciones.empresaId, empresaId), eq(publicaciones.id, publicacionId)))
      .returning({ id: publicaciones.id });
    if (actualizadas.length === 0) return;
    await tx
      .delete(publicacionesVariaciones)
      .where(and(eq(publicacionesVariaciones.empresaId, empresaId), eq(publicacionesVariaciones.publicacionId, publicacionId)));
    if (item.variaciones.length > 0) {
      await tx.insert(publicacionesVariaciones).values(
        item.variaciones.map((v) => ({ empresaId, publicacionId, variationIdExterno: v.variationIdExterno, sku: v.sku }))
      );
    }
  });
}

// Deja el código corto del fallo sin tocar lo último que sí se leyó.
export async function guardarErrorSkuPublicacion(empresaId: string, publicacionId: string, codigo: CodigoErrorSkuMl): Promise<void> {
  await dbComoEmpresa(empresaId, (tx) =>
    tx
      .update(publicaciones)
      .set({ ultimoErrorSkuMl: codigo })
      .where(and(eq(publicaciones.empresaId, empresaId), eq(publicaciones.id, publicacionId)))
  );
}

// Publicaciones de cuentas ML activas cuyo SKU todavía no se leyó con
// éxito (sku_ml_sincronizado_ts null). Lo que falta para el botón «Seguir
// leyendo (quedan N)» de /panel/sku/sin-vincular.
export async function contarSkuSinLeer(empresaId: string): Promise<number> {
  const [{ total }] = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(publicaciones)
      .innerJoin(cuentasMl, and(eq(cuentasMl.id, publicaciones.cuentaMlId), eq(cuentasMl.empresaId, publicaciones.empresaId)))
      .where(and(eq(publicaciones.empresaId, empresaId), isNull(publicaciones.skuMlSincronizadoTs), isNull(cuentasMl.desconectadaTs)))
  );
  return total;
}

// Issue #828 — conteo de los errores guardados, por código, para que la
// pantalla muestre el motivo real en vez de un contador que no baja.
// Solo publicaciones de cuentas activas que siguen sin SKU leído.
export async function resumirErroresSkuMl(empresaId: string): Promise<{ codigo: string; total: number }[]> {
  const filas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select({ codigo: publicaciones.ultimoErrorSkuMl, total: sql<number>`count(*)`.mapWith(Number) })
      .from(publicaciones)
      .innerJoin(cuentasMl, and(eq(cuentasMl.id, publicaciones.cuentaMlId), eq(cuentasMl.empresaId, publicaciones.empresaId)))
      .where(
        and(
          eq(publicaciones.empresaId, empresaId),
          isNull(publicaciones.skuMlSincronizadoTs),
          isNotNull(publicaciones.ultimoErrorSkuMl),
          isNull(cuentasMl.desconectadaTs)
        )
      )
      .groupBy(publicaciones.ultimoErrorSkuMl)
  );
  return filas
    .filter((f): f is { codigo: string; total: number } => f.codigo !== null)
    .sort((x, y) => y.total - x.total || x.codigo.localeCompare(y.codigo));
}

export type ErroresPorCodigoSkuMl = Partial<Record<CodigoErrorSkuMl, number>>;

function motivoDominante(errores: ErroresPorCodigoSkuMl | undefined): string | null {
  let mejor: CodigoErrorSkuMl | null = null;
  for (const [codigo, total] of Object.entries(errores ?? {}) as [CodigoErrorSkuMl, number][]) {
    if (total > 0 && (mejor === null || total > (errores![mejor] ?? 0))) mejor = codigo;
  }
  return mejor ? MOTIVO_ERROR_SKU_ML[mejor] : null;
}

// Texto para el aviso de /panel/sku/sin-vincular. Función pura.
// Issue #828 — antes, con 0 leídas y 500 con error, salía en verde «vuelve
// a pulsar». Ahora: 0 actualizadas → siempre rojo con el motivo dominante;
// y cualquier error se nombra aunque queden pendientes.
export function mensajeActualizarSku(r: {
  revisadas: number;
  actualizadas: number;
  conError: number;
  cortada: "429" | "401" | null;
  pendientes: number;
  errores?: ErroresPorCodigoSkuMl;
}): { clave: "ok" | "error"; texto: string } {
  if (r.revisadas === 0) return { clave: "ok", texto: "No hay publicaciones de Mercado Libre para revisar." };
  const motivo = motivoDominante(r.errores);
  const partes = [
    r.conError > 0
      ? `SKU leído en ${r.actualizadas} de ${r.revisadas}; ${r.conError} con error${motivo ? ` (${motivo})` : ""}.`
      : `SKU leído en ${r.actualizadas} de ${r.revisadas}.`,
  ];
  if (r.cortada === "401") partes.push("Una cuenta de Mercado Libre necesita reconectarse (Conectar ML).");
  if (r.cortada === "429") partes.push("Mercado Libre pidió esperar unos minutos.");
  const nadaLeido = r.actualizadas === 0;
  if (r.pendientes > 0) partes.push(nadaLeido ? `Quedan ${r.pendientes} sin leer.` : `Quedan ${r.pendientes}: vuelve a pulsar para seguir.`);
  if (r.conError > 0 && r.pendientes === 0) partes.push("Vuelve a intentarlo más tarde.");
  const conProblema = nadaLeido || r.cortada !== null || (r.conError > 0 && r.pendientes === 0);
  return { clave: conProblema ? "error" : "ok", texto: partes.join(" ") };
}
