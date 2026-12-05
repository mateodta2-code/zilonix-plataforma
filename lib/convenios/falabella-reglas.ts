import { parsearFechaFalabella } from "@/lib/falabella/fechas";
import { clasificarEnvioFalabella } from "@/lib/finanzas/envio-falabella";
import { agruparLineasConvenio } from "./reglas";

// Convenio de bodega con órdenes de Falabella (Refs #855) — reglas puras, sin
// base de datos. La decisión es la misma de ML (decidirDespachoAutomatico):
// aquí solo se traduce la orden de Falabella a lo que esa regla entiende.

export type MarketplaceConvenio = "ml" | "falabella";

export type ClaseEstadoFalabella = "entra" | "cancelada" | "despachada" | "otro";

// Estados de GetOrders v2 / GetOrderItems (los mismos que guarda
// lib/falabella/pedidos.ts en minúscula). pending y ready_to_ship equivalen al
// «paid» de ML (la venta está viva y falta despacharla); canceled y failed no
// son venta (igual que ESTADOS_QUE_NO_SON_VENTA de Finanzas); shipped,
// delivered, failed_delivery y las devoluciones ya salieron de la bodega.
// Cualquier otro (incluido «desconocido», sin Statuses) no entra.
export function clasificarEstadoFalabella(estado: string | null | undefined): ClaseEstadoFalabella {
  const e = (estado ?? "").trim().toLowerCase();
  if (e === "pending" || e === "ready_to_ship") return "entra";
  if (e === "canceled" || e === "cancelled" || e === "failed") return "cancelada";
  if (e === "shipped" || e === "delivered" || e === "failed_delivery" || e === "returned" || e.startsWith("return_")) return "despachada";
  return "otro";
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

// Lo que decidirDespachoAutomatico recibe como `pedido`, desde una orden de
// Falabella. esFull: Fulfillment by Falabella (ShippingType «Own Warehouse» o
// con «fulfillment», según clasificarEnvioFalabella) lo despacha Falabella
// desde su bodega: no entra al convenio ni aparta stock, como Full de ML
// (#921). Dropshipping, Cross docking, envío propio y desconocido sí entran.
// Mismo mapeo de campos que la utilidad de Falabella (parsearItemsApiFalabella).
export function pedidoFalabellaParaRegla(estado: string, fecha: Date, items: unknown): { estado: string; fecha: Date; esFull: boolean; yaDespachado: boolean } {
  const clase = clasificarEstadoFalabella(estado);
  const envio = itemsCrudos(items).map((i) => ({ tipoEnvio: texto(i.ShippingType), proveedor: texto(i.ShipmentProvider), tipoProveedor: texto(i.ShippingProviderType) }));
  return {
    estado: clase === "entra" || clase === "despachada" ? "paid" : estado,
    fecha,
    esFull: clasificarEnvioFalabella({ items: envio }) === "fulfillment",
    yaDespachado: clase === "despachada",
  };
}

function itemsCrudos(items: unknown): Record<string, unknown>[] {
  const lista = Array.isArray(items) ? items : items && typeof items === "object" ? [items] : [];
  return lista.filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
}

// Un OrderItem de Falabella es UNA unidad: las líneas se cuentan por ítem. Se
// saltan los ítems cancelados o fallidos. El SKU se traduce a la maestra de la
// vendedora con su alias sku_falabella (mapa: alias en mayúscula → sku_codigo),
// porque la dueña tiene el código de la maestra, no el de Falabella. Lanza el
// mismo error que agruparLineasConvenio si un ítem no trae SKU.
export function lineasFalabellaConvenio(
  items: unknown,
  skuMaestra: Map<string, string>
): { sku: string; cantidad: number; titulo: string | null; precioUnitario: string | null }[] {
  const vivos = itemsCrudos(items).filter((i) => clasificarEstadoFalabella(texto(i.Status)) !== "cancelada");
  const conSku = vivos.map((i) => {
    const crudo = (texto(i.Sku) ?? "").toUpperCase();
    return { sku: skuMaestra.get(crudo) ?? crudo, cantidad: 1, titulo: texto(i.Name), precio: texto(i.ItemPrice) ?? texto(i.PaidPrice) };
  });
  const agrupadas = agruparLineasConvenio(conSku);
  return agrupadas.map((l) => {
    const primera = conSku.find((c) => c.sku.trim().toUpperCase() === l.sku);
    return { ...l, titulo: primera?.titulo ?? null, precioUnitario: primera?.precio ?? null };
  });
}

// SKU crudos (en mayúscula) de los ítems vivos, para buscar sus alias.
export function skusFalabellaDeItems(items: unknown): string[] {
  return itemsCrudos(items)
    .filter((i) => clasificarEstadoFalabella(texto(i.Status)) !== "cancelada")
    .map((i) => (texto(i.Sku) ?? "").toUpperCase())
    .filter(Boolean);
}

// Plazo de despacho, solo si GetOrderItems trae PromisedShippingTime (no
// siempre viene): el más temprano de los ítems. null si no hay o no se entiende.
export function plazoFalabella(items: unknown): Date | null {
  let minimo: Date | null = null;
  for (const i of itemsCrudos(items)) {
    const valor = texto(i.PromisedShippingTime);
    if (!valor) continue;
    const fecha = parsearFechaFalabella(valor);
    if (Number.isNaN(fecha.getTime())) continue;
    if (!minimo || fecha < minimo) minimo = fecha;
  }
  return minimo;
}

// Foto por SKU de la maestra (ImagenUrl que guarda la importación, #805).
export function imagenesFalabellaPorSku(items: unknown, skuMaestra: Map<string, string>): Map<string, string> {
  const salida = new Map<string, string>();
  for (const i of itemsCrudos(items)) {
    const crudo = (texto(i.Sku) ?? "").toUpperCase();
    const url = texto(i.ImagenUrl);
    const sku = skuMaestra.get(crudo) ?? crudo;
    if (sku && url && !salida.has(sku)) salida.set(sku, url);
  }
  return salida;
}
