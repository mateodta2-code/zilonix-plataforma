// Issue #128 — «Vincular combos» en /panel/sku/sin-vincular. Una
// publicación cuyo SKU de ML es un combo (BASEX2, A-BX3…) se enlaza a un
// SKU kit con ese mismo código, armado con los SKU simples de la base.
//
// Este parser es APARTE de parsearComboSku (lib/finanzas/combo-sku.ts):
// ese decide el costo (solo X2/X3, una sola base) y no se toca. Este
// acepta varias partes unidas con guion y X2 a X9.

// Funciones puras (sin base): las prueba sku-combo.test.ts sin Postgres.
// La lectura y la aplicación viven en sku-combo-aplicar.ts.

export type ParteCombo = { codigoBase: string; cantidad: number };

// X2 a X9 al final de la parte. Greedy: «FULANT5514X3» → FULANT5514 × 3.
// «BASEX12» no calza (antes del 2 hay un 1, no la X): parte sin sufijo.
const PATRON_PARTE = /^(.+)X([2-9])$/;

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

export type EstadoCombo = "listo" | "ya_existe" | "falta_base";

export type FilaCombo = {
  publicacionId: string;
  titulo: string;
  publicacionIdExterno: string;
  skuMl: string;
  estado: EstadoCombo;
  componentes: ParteCombo[];
  // Solo «falta_base»: códigos a agregar (o revisar) en la maestra.
  faltantes: string[];
};

export type SkuConocido = { id: string; codigo: string; esKit: boolean; archivadoEn: Date | null };

type Clasificacion =
  | { estado: "no_es_combo" }
  | { estado: "ya_existe"; componentes: ParteCombo[]; skuId: string }
  | { estado: "listo"; componentes: (ParteCombo & { skuId: string })[] }
  | { estado: "falta_base"; componentes: ParteCombo[]; faltantes: string[] };

// Función pura: decide el estado con los SKU de la empresa ya leídos.
export function clasificarCombo(skuMl: string, skusPorCodigo: Map<string, SkuConocido>): Clasificacion {
  const partes = parsearComboMulti(skuMl);
  if (!partes) return { estado: "no_es_combo" };

  // Ya hay un SKU con el código completo: solo se enlaza, nunca se
  // convierte (puede ser un SKU simple con stock propio). Si está
  // archivado no se ofrece: ocupa el código y no se debe enlazar.
  const exacto = skusPorCodigo.get(skuMl);
  if (exacto) {
    if (exacto.archivadoEn) return { estado: "falta_base", componentes: partes, faltantes: [`${skuMl} (archivado)`] };
    return { estado: "ya_existe", componentes: partes, skuId: exacto.id };
  }

  const faltantes: string[] = [];
  const conId: (ParteCombo & { skuId: string })[] = [];
  let algunaExiste = false;
  for (const p of partes) {
    const s = skusPorCodigo.get(p.codigoBase);
    if (s && !s.archivadoEn) algunaExiste = true;
    if (!s) faltantes.push(p.codigoBase);
    else if (s.archivadoEn) faltantes.push(`${p.codigoBase} (archivado)`);
    else if (s.esKit) faltantes.push(`${p.codigoBase} (es kit, no SKU simple)`);
    else conId.push({ ...p, skuId: s.id });
  }
  if (faltantes.length === 0) return { estado: "listo", componentes: conId };

  // Un SKU con guion y sin ningún sufijo X (ej. «INV-1», «NO-ESTA») cuya
  // ninguna parte existe es casi seguro un código normal, no un combo:
  // no se muestra, para no llenar la vista previa de ruido.
  const conSufijo = skuMl.split("-").some((p) => PATRON_PARTE.test(p));
  if (!conSufijo && !algunaExiste) return { estado: "no_es_combo" };
  return { estado: "falta_base", componentes: partes, faltantes };
}
