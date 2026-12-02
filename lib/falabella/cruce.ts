import { parsearComboSku } from "@/lib/finanzas/combo-sku";

// Fase A1 de stock en Falabella (2-dic-2026, Refs #847) — funciones puras,
// sin base: con qué SKU de Seller se cruza un listado de Falabella y en qué
// estado está su stock.

export type ViaCruce = "exacto" | "alias" | "combo" | "inventario" | "sin_cruce";

export type Cruce = {
  via: ViaCruce;
  // Código (normalizado) del SKU de Seller cuyo stock se usa. Para un combo,
  // el de la base. null = sin cruce.
  codigo: string | null;
  // 2 o 3 para un combo X2/X3; 1 en el resto.
  multiplicador: 1 | 2 | 3;
};

// Llave normalizada (código o alias) → { código de la maestra, vía }.
export type MaestraCruce = ReadonlyMap<string, { codigo: string; via: "exacto" | "alias" }>;

const normalizar = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

// Igual que construirMaestraFalabella (lib/finanzas/utilidad-falabella.ts):
// primero todos los códigos exactos, después los alias que NO choquen con
// un código. Un alias nunca tapa el código exacto de otro SKU.
export function construirMaestraCruce(filas: readonly { skuCodigo: string; skuFalabella: string | null }[]): MaestraCruce {
  const maestra = new Map<string, { codigo: string; via: "exacto" | "alias" }>();
  for (const f of filas) {
    const codigo = normalizar(f.skuCodigo);
    if (codigo) maestra.set(codigo, { codigo, via: "exacto" });
  }
  for (const f of filas) {
    const alias = normalizar(f.skuFalabella);
    const codigo = normalizar(f.skuCodigo);
    if (alias && codigo && !maestra.has(alias)) maestra.set(alias, { codigo, via: "alias" });
  }
  return maestra;
}

// Orden: (1) código exacto de la maestra; (2) alias sku_falabella; (3) combo
// X2/X3 sobre su base (base por maestra o por inventario); (4) código en
// skus del inventario. Si nada cruza, «sin_cruce».
export function cruzarSku(skuNormalizado: string, maestra: MaestraCruce, skusInventario: ReadonlySet<string>): Cruce {
  const sku = normalizar(skuNormalizado);
  const enMaestra = maestra.get(sku);
  if (enMaestra) return { via: enMaestra.via, codigo: enMaestra.codigo, multiplicador: 1 };
  const combo = parsearComboSku(sku);
  if (combo) {
    const base = maestra.get(combo.base)?.codigo ?? (skusInventario.has(combo.base) ? combo.base : null);
    if (base) return { via: "combo", codigo: base, multiplicador: combo.multiplicador };
  }
  if (skusInventario.has(sku)) return { via: "inventario", codigo: sku, multiplicador: 1 };
  return { via: "sin_cruce", codigo: null, multiplicador: 1 };
}

// El stock real de un combo es floor(base / multiplicador): un paquete X2
// necesita 2 unidades de la base.
export function stockDeCombo(base: number, multiplicador: 1 | 2 | 3): number {
  return Math.floor(Math.max(0, base) / multiplicador);
}

// Será configurable por empresa en un PR siguiente (Fase A3); por ahora fijo.
export const MINIMO_ALERTA_POR_DEFECTO = 3;

export type EstadoStock = "sin_cruce" | "sin_stock" | "bajo" | "desfase" | "ok" | "inactivo";

// `stockReal` null = sin cruce. Solo un listado activo (o de estado
// desconocido: puede estar vendiendo) se evalúa; inactivos y eliminados no
// venden y quedan «inactivo».
export function estadoStock(
  listado: { estadoVenta: string; stockFalabella: number | null },
  stockReal: number | null,
  minimo: number = MINIMO_ALERTA_POR_DEFECTO
): EstadoStock {
  if (listado.estadoVenta === "inactive" || listado.estadoVenta === "deleted") return "inactivo";
  if (stockReal === null) return "sin_cruce";
  if (stockReal <= 0) return "sin_stock";
  if (stockReal < minimo) return "bajo";
  if (listado.stockFalabella !== null && listado.stockFalabella > stockReal) return "desfase";
  return "ok";
}
