// Issue #128 — «Vincular combos»: vista previa y aplicación contra la
// base. Las reglas puras (parser y clasificación) están en sku-combo.ts.

import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { costosSku, publicaciones, skus } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { definirKitEnTx, vincularPublicacionASkuEnTx } from "./sku";
import { clasificarCombo, parsearComboMulti, type EstadoCombo, type FilaCombo, type SkuConocido } from "./sku-combo";

function codigosNecesarios(skuMl: string): string[] {
  return [skuMl, ...(parsearComboMulti(skuMl) ?? []).map((p) => p.codigoBase)];
}

type Tx = Parameters<Parameters<typeof dbComoEmpresa>[1]>[0];

async function leerSkus(tx: Tx, empresaId: string, codigos: string[]): Promise<Map<string, SkuConocido>> {
  if (codigos.length === 0) return new Map();
  const filas = await tx
    .select({ id: skus.id, codigo: skus.codigo, esKit: skus.esKit, archivadoEn: skus.archivadoEn })
    .from(skus)
    .where(and(eq(skus.empresaId, empresaId), inArray(skus.codigo, codigos)));
  return new Map(filas.map((f) => [f.codigo, f]));
}

// Filas de la maestra (costos_sku) de la empresa para esos códigos: el
// código y el nombre, que es lo único que se copia al crear el SKU base.
async function leerMaestra(tx: Tx, empresaId: string, codigos: string[]): Promise<Map<string, string | null>> {
  if (codigos.length === 0) return new Map();
  const filas = await tx
    .select({ codigo: costosSku.skuCodigo, nombre: costosSku.nombreProducto })
    .from(costosSku)
    .where(and(eq(costosSku.empresaId, empresaId), inArray(costosSku.skuCodigo, codigos)));
  return new Map(filas.map((f) => [f.codigo, f.nombre]));
}

export type VistaPreviaCombos = {
  filas: FilaCombo[];
  conteo: Record<EstadoCombo, number>;
};

// Vista previa: publicaciones de la empresa sin sku_id con sku_ml de
// combo. Solo lee; nunca llama a Mercado Libre.
export async function previsualizarCombos(empresaId: string): Promise<VistaPreviaCombos> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const pubs = await tx
      .select({ id: publicaciones.id, titulo: publicaciones.titulo, publicacionIdExterno: publicaciones.publicacionIdExterno, skuMl: publicaciones.skuMl })
      .from(publicaciones)
      .where(and(eq(publicaciones.empresaId, empresaId), isNull(publicaciones.skuId), isNotNull(publicaciones.skuMl)));

    const candidatas = pubs.filter((p): p is typeof p & { skuMl: string } => p.skuMl !== null && parsearComboMulti(p.skuMl) !== null);
    const codigos = [...new Set(candidatas.flatMap((p) => codigosNecesarios(p.skuMl)))];
    const [porCodigo, maestra] = [await leerSkus(tx, empresaId, codigos), await leerMaestra(tx, empresaId, codigos)];
    const enMaestra = new Set(maestra.keys());

    const conteo: Record<EstadoCombo, number> = { listo: 0, ya_existe: 0, falta_inventario: 0, falta_base: 0 };
    const filas: FilaCombo[] = [];
    for (const p of candidatas) {
      const c = clasificarCombo(p.skuMl, porCodigo, enMaestra);
      if (c.estado === "no_es_combo") continue;
      conteo[c.estado]++;
      filas.push({
        publicacionId: p.id,
        titulo: p.titulo,
        publicacionIdExterno: p.publicacionIdExterno,
        skuMl: p.skuMl,
        estado: c.estado,
        componentes: c.componentes.map(({ codigoBase, cantidad }) => ({ codigoBase, cantidad })),
        faltantes: c.estado === "falta_base" ? c.faltantes : [],
        aCrear: c.estado === "falta_inventario" ? c.aCrear : [],
      });
    }
    const orden: Record<EstadoCombo, number> = { listo: 0, ya_existe: 1, falta_inventario: 2, falta_base: 3 };
    filas.sort((a, b) => orden[a.estado] - orden[b.estado] || a.skuMl.localeCompare(b.skuMl));
    return { filas, conteo };
  });
}

export type ResultadoAplicarCombos = { creados: number; enlazados: number; omitidos: number; errores: number; basesCreadas: number };

// Aplica SOLO lo que la vista previa marca «listo», «ya existe» o «falta
// en inventario», y lo vuelve a calcular dentro de cada transacción:
// nunca confía en el formulario. Una transacción por publicación (crear
// SKU base faltantes + SKU combo + kit + enlazar + auditoría): si una
// falla, las demás siguen. Idempotente: una publicación que ya tiene
// sku_id se omite, y un SKU que ya existe con ese código se reutiliza sin
// tocarlo.
export async function aplicarCombos(empresaId: string, usuarioId: string, publicacionIds: string[]): Promise<ResultadoAplicarCombos> {
  const r: ResultadoAplicarCombos = { creados: 0, enlazados: 0, omitidos: 0, errores: 0, basesCreadas: 0 };
  for (const publicacionId of [...new Set(publicacionIds)]) {
    try {
      const efecto = await dbComoEmpresa(empresaId, async (tx) => {
        const [pub] = await tx
          .select({ id: publicaciones.id, titulo: publicaciones.titulo, skuMl: publicaciones.skuMl, skuId: publicaciones.skuId })
          .from(publicaciones)
          .where(and(eq(publicaciones.empresaId, empresaId), eq(publicaciones.id, publicacionId)));
        if (!pub || pub.skuId || !pub.skuMl) return { tipo: "omitido" as const, bases: 0 };

        const codigos = codigosNecesarios(pub.skuMl);
        const maestra = await leerMaestra(tx, empresaId, codigos);
        const c = clasificarCombo(pub.skuMl, await leerSkus(tx, empresaId, codigos), new Set(maestra.keys()));
        if (c.estado === "ya_existe") {
          await vincularPublicacionASkuEnTx(tx, empresaId, usuarioId, pub.id, c.skuId);
          return { tipo: "enlazado" as const, bases: 0 };
        }
        if (c.estado !== "listo" && c.estado !== "falta_inventario") return { tipo: "omitido" as const, bases: 0 };

        // «Falta en inventario»: se crean los SKU base desde la maestra
        // (código y nombre, stock 0). No se usa crearProductoTx porque
        // hace upsert en costos_sku: acá la maestra no se toca.
        const componentes: { codigoBase: string; cantidad: number; skuId: string }[] = [];
        let bases = 0;
        for (const p of c.componentes) {
          if (p.skuId) {
            componentes.push({ ...p, skuId: p.skuId });
            continue;
          }
          const [base] = await tx
            .insert(skus)
            .values({ empresaId, codigo: p.codigoBase, nombre: maestra.get(p.codigoBase) || p.codigoBase })
            .returning({ id: skus.id });
          await registrarAuditoria(tx, {
            empresaId,
            usuarioId,
            actorTipo: "persona",
            accion: "crear_sku",
            entidad: "sku",
            entidadId: base.id,
            detalle: `Creó el SKU ${p.codigoBase} desde la tabla maestra, como base del combo ${pub.skuMl} («Vincular combos»).`,
          });
          componentes.push({ ...p, skuId: base.id });
          bases++;
        }

        const [nuevo] = await tx
          .insert(skus)
          .values({ empresaId, codigo: pub.skuMl, nombre: pub.titulo || pub.skuMl })
          .returning({ id: skus.id });
        await registrarAuditoria(tx, {
          empresaId,
          usuarioId,
          actorTipo: "persona",
          accion: "crear_sku",
          entidad: "sku",
          entidadId: nuevo.id,
          detalle: `Creó el SKU combo ${pub.skuMl} desde «Vincular combos» (${componentes.map((p) => `${p.codigoBase} × ${p.cantidad}`).join(", ")}).`,
        });
        await definirKitEnTx(
          tx,
          empresaId,
          usuarioId,
          nuevo.id,
          componentes.map((p) => ({ skuComponenteId: p.skuId, cantidad: p.cantidad }))
        );
        await vincularPublicacionASkuEnTx(tx, empresaId, usuarioId, pub.id, nuevo.id);
        return { tipo: "creado" as const, bases };
      });
      if (efecto.tipo === "creado") r.creados++;
      else if (efecto.tipo === "enlazado") r.enlazados++;
      else r.omitidos++;
      r.basesCreadas += efecto.bases;
    } catch (error) {
      // Ej. otra pestaña creó el mismo código a la vez (23505): la
      // transacción se deshace entera y la próxima corrida lo enlaza.
      console.error("[vincular-combos] no se pudo aplicar una publicación:", error instanceof Error ? error.name : "error");
      r.errores++;
    }
  }
  return r;
}
