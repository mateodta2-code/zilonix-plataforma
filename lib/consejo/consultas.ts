import { asc, desc, eq } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { agentes, consejoMensajes, consejoSesiones, usuarios } from "@/db/schema";

// Lecturas del Consejo para sus pantallas (solo superadmin_user).
export async function listarSesiones(limite = 50) {
  return dbSuperadmin.select().from(consejoSesiones).orderBy(desc(consejoSesiones.creadoTs)).limit(limite);
}

export async function obtenerSesionConMensajes(id: string) {
  const [sesion] = await dbSuperadmin.select().from(consejoSesiones).where(eq(consejoSesiones.id, id));
  if (!sesion) return null;
  const mensajes = await dbSuperadmin
    .select({
      id: consejoMensajes.id,
      autorTipo: consejoMensajes.autorTipo,
      ronda: consejoMensajes.ronda,
      contenido: consejoMensajes.contenido,
      costoUsd: consejoMensajes.costoUsd,
      creadoTs: consejoMensajes.creadoTs,
      agenteId: consejoMensajes.agenteId,
      agenteNombre: agentes.nombre,
      agenteProveedor: agentes.proveedor,
      usuarioNombre: usuarios.nombre,
    })
    .from(consejoMensajes)
    .leftJoin(agentes, eq(agentes.id, consejoMensajes.agenteId))
    .leftJoin(usuarios, eq(usuarios.id, consejoMensajes.usuarioId))
    .where(eq(consejoMensajes.sesionId, id))
    .orderBy(asc(consejoMensajes.creadoTs));
  return { sesion, mensajes };
}
