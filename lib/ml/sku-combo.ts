// Issue #128 — «Vincular combos» en /panel/sku/sin-vincular. Una
// publicación cuyo SKU de ML es un combo (BASEX2, A-BX3…) se enlaza a un
// SKU kit con ese mismo código, armado con los SKU simples de la base.
//
// El parser es el común de lib/sku/combo.ts (también lo usan la
// vinculación SQL y el costo); se reexporta para no romper imports.

// Funciones puras (sin base): las prueba sku-combo.test.ts sin Postgres.
// La lectura y la aplicación viven en sku-combo-aplicar.ts.

import { PATRON_PARTE, parsearComboMulti, type ParteCombo } from "@/lib/sku/combo";

export { parsearComboMulti, type ParteCombo };

// «falta_inventario»: todas las bases están en la maestra (costos_sku)
// pero alguna no está en el inventario (skus). Al aplicar se crean esos
// SKU desde la maestra. «falta_base»: alguna base no está en la maestra
// (o está archivada / es kit en el inventario).
export type EstadoCombo = "listo" | "ya_existe" | "falta_inventario" | "falta_base";

export type FilaCombo = {
  publicacionId: string;
  titulo: string;
  publicacionIdExterno: string;
  skuMl: string;
  estado: EstadoCombo;
  componentes: ParteCombo[];
  // Solo «falta_base»: códigos a agregar (o revisar) en la maestra.
  faltantes: string[];
  // Solo «falta_inventario»: bases que se crean en el inventario.
  aCrear: string[];
};

export type SkuConocido = { id: string; codigo: string; esKit: boolean; archivadoEn: Date | null };

type Clasificacion =
  | { estado: "no_es_combo" }
  | { estado: "ya_existe"; componentes: ParteCombo[]; skuId: string }
  | { estado: "listo"; componentes: (ParteCombo & { skuId: string })[] }
  | { estado: "falta_inventario"; componentes: (ParteCombo & { skuId: string | null })[]; aCrear: string[] }
  | { estado: "falta_base"; componentes: ParteCombo[]; faltantes: string[] };

// Función pura: decide el estado con los SKU de la empresa y los códigos
// de su maestra ya leídos.
export function clasificarCombo(skuMl: string, skusPorCodigo: Map<string, SkuConocido>, enMaestra: ReadonlySet<string> = new Set()): Clasificacion {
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
  const aCrear: string[] = [];
  const conId: (ParteCombo & { skuId: string | null })[] = [];
  let algunaExiste = false;
  for (const p of partes) {
    const s = skusPorCodigo.get(p.codigoBase);
    const enLaMaestra = enMaestra.has(p.codigoBase);
    if ((s && !s.archivadoEn) || enLaMaestra) algunaExiste = true;
    if (!s) {
      // No está en el inventario: si está en la maestra se puede crear
      // desde ahí; si no, falta en la maestra.
      if (enLaMaestra) {
        aCrear.push(p.codigoBase);
        conId.push({ ...p, skuId: null });
      } else faltantes.push(p.codigoBase);
    } else if (s.archivadoEn) faltantes.push(`${p.codigoBase} (archivado)`);
    else if (s.esKit) faltantes.push(`${p.codigoBase} (es kit, no SKU simple)`);
    else conId.push({ ...p, skuId: s.id });
  }
  if (faltantes.length === 0 && aCrear.length === 0) {
    return { estado: "listo", componentes: conId.map((p) => ({ ...p, skuId: p.skuId as string })) };
  }
  if (faltantes.length === 0) return { estado: "falta_inventario", componentes: conId, aCrear };

  // Un SKU con guion y sin ningún sufijo X (ej. «INV-1», «NO-ESTA») cuya
  // ninguna parte existe es casi seguro un código normal, no un combo:
  // no se muestra, para no llenar la vista previa de ruido.
  const conSufijo = skuMl.split("-").some((p) => PATRON_PARTE.test(p));
  if (!conSufijo && !algunaExiste) return { estado: "no_es_combo" };
  return { estado: "falta_base", componentes: partes, faltantes };
}
