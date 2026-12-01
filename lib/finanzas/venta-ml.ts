// Issue #130 (Z-FIN-08) — de la respuesta de Mercado Libre a los datos
// financieros de una venta. Función pura (sin base, sin red): la usa
// lib/ml/ventas-finanzas.ts después de leer la orden, su envío y las
// publicaciones.
//
// Campos (hallazgos del Zilonix OS, comentario de Sharel del 22-oct en
// #129/#130; se ratifican en staging en #122):
// - valor_venta = suma de transaction_amount de los pagos aprobados
//   (también los que después se reembolsaron), SIN restar reembolsos.
// - reembolsos = suma de transaction_amount_refunded de esos pagos.
// - comision_ml: sale del DETALLE de la orden (GET /orders/{id}, que
//   pide lib/ml/ventas-finanzas.ts). El listado /orders/search trae
//   marketplace_fee vacío o en 0 (Sharel en #123, 22-oct), y por eso la
//   comisión salía en $0 (#131). Se usa la suma de marketplace_fee de
//   esos pagos si da > 0; si no, la de order_items[].sale_fee × quantity
//   (sale_fee es la comisión POR UNIDAD); si ninguna trae dato, null
//   (nunca un $0 inventado: así salta el aviso comision_sin_dato).
// - flete_ml = suma de `cost` de los senders de /shipments/{id}/costs.
//   Flex = $0 (regla del OS: ML lo revierte después).
// - forma de entrega = logistic_type del envío, nunca el prefijo del SKU.
// - SKU = item.seller_sku; si viene vacío y la línea trae variation_id,
//   el de esa variación de la publicación (seller_sku o su atributo
//   SELLER_SKU; issue #128, JCR: con variaciones el SKU vive en la
//   variación y la venta quedaba sin SKU); si no, el atributo SELLER_SKU
//   de la publicación. seller_custom_field no se usa.
// - Montos: los números del JSON pasan a texto decimal sin aritmética
//   de float (lib/numeros/normalizar-decimal.ts).

import { aEscala, textoDeNumeroJson } from "@/lib/numeros/normalizar-decimal";
import { aCentavos, desdeCentavos, type FormaEntrega } from "./utilidad-venta";

const CERO = BigInt(0);

export type OrdenMl = {
  id: number | string;
  date_created: string;
  status: string;
  total_amount: number;
  currency_id: string;
  pack_id?: number | string | null;
  shipping?: { id?: number | string | null } | null;
  payments?: {
    // id y money_release_status: para la fecha de liberación (lib/ml/liberacion.ts).
    id?: number | string | null;
    money_release_status?: string | null;
    status?: string;
    date_approved?: string | null;
    transaction_amount?: number | null;
    transaction_amount_refunded?: number | null;
    marketplace_fee?: number | null;
  }[];
  order_items?: {
    item?: { id?: string; title?: string | null; seller_sku?: string | null; variation_id?: number | string | null };
    quantity?: number;
    unit_price?: number;
    // Comisión de ML por unidad (detalle de la orden).
    sale_fee?: number | null;
  }[];
};

export type EnvioMl = {
  logistic_type?: string | null;
  // Documentado por ML como { city: { id, name }, state: { id, name } };
  // se lee con cuidado (unknown) porque no está confirmado con datos reales.
  receiver_address?: unknown;
  status_history?: { date_shipped?: string | null; date_delivered?: string | null } | null;
};

export type CostosEnvioMl = { senders?: { cost?: number | null }[] | null };

// Lo que se sabe de cada publicación por /items?ids=.
// skuPorVariacion: variation_id → SKU de esa variación (solo las que traen uno).
export type PublicacionVentaMl = { imagenUrl: string | null; sellerSku: string | null; skuPorVariacion?: ReadonlyMap<string, string> };

export type LineaVentaMl = {
  itemIdExterno: string;
  // Tal cual vino (sin normalizar); la escritura lo normaliza.
  skuCodigo: string | null;
  cantidad: number;
  precioUnitario: string;
  titulo: string;
  imagenUrl: string | null;
};

export type VentaMl = {
  pedidoIdExterno: string;
  fecha: Date;
  total: string;
  moneda: string;
  estado: string;
  formaEntrega: FormaEntrega;
  logisticTypeMl: string | null;
  fechaPagoAprobado: Date | null;
  valorVenta: string;
  reembolsos: string;
  comisionMl: string | null;
  fleteMl: string | null;
  cancelada: boolean;
  shipmentIdExterno: string | null;
  packIdExterno: string | null;
  fechaDespacho: Date | null;
  fechaEntrega: Date | null;
  envioCiudad?: string | null;
  envioDepartamento?: string | null;
  lineas: LineaVentaMl[];
};

export function formaEntregaDeLogistica(logisticType: string | null | undefined): FormaEntrega {
  switch (logisticType) {
    case "fulfillment":
      return "full_ml";
    case "self_service":
      return "flex";
    case "cross_docking":
    case "xd_drop_off":
    case "drop_off":
      return "agencia";
    default:
      return "desconocida";
  }
}

export function montoDeJson(valor: number | null | undefined): string | null {
  if (typeof valor !== "number" || !Number.isFinite(valor)) return null;
  return aEscala(textoDeNumeroJson(valor), 2, { origenJson: true });
}

function sumarMontos(valores: (string | null)[]): string | null {
  const presentes = valores.filter((v): v is string => v !== null);
  if (presentes.length === 0) return null;
  return desdeCentavos(presentes.reduce((s, v) => s + aCentavos(v), CERO));
}

function cantidadDe(valor: number | undefined): number {
  return typeof valor === "number" && Number.isInteger(valor) && valor > 0 ? valor : 1;
}

// marketplace_fee de los pagos si suma > 0; si no, sale_fee × cantidad
// de los ítems; si tampoco viene, null.
function comisionDeOrden(pagos: NonNullable<OrdenMl["payments"]>, items: NonNullable<OrdenMl["order_items"]>): string | null {
  const dePagos = sumarMontos(pagos.map((p) => montoDeJson(p.marketplace_fee)));
  if (dePagos !== null && aCentavos(dePagos) > CERO) return dePagos;
  return sumarMontos(
    items.map((item) => {
      const porUnidad = montoDeJson(item.sale_fee);
      return porUnidad === null ? null : desdeCentavos(aCentavos(porUnidad) * BigInt(cantidadDe(item.quantity)));
    })
  );
}

function fechaONull(valor: string | null | undefined): Date | null {
  if (!valor) return null;
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

function textoONull(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor).trim();
  return texto === "" ? null : texto;
}

// Nombre de un campo de receiver_address que puede venir como objeto
// { name } o como texto. Recortado a 80 caracteres: va a la base y al mapa.
function nombreLugar(valor: unknown): string | null {
  const crudo = valor && typeof valor === "object" ? (valor as Record<string, unknown>).name : valor;
  if (typeof crudo !== "string") return null;
  const texto = crudo.trim().slice(0, 80);
  return texto === "" ? null : texto;
}

// Inicio «En vivo», mapa: solo ciudad y departamento del destino.
export function destinoDeEnvio(direccion: unknown): { envioCiudad: string | null; envioDepartamento: string | null } {
  const d = direccion && typeof direccion === "object" ? (direccion as Record<string, unknown>) : {};
  return { envioCiudad: nombreLugar(d.city), envioDepartamento: nombreLugar(d.state) };
}

export function ventaDesdeMl(
  orden: OrdenMl,
  envio: EnvioMl | null,
  costosEnvio: CostosEnvioMl | null,
  publicaciones: ReadonlyMap<string, PublicacionVentaMl>
): VentaMl {
  const pagos = (orden.payments ?? []).filter((p) => p.status === "approved" || p.status === "refunded");
  const valorVenta = sumarMontos(pagos.map((p) => montoDeJson(p.transaction_amount))) ?? "0.00";
  const reembolsos = sumarMontos(pagos.map((p) => montoDeJson(p.transaction_amount_refunded))) ?? "0.00";
  const comisionMl = comisionDeOrden(pagos, orden.order_items ?? []);
  const fechasPago = pagos.map((p) => fechaONull(p.date_approved)).filter((f): f is Date => f !== null);
  const fechaPagoAprobado = fechasPago.length ? new Date(Math.min(...fechasPago.map((f) => f.getTime()))) : null;

  const logisticTypeMl = envio?.logistic_type ?? null;
  const formaEntrega = formaEntregaDeLogistica(logisticTypeMl);
  const fleteMl =
    formaEntrega === "flex" ? "0.00" : costosEnvio ? sumarMontos((costosEnvio.senders ?? []).map((s) => montoDeJson(s.cost))) : null;

  // Reembolso total: la venta no cuenta (sale de las cifras). Una
  // orden cancelada en ML tampoco.
  const valor = aCentavos(valorVenta);
  const cancelada = orden.status === "cancelled" || (valor > CERO && aCentavos(reembolsos) >= valor);

  const lineas = (orden.order_items ?? []).map((item): LineaVentaMl => {
    const itemId = String(item.item?.id ?? "");
    const publicacion = publicaciones.get(itemId);
    const cantidad = item.quantity ?? 1;
    return {
      itemIdExterno: itemId,
      skuCodigo: textoONull(item.item?.seller_sku) ?? skuDeVariacionVendida(publicacion, item.item?.variation_id) ?? publicacion?.sellerSku ?? null,
      cantidad,
      precioUnitario: montoDeJson(item.unit_price) ?? "0.00",
      titulo: textoONull(item.item?.title) ?? itemId,
      imagenUrl: publicacion?.imagenUrl ?? null,
    };
  });

  return {
    pedidoIdExterno: String(orden.id),
    fecha: new Date(orden.date_created),
    total: montoDeJson(orden.total_amount) ?? "0.00",
    moneda: orden.currency_id,
    estado: orden.status,
    formaEntrega,
    logisticTypeMl,
    fechaPagoAprobado,
    valorVenta,
    reembolsos,
    comisionMl,
    fleteMl,
    cancelada,
    shipmentIdExterno: textoONull(orden.shipping?.id),
    packIdExterno: textoONull(orden.pack_id),
    fechaDespacho: fechaONull(envio?.status_history?.date_shipped),
    fechaEntrega: fechaONull(envio?.status_history?.date_delivered),
    ...destinoDeEnvio(envio?.receiver_address),
    lineas,
  };
}

// Mercado Libre a veces entrega la miniatura con http://. Solo se sube a
// https cuando el host es *.mlstatic.com (nunca se reescribe un host ajeno).
export function imagenMlSegura(valor: unknown): string | null {
  if (typeof valor !== "string" || !valor) return null;
  if (valor.startsWith("http://")) {
    try {
      const url = new URL(valor);
      if (url.hostname === "mlstatic.com" || url.hostname.endsWith(".mlstatic.com")) {
        url.protocol = "https:";
        return url.toString();
      }
    } catch {
      return valor;
    }
  }
  return valor;
}

function imagenDeCuerpoItem(cuerpo: Record<string, unknown>): string | null {
  return imagenMlSegura(cuerpo.secure_thumbnail) ?? imagenMlSegura(cuerpo.thumbnail);
}

// Respuesta de GET /items/{id}?attributes=id,secure_thumbnail,thumbnail
// (reintento de una línea que el multiget dejó sin foto).
export function imagenDesdeItemMl(respuesta: unknown): string | null {
  if (!respuesta || typeof respuesta !== "object" || Array.isArray(respuesta)) return null;
  return imagenDeCuerpoItem(respuesta as Record<string, unknown>);
}

function skuDeVariacionVendida(publicacion: PublicacionVentaMl | undefined, variationId: number | string | null | undefined): string | null {
  if (variationId === null || variationId === undefined || !publicacion?.skuPorVariacion) return null;
  return publicacion.skuPorVariacion.get(String(variationId)) ?? null;
}

// variations[] del ítem: seller_sku de la variación o, si viene vacío, su
// atributo SELLER_SKU (mismo orden que en la orden: seller_sku primero).
function skusDeVariaciones(variaciones: unknown): Map<string, string> {
  const resultado = new Map<string, string>();
  if (!Array.isArray(variaciones)) return resultado;
  for (const v of variaciones as { id?: unknown; seller_sku?: unknown; attributes?: unknown }[]) {
    if (!v || (typeof v.id !== "number" && typeof v.id !== "string")) continue;
    const atributos = Array.isArray(v.attributes) ? (v.attributes as { id?: unknown; value_name?: unknown }[]) : [];
    const sku = textoONull(v.seller_sku) ?? textoONull(atributos.find((a) => a?.id === "SELLER_SKU")?.value_name);
    if (sku) resultado.set(String(v.id), sku);
  }
  return resultado;
}

// Respuesta de /items?ids=…&attributes=id,secure_thumbnail,thumbnail,attributes,variations.
export function publicacionesDesdeItemsMl(respuesta: unknown): Map<string, PublicacionVentaMl> {
  const resultado = new Map<string, PublicacionVentaMl>();
  if (!Array.isArray(respuesta)) return resultado;
  for (const fila of respuesta as { code?: number; body?: Record<string, unknown> }[]) {
    if (fila?.code !== 200 || !fila.body || typeof fila.body.id !== "string") continue;
    const cuerpo = fila.body;
    const imagen = imagenDeCuerpoItem(cuerpo);
    const atributos = Array.isArray(cuerpo.attributes) ? (cuerpo.attributes as { id?: unknown; value_name?: unknown }[]) : [];
    const sellerSku = textoONull(atributos.find((a) => a?.id === "SELLER_SKU")?.value_name);
    const skuPorVariacion = skusDeVariaciones(cuerpo.variations);
    resultado.set(cuerpo.id as string, { imagenUrl: imagen, sellerSku, ...(skuPorVariacion.size > 0 ? { skuPorVariacion } : {}) });
  }
  return resultado;
}
