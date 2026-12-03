// Issue #128 — parser ÚNICO de combos de SKU (sku_ml normalizado). Vive
// en un archivo neutral porque lo usan la vinculación (lib/ml/sku-combo.ts)
// y el costo (lib/finanzas/combo-sku.ts). Función pura, sin base.
//
// Formatos reales: BASEX2..BASEX9 y varias partes unidas con guion, cada
// una con su cantidad (FULANT5514X3-FULCHAS512X3). Parte sin sufijo = 1.

export type ParteCombo = { codigoBase: string; cantidad: number };

// X2 a X9 al final de la parte. Greedy: «FULANT5514X3» → FULANT5514 × 3.
// «BASEX12» no calza (antes del 2 hay un 1, no la X): parte sin sufijo.
// El SQL de skuEnMaestraSql (lib/ml/sku.ts) usa el mismo patrón
// ('^(.+)X[2-9]$'); lib/ml/sku-vinculacion.test.ts cruza los dos.
export const PATRON_PARTE = /^(.+)X([2-9])$/;

// Recibe el sku_ml (ya normalizado en la base; se vuelve a normalizar
// por si acaso). null = no parece combo. Exige al menos una parte con
// X≥2, o dos partes o más. Una parte vacía (guion doble, al inicio o al
// final) invalida todo: mejor no adivinar. Bases repetidas se suman
// (kit_componentes no admite el mismo componente dos veces).
export function parsearComboMulti(skuMl: string | null | undefined): ParteCombo[] | null {
  const sku = (skuMl ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!sku) return null;
  const crudas = sku.split("-");
  if (crudas.some((p) => p === "")) return null;

  const partes: ParteCombo[] = [];
  let hayMultiplicador = false;
  for (const parte of crudas) {
    const m = PATRON_PARTE.exec(parte);
    const codigoBase = m ? m[1] : parte;
    const cantidad = m ? Number(m[2]) : 1;
    if (cantidad >= 2) hayMultiplicador = true;
    const previa = partes.find((p) => p.codigoBase === codigoBase);
    if (previa) previa.cantidad += cantidad;
    else partes.push({ codigoBase, cantidad });
  }
  if (!hayMultiplicador && crudas.length < 2) return null;
  return partes;
}
