// Issue #128 — SKU de una variación de una publicación de Mercado Libre.
// Archivo puro (sin red ni base): lo usan el cliente de ML
// (lib/ml/cliente.ts, promociones), las ventas de Finanzas
// (lib/finanzas/venta-ml.ts) y el cruce de SKU con la maestra.
//
// Prioridad (la misma ya confirmada en producción en lib/ml/cliente.ts y
// lib/ml/costos-item.ts): el atributo SELLER_SKU de la variación manda;
// si no viene, seller_custom_field. Las variaciones de ML NO traen un
// campo `seller_sku` (ese existe solo en order_items[].item de la orden).
//
// El atributo SELLER_SKU de las variaciones solo llega si el /items se
// pide con include_attributes=all (lib/ml/ventas-finanzas.ts).

type AtributoMl = { id?: unknown; value_name?: unknown };

function textoLimpio(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

export function skuDeAtributosMl(atributos: unknown): string | null {
  if (!Array.isArray(atributos)) return null;
  for (const atributo of atributos as AtributoMl[]) {
    if (!atributo || typeof atributo !== "object") continue;
    if (atributo.id === "SELLER_SKU") {
      const sku = textoLimpio(atributo.value_name);
      if (sku) return sku;
    }
  }
  return null;
}

// Una variación de /items (variations[i]). null = sin SKU propio.
export function skuDeVariacionMl(variacion: unknown): string | null {
  if (!variacion || typeof variacion !== "object") return null;
  const v = variacion as { attributes?: unknown; seller_custom_field?: unknown };
  return skuDeAtributosMl(v.attributes) ?? textoLimpio(v.seller_custom_field);
}

// variations[] de /items → id de la variación (texto) → SKU. Solo las que
// traen SKU propio.
export function skusPorVariacionMl(variaciones: unknown): Map<string, string> {
  const resultado = new Map<string, string>();
  if (!Array.isArray(variaciones)) return resultado;
  for (const variacion of variaciones as { id?: unknown }[]) {
    if (!variacion || (typeof variacion.id !== "number" && typeof variacion.id !== "string")) continue;
    const sku = skuDeVariacionMl(variacion);
    if (sku) resultado.set(String(variacion.id), sku);
  }
  return resultado;
}
