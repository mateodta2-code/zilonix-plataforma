import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { dbComoEmpresa } from "@/db/empresa-context";
import { auditoria } from "@/db/schema";
import { registrarAuditoria } from "@/lib/auditoria";
import { ACCION_FRENADO, BLOQUEO_MINUTOS, detalleFrenado, REGLAS_FRENO, superaLimite, type ReglaFreno } from "./reglas-freno";

// Freno de seguridad (28-nov). Cuenta en la auditoría (índice
// auditoria_empresa_usuario_ts_idx) las acciones recientes del usuario en
// la empresa. Si llega al límite de la regla, deja la marca
// «seguridad.frenado» (que ve el superadmin en /superadmin/seguridad) y
// responde «frenado»; mientras esa marca tenga menos de BLOQUEO_MINUTOS,
// sigue frenado sin volver a contar. Quien lanza el error es
// lib/permisos.ts (exigirSinFreno), para no tener importaciones en círculo.
//
// Dentro de las pruebas (VITEST) no corre salvo { forzar: true }: las
// pruebas hacen decenas de cambios por segundo con el mismo usuario y
// quedarían frenadas. El freno se prueba aparte, forzado.
export type EstadoFreno = { frenado: false } | { frenado: true; regla: ReglaFreno; mensaje: string };

export async function estadoFreno(empresaId: string, usuarioId: string, regla: ReglaFreno, opciones: { forzar?: boolean } = {}): Promise<EstadoFreno> {
  if (process.env.VITEST && !opciones.forzar) return { frenado: false };
  const definicion = REGLAS_FRENO[regla];
  const frenado: EstadoFreno = { frenado: true, regla, mensaje: definicion.mensaje };

  return dbComoEmpresa(empresaId, async (tx) => {
    const base = and(eq(auditoria.empresaId, empresaId), eq(auditoria.usuarioId, usuarioId));
    const [bloqueo] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(auditoria)
      .where(and(base, eq(auditoria.accion, ACCION_FRENADO), eq(auditoria.entidadId, regla), sql`${auditoria.ts} > now() - make_interval(mins => ${BLOQUEO_MINUTOS})`));
    if (Number(bloqueo?.n ?? 0) > 0) return frenado;

    const [cuenta] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(auditoria)
      .where(
        and(
          base,
          sql`${auditoria.ts} > now() - make_interval(mins => ${definicion.ventanaMinutos})`,
          definicion.acciones === null ? ne(auditoria.accion, ACCION_FRENADO) : inArray(auditoria.accion, [...definicion.acciones])
        )
      );
    const acciones = Number(cuenta?.n ?? 0);
    if (!superaLimite(regla, acciones)) return { frenado: false };

    await registrarAuditoria(tx, {
      empresaId,
      usuarioId,
      actorTipo: "persona",
      accion: ACCION_FRENADO,
      entidad: "seguridad",
      entidadId: regla,
      detalle: detalleFrenado(regla, acciones),
    });
    return frenado;
  });
}
