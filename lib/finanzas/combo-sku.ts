// Issue #130 (Z-FIN-08), maestra de #127 — costo de los SKU combo X2/X3.
// Función pura: no lee la base ni el reloj. La usan el congelado
// (congelar.ts) y el recálculo (recalcular-costos.ts): una sola regla.
//
// Regla (Sharel, 29-oct-2026), con el SKU ya normalizado (trim +
// mayúsculas):
// - Fila exacta con costo (BASEX2): se usa esa (origen "exacto").
// - Si no, y el SKU termina en X2 o X3: costo del SKU base (BASE) × 2 o
//   × 3 (origen "combo_base"). Base sin costo: sin costo, igual que hoy.
// - Solo se multiplica el costo del producto. Empaque y envío de agencia
//   se cobran una vez por paquete: de la fila exacta si existe, si no de
//   la base.
// - No son combo: X1 ni SKU sin la X (AGUJA2).
//
// Combos de varias partes y X4-X99 (Refs #128, decisión de Sharel,
// 3-dic-2026), solo si lo anterior no dio costo: se parte con el parser
// común (parsearComboMulti, lib/sku/combo.ts) y costo = suma de
// costo_i × cantidad_i (FULANT5514X3-FULCHAS512X3 = 3 × A + 3 × B).
// Empaque y envío de agencia se cobran UNA vez, el MAYOR entre las
// partes. Si falta alguna base (o no tiene costo), sin costo. Para X2/X3
// de una sola base el resultado es el mismo de antes (mismo cálculo).
//
// Base con guion (3-dic-2026): antes de partir por guion se prueba el SKU
// ENTERO como BASE × N con N de 2 a 99 (parsearComboEntero): BASE-9X25 =
// BASE-9 × 25 si BASE-9 tiene costo. Antes eso era solo X2/X3
// (parsearComboSku); X10-X99 caían al parser por partes y BASE-9X25 se
// leía como BASE + 9 × 25. Solo si esa base no tiene costo se prueba el
// combo de varias partes (A-BX2 y FULANT5514X3-FULCHAS512X3 no cambian).

import { parsearComboEntero, parsearComboMulti, type ParteCombo } from "@/lib/sku/combo";
import { aCentavos, desdeCentavos } from "./utilidad-venta";

// Una fila de costos_sku con el packing de su proveedor al lado.
export type MaestraSku = {
  costo: string | null;
  empaque: string | null;
  empaqueProveedor: string | null;
  envioAgencia: string | null;
};

export type ComboSku = { base: string; multiplicador: 2 | 3 };

const PATRON_COMBO = /^(.+)X([23])$/;

// Recibe el SKU YA normalizado. null = no es combo. "BASEX2" → BASE × 2;
// "X2", "BASEX1", "BASEX4", "BASEX12", "AGUJA2" → null.
export function parsearComboSku(sku: string): ComboSku | null {
  const m = PATRON_COMBO.exec(sku);
  // X12, X22…: antes del último dígito hay otro dígito, no la X, así que
  // el patrón no calza.
  if (!m) return null;
  return { base: m[1], multiplicador: m[2] === "2" ? 2 : 3 };
}

export type OrigenCosto = "exacto" | "combo_base";

export type CostoResuelto = {
  // Ya multiplicado si es combo; null = sin costo.
  costoUnitario: string | null;
  // null cuando no hay costo.
  origen: OrigenCosto | null;
  // Fila de la que salen empaque y envío: la exacta si existe, si no la base.
  filaCargos: MaestraSku | undefined;
};

export function resolverCostoSku(sku: string | null, maestra: ReadonlyMap<string, MaestraSku>): CostoResuelto {
  if (!sku) return { costoUnitario: null, origen: null, filaCargos: undefined };
  const exacta = maestra.get(sku);
  if (exacta && exacta.costo !== null) return { costoUnitario: exacta.costo, origen: "exacto", filaCargos: exacta };
  const combo = parsearComboEntero(sku);
  const base = combo ? maestra.get(combo.codigoBase) : undefined;
  if (combo && base && base.costo !== null) {
    return {
      costoUnitario: desdeCentavos(aCentavos(base.costo) * BigInt(combo.cantidad)),
      origen: "combo_base",
      filaCargos: exacta ?? base,
    };
  }
  const multi = resolverComboPartes(sku, maestra);
  if (multi) return { costoUnitario: multi.costoUnitario, origen: "combo_base", filaCargos: exacta ?? multi.cargos };
  return { costoUnitario: null, origen: null, filaCargos: exacta ?? base };
}

function mayorCargo(valores: (string | null)[]): string | null {
  let mayor: bigint | null = null;
  for (const v of valores) {
    if (v === null) continue;
    const c = aCentavos(v);
    if (mayor === null || c > mayor) mayor = c;
  }
  return mayor === null ? null : desdeCentavos(mayor);
}

// Costo por partes: null si no es combo o si alguna base falta o no tiene
// costo. `cargos` es una fila armada: empaque (el del SKU o, si está
// vacío, el del proveedor, como packingDe de congelar.ts) y envío de
// agencia, cada uno el mayor entre las partes.
function resolverComboPartes(sku: string, maestra: ReadonlyMap<string, MaestraSku>): { costoUnitario: string; cargos: MaestraSku } | null {
  const partes = parsearComboMulti(sku);
  if (!partes) return null;
  let total = BigInt(0);
  const filas: MaestraSku[] = [];
  for (const p of partes) {
    const fila = maestra.get(p.codigoBase);
    if (!fila || fila.costo === null) return null;
    total += aCentavos(fila.costo) * BigInt(p.cantidad);
    filas.push(fila);
  }
  const costoUnitario = desdeCentavos(total);
  return {
    costoUnitario,
    cargos: {
      costo: costoUnitario,
      empaque: mayorCargo(filas.map((f) => f.empaque ?? f.empaqueProveedor)),
      empaqueProveedor: null,
      envioAgencia: mayorCargo(filas.map((f) => f.envioAgencia)),
    },
  };
}

// Texto para la pantalla: «BASE × 2» o «A × 3 + B × 3». null = no es combo.
// Usa el parser común: para X2/X3 de una sola base da lo mismo que la
// regla de siempre («BASE × 2»).
export function describirCombo(sku: string): string | null {
  const partes: ParteCombo[] | null = parsearComboMulti(sku);
  return partes ? partes.map((p) => `${p.codigoBase} × ${p.cantidad}`).join(" + ") : null;
}

// Los códigos que hay que leer de costos_sku: cada SKU y, si es combo,
// su base entera (X2 … X99, sin partir por guion) o las bases de cada
// parte. Sin repetidos.
export function codigosParaMaestra(skus: string[]): string[] {
  const codigos = new Set<string>();
  for (const sku of skus) {
    codigos.add(sku);
    const combo = parsearComboEntero(sku);
    if (combo) codigos.add(combo.codigoBase);
    for (const p of parsearComboMulti(sku) ?? []) codigos.add(p.codigoBase);
  }
  return [...codigos];
}

// De los SKU dados, los que la maestra ya puede costear con la misma regla
// del congelado. Lo usa el recuadro «ventas sin costo» de Finanzas →
// Ventas (lib/finanzas/ventas-sin-costo.ts) para mandar a «Aplicar costos
// de la maestra» cuando la venta guardó la foto antes de que hubiera costo.
export function skusConCostoEnMaestra(skus: readonly string[], maestra: ReadonlyMap<string, MaestraSku>): Set<string> {
  return new Set(skus.filter((sku) => resolverCostoSku(sku, maestra).costoUnitario !== null));
}
