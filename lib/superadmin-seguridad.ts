import { randomUUID } from "crypto";
import { clerkClient } from "@clerk/nextjs/server";
import { sql } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { auditoria } from "@/db/schema";
import { esReglaFreno, REGLAS_FRENO, type ReglaFreno } from "@/lib/seguridad/reglas-freno";

// /superadmin/seguridad (28-nov). EXCEPCIÓN A D8, aprobada por el usuario y
// Mateo el 28-nov solo para seguridad: el superadmin ve quién (nombre,
// correo y rol) fue frenado, actuó de madrugada o está bloqueado en Clerk.
// Nada de datos de negocio. Las lecturas de la auditoría pasan por
// funciones SECURITY DEFINER (db/rls-setup.sql) porque superadmin_user no
// tiene SELECT sobre auditoria; cada visita queda escrita en auditoria.

export type AlertaSeguridad = {
  ts: Date;
  regla: ReglaFreno | null;
  titulo: string;
  detalle: string | null;
  empresa: string | null;
  persona: string;
  email: string;
  rol: string | null;
};

export type ActividadNocturna = { empresa: string; persona: string; email: string; rol: string | null; acciones: number; ultima: Date };

export type UsuarioBloqueado = { persona: string; email: string };

export async function listarAlertasSeguridad(limite = 100): Promise<AlertaSeguridad[]> {
  const filas = (await dbSuperadmin.execute(sql`select * from superadmin_alertas_seguridad(${limite})`)) as unknown as {
    ts: Date | string;
    regla: string | null;
    detalle: string | null;
    empresa_nombre: string | null;
    usuario_nombre: string;
    usuario_email: string;
    rol_nombre: string | null;
  }[];
  return filas.map((f) => {
    const regla = esReglaFreno(f.regla) ? f.regla : null;
    return {
      ts: new Date(f.ts),
      regla,
      titulo: regla ? REGLAS_FRENO[regla].titulo : "Freno de seguridad",
      detalle: f.detalle,
      empresa: f.empresa_nombre,
      persona: f.usuario_nombre,
      email: f.usuario_email,
      rol: f.rol_nombre,
    };
  });
}

export async function listarActividadNocturna(dias = 7): Promise<ActividadNocturna[]> {
  const filas = (await dbSuperadmin.execute(sql`select * from superadmin_actividad_nocturna(${dias})`)) as unknown as {
    empresa_nombre: string;
    usuario_nombre: string;
    usuario_email: string;
    rol_nombre: string | null;
    acciones: string | number;
    ultima: Date | string;
  }[];
  return filas.map((f) => ({ empresa: f.empresa_nombre, persona: f.usuario_nombre, email: f.usuario_email, rol: f.rol_nombre, acciones: Number(f.acciones), ultima: new Date(f.ultima) }));
}

// Usuarios que Clerk bloqueó por muchos intentos fallidos de contraseña
// (campo `locked` del usuario en la API de Clerk). Si Clerk no responde,
// null: la pantalla lo dice en vez de mostrar «ninguno».
export async function listarBloqueadosClerk(): Promise<UsuarioBloqueado[] | null> {
  try {
    const cliente = await clerkClient();
    const { data } = await cliente.users.getUserList({ limit: 200 });
    return data
      .filter((u) => u.locked)
      .map((u) => ({
        persona: [u.firstName, u.lastName].filter(Boolean).join(" ") || "(sin nombre)",
        email: u.emailAddresses[0]?.emailAddress ?? "(sin correo)",
      }));
  } catch (error) {
    console.warn(`[lib/superadmin-seguridad] no se pudo consultar Clerk: ${error instanceof Error ? error.name : "error"}`);
    return null;
  }
}

// Cada visita a la pantalla queda en la auditoría (el superadmin solo
// puede escribirla, no leerla ni borrarla).
export async function registrarVistaSeguridad(superadminUsuarioId: string): Promise<void> {
  await dbSuperadmin.insert(auditoria).values({
    id: randomUUID(),
    usuarioId: superadminUsuarioId,
    actorTipo: "persona",
    accion: "superadmin_ver_seguridad",
    entidad: "seguridad",
    detalle: "Abrió la pantalla de Seguridad (ve nombre y correo por la excepción de seguridad a D8).",
  });
}
