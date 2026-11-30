import { and, eq } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { metasVentasDia } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";

// Inicio «En vivo» (29-nov) — la meta de VENTAS del día: una cifra por
// empresa y moneda que vale todos los días hasta que el Dueño la cambie.
// Sin fila = sin meta (null, nunca 0). Quién puede cambiarla (solo el
// Dueño) lo pide la acción (app/panel/en-vivo/actions.ts); aquí solo la
// RLS de la empresa.

const MONTO = /^\d{1,12}\.\d{2}$/;

export async function leerMetaVentasDia(empresaId: string, moneda: string): Promise<string | null> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const [fila] = await tx
      .select({ monto: metasVentasDia.monto })
      .from(metasVentasDia)
      .where(and(eq(metasVentasDia.empresaId, empresaId), eq(metasVentasDia.moneda, moneda)));
    return fila?.monto ?? null;
  });
}

// `monto` ya viene validado por leerMontoMeta (texto «5000000.00»).
export async function guardarMetaVentasDia(entrada: { empresaId: string; usuarioId: string; monto: string; moneda: string }): Promise<void> {
  if (!MONTO.test(entrada.monto)) throw new Error("guardarMetaVentasDia: monto con formato inválido");
  await dbComoEmpresa(entrada.empresaId, async (tx) => {
    const [previa] = await tx
      .select({ id: metasVentasDia.id, monto: metasVentasDia.monto })
      .from(metasVentasDia)
      .where(and(eq(metasVentasDia.empresaId, entrada.empresaId), eq(metasVentasDia.moneda, entrada.moneda)));
    let id: string;
    if (previa) {
      id = previa.id;
      await tx
        .update(metasVentasDia)
        .set({ monto: entrada.monto, actualizadaPor: entrada.usuarioId, actualizadaTs: new Date() })
        .where(eq(metasVentasDia.id, id));
    } else {
      const [fila] = await tx
        .insert(metasVentasDia)
        .values({ empresaId: entrada.empresaId, monto: entrada.monto, moneda: entrada.moneda, actualizadaPor: entrada.usuarioId })
        .returning({ id: metasVentasDia.id });
      id = fila.id;
    }
    await registrarAuditoria(tx, {
      empresaId: entrada.empresaId,
      usuarioId: entrada.usuarioId,
      actorTipo: "persona",
      accion: previa ? "modificar" : "crear",
      entidad: "meta_ventas_dia",
      entidadId: id,
      detalle: `Guardó la meta de ventas del día (${entrada.moneda}).`,
      valorAnterior: previa?.monto,
      valorNuevo: entrada.monto,
    });
  });
}

export async function quitarMetaVentasDia(entrada: { empresaId: string; usuarioId: string; moneda: string }): Promise<void> {
  await dbComoEmpresa(entrada.empresaId, async (tx) => {
    const borradas = await tx
      .delete(metasVentasDia)
      .where(and(eq(metasVentasDia.empresaId, entrada.empresaId), eq(metasVentasDia.moneda, entrada.moneda)))
      .returning({ id: metasVentasDia.id, monto: metasVentasDia.monto });
    for (const b of borradas) {
      await registrarAuditoria(tx, {
        empresaId: entrada.empresaId,
        usuarioId: entrada.usuarioId,
        actorTipo: "persona",
        accion: "eliminar",
        entidad: "meta_ventas_dia",
        entidadId: b.id,
        detalle: `Quitó la meta de ventas del día (${entrada.moneda}).`,
        valorAnterior: b.monto,
      });
    }
  });
}
