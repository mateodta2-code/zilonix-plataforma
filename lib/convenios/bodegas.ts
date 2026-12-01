import { and, desc, eq, or, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { bodegas, conveniosBodega } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { esUuid } from "@/lib/inventario/calculos";
import { puedeSerPublica, puedeTransicionar, esEstadoConvenio, type EstadoConvenio } from "./reglas";

// Convenios entre empresas (28-nov). Una empresa dueña publica una bodega
// y otra vendedora pide convenio para despachar desde ella. La excepción
// al aislamiento por empresa vive en db/rls-setup.sql: acá solo se usa.

export class ConvenioError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ConvenioError";
  }
}

export type Convenio = typeof conveniosBodega.$inferSelect;
export type BodegaPublica = { bodegaId: string; nombre: string; ciudad: string | null; duenaNombre: string; productos: number };
export type ProductoCatalogo = { sku: string; nombre: string; disponible: number };

// Hacer pública o privada una bodega propia. Pasarla a privada NO borra
// los convenios activos: la dueña los pausa o revoca desde Convenios.
export async function cambiarVisibilidadBodega(
  empresaId: string,
  usuarioId: string,
  bodegaId: string,
  visibilidad: "privada" | "publica",
  ciudad?: string | null
): Promise<void> {
  if (!esUuid(bodegaId)) throw new ConvenioError("Esa bodega no existe en esta empresa.");
  await dbComoEmpresa(empresaId, async (tx) => {
    const [bodega] = await tx.select().from(bodegas).where(and(eq(bodegas.empresaId, empresaId), eq(bodegas.id, bodegaId)));
    if (!bodega) throw new ConvenioError("Esa bodega no existe en esta empresa.");
    if (visibilidad === "publica" && !puedeSerPublica(bodega.tipo)) {
      throw new ConvenioError("Solo una bodega propia puede ser pública: Full y las de terceros son de referencia.");
    }
    if (visibilidad === "publica" && !bodega.activa) throw new ConvenioError("Activa la bodega antes de hacerla pública.");
    const ciudadLimpia = ciudad === undefined ? bodega.ciudad : ciudad?.trim() || null;
    await tx
      .update(bodegas)
      .set({ visibilidad, ciudad: ciudadLimpia, actualizadoTs: new Date() })
      .where(and(eq(bodegas.empresaId, empresaId), eq(bodegas.id, bodegaId)));
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: "convenio.visibilidad_bodega",
      entidad: "bodegas",
      entidadId: bodegaId,
      valorAnterior: JSON.stringify({ visibilidad: bodega.visibilidad, ciudad: bodega.ciudad }),
      valorNuevo: JSON.stringify({ visibilidad, ciudad: ciudadLimpia }),
    });
  });
}

// Las bodegas públicas de OTRAS empresas (función SECURITY DEFINER).
export async function listarBodegasPublicas(empresaId: string): Promise<BodegaPublica[]> {
  return dbComoEmpresa(empresaId, async (tx) => {
    const r = await tx.execute(sql`select bodega_id, nombre, ciudad, duena_nombre, productos from bodegas_publicas()`);
    return (r as unknown as { bodega_id: string; nombre: string; ciudad: string | null; duena_nombre: string; productos: string | number }[]).map((f) => ({
      bodegaId: f.bodega_id,
      nombre: f.nombre,
      ciudad: f.ciudad,
      duenaNombre: f.duena_nombre,
      productos: Number(f.productos),
    }));
  });
}

export async function catalogoBodegaPublica(empresaId: string, bodegaId: string): Promise<ProductoCatalogo[]> {
  if (!esUuid(bodegaId)) return [];
  return dbComoEmpresa(empresaId, async (tx) => {
    const r = await tx.execute(sql`select sku, nombre, disponible from catalogo_bodega_publica(${bodegaId}::uuid)`);
    return (r as unknown as { sku: string; nombre: string; disponible: number }[]).map((f) => ({ sku: f.sku, nombre: f.nombre, disponible: Number(f.disponible) }));
  });
}

// Convenios donde la empresa es la dueña (recibe solicitudes) o la vendedora.
export async function listarConvenios(empresaId: string): Promise<{ comoDuena: Convenio[]; comoVendedora: Convenio[] }> {
  const filas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .select()
      .from(conveniosBodega)
      .where(or(eq(conveniosBodega.empresaDuenaId, empresaId), eq(conveniosBodega.empresaVendedoraId, empresaId)))
      .orderBy(desc(conveniosBodega.creadoTs))
  );
  return {
    comoDuena: filas.filter((c) => c.empresaDuenaId === empresaId),
    comoVendedora: filas.filter((c) => c.empresaVendedoraId === empresaId),
  };
}

// Sin terceroId: convenio de bodega (como siempre). Con terceroId: modo
// proveedor (Refs #830) enlazado a un tercero proveedor_producto activo de
// ESTA empresa (la vendedora); la función de base lo vuelve a validar.
export async function solicitarConvenio(empresaId: string, usuarioId: string, bodegaId: string, terceroId: string | null = null): Promise<void> {
  if (!esUuid(bodegaId)) throw new ConvenioError("Esa bodega no está disponible para convenio.");
  if (terceroId !== null && !esUuid(terceroId)) throw new ConvenioError("Ese proveedor no es válido para el convenio.");
  try {
    await dbComoEmpresa(empresaId, async (tx) => {
      const r = await tx.execute(sql`select solicitar_convenio(${bodegaId}::uuid, ${usuarioId}::uuid, ${terceroId}::uuid) as id`);
      const id = (r as unknown as { id: string }[])[0].id;
      await registrarAuditoria(tx, {
        empresaId,
        usuarioId,
        actorTipo: "persona",
        accion: "convenio.solicitado",
        entidad: "convenios_bodega",
        entidadId: id,
        detalle: terceroId ? "Convenio de proveedor." : undefined,
      });
    });
  } catch (error) {
    const texto = String((error as { message?: string; cause?: { message?: string } })?.cause?.message ?? (error as Error)?.message ?? "");
    if (texto.includes("no está disponible para convenio")) throw new ConvenioError("Esa bodega no está disponible para convenio.");
    if (texto.includes("no es válido para el convenio")) throw new ConvenioError("Ese proveedor no es válido: debe ser un tercero tuyo, activo y de tipo proveedor de producto.");
    if (texto.includes("ya tiene un convenio vigente") || texto.includes("convenios_bodega_proveedor_vigente_unico")) {
      throw new ConvenioError("Ese proveedor ya tiene un convenio vigente con otra bodega.");
    }
    if (texto.includes("en otro modo")) throw new ConvenioError("Ya tienes un convenio vigente con esa bodega en el otro modo.");
    throw error;
  }
}

// La dueña aprueba, rechaza, pausa, reactiva o revoca.
export async function decidirConvenio(empresaId: string, usuarioId: string, convenioId: string, nuevoEstado: string): Promise<void> {
  if (!esUuid(convenioId) || !esEstadoConvenio(nuevoEstado)) throw new ConvenioError("Ese convenio no existe.");
  await dbComoEmpresa(empresaId, async (tx) => {
    const [actual] = await tx
      .select()
      .from(conveniosBodega)
      .where(and(eq(conveniosBodega.id, convenioId), eq(conveniosBodega.empresaDuenaId, empresaId)));
    if (!actual) throw new ConvenioError("Ese convenio no existe.");
    if (!puedeTransicionar(actual.estado as EstadoConvenio, nuevoEstado)) {
      throw new ConvenioError("Ese cambio de estado no es posible desde el estado actual del convenio.");
    }
    await tx
      .update(conveniosBodega)
      .set({ estado: nuevoEstado, decididoPor: usuarioId, decididoTs: new Date(), actualizadoTs: new Date() })
      .where(and(eq(conveniosBodega.id, convenioId), eq(conveniosBodega.empresaDuenaId, empresaId)));
    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: "convenio.decidido",
      entidad: "convenios_bodega",
      entidadId: convenioId,
      valorAnterior: actual.estado,
      valorNuevo: nuevoEstado,
    });
  });
}
