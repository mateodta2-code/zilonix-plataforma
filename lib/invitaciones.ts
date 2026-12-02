import { randomBytes, randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { dbComoEmpresa, dbComoInvitacion } from "@/db/empresa-context";
import { invitaciones, membresias, usuarios } from "@/db/schema";
import { asegurarRolDeEmpresa, type NombrePlantilla } from "@/lib/roles";
import { registrarAuditoria } from "@/lib/auditoria";

const DIAS_VALIDEZ = 7;

// Tarea 1.7 — "invita por correo con un rol" (diferencial real frente
// a Bling y Effi, docs/investigacion/bling.md y effi.md, sección D: en
// las dos el admin crea cada usuario a mano con contraseña, nunca con
// un link). Todavía no hay proveedor de correo decidido, así que el
// link se genera y se muestra en pantalla para que el dueño lo
// comparta — mandarlo por correo de verdad es un paso de transporte
// que se agrega después, sin tocar este diseño.
export async function crearInvitacion(params: {
  empresaId: string;
  empresaNombre: string;
  email: string;
  rolNombre: NombrePlantilla;
  invitadoPor: string;
}): Promise<{ token: string }> {
  const token = randomBytes(24).toString("base64url");
  const expiraTs = new Date(Date.now() + DIAS_VALIDEZ * 24 * 60 * 60 * 1000);

  await dbComoEmpresa(params.empresaId, async (tx) => {
    const rolId = await asegurarRolDeEmpresa(tx, params.empresaId, params.rolNombre);
    await tx.insert(invitaciones).values({
      id: randomUUID(),
      empresaId: params.empresaId,
      email: params.email,
      rolId,
      empresaNombre: params.empresaNombre,
      rolNombre: params.rolNombre,
      token,
      invitadoPor: params.invitadoPor,
      expiraTs,
    });
    await registrarAuditoria(tx, {
      empresaId: params.empresaId,
      usuarioId: params.invitadoPor,
      actorTipo: "persona",
      accion: "invitar",
      entidad: "invitacion",
      detalle: `Invitó a ${params.email} como ${params.rolNombre}.`,
    });
  });

  return { token };
}

export type InvitacionPublica = {
  empresaNombre: string;
  rolNombre: string;
  email: string;
  expirada: boolean;
  yaAceptada: boolean;
};

// Lectura previa a aceptar — funciona sin sesión (dbComoInvitacion con
// usuarioId=null): el token en la URL ES el permiso, ver nota en
// db/empresa-context.ts.
export async function obtenerInvitacionPorToken(token: string): Promise<InvitacionPublica | null> {
  return dbComoInvitacion(token, null, async (tx) => {
    const filas = await tx.select().from(invitaciones).where(eq(invitaciones.token, token));
    if (filas.length === 0) return null;
    const inv = filas[0];
    return {
      empresaNombre: inv.empresaNombre,
      rolNombre: inv.rolNombre,
      email: inv.email,
      expirada: inv.expiraTs.getTime() < Date.now(),
      yaAceptada: inv.aceptadaTs !== null,
    };
  });
}

export class InvitacionParaOtroCorreoError extends Error {
  constructor() {
    super("Esta invitación es para otro correo; inicia sesión con ese correo.");
    this.name = "InvitacionParaOtroCorreoError";
  }
}

// Issue #844 — el token solo prueba que alguien tiene el link, no que sea
// la persona invitada: un link reenviado le daba acceso al panel de otra
// empresa. Se exige que el correo de la cuenta coincida con el invitado.
export function mismoCorreo(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").trim().toLowerCase();
  return x !== "" && x === (b ?? "").trim().toLowerCase();
}

export async function aceptarInvitacion(token: string, usuarioId: string): Promise<{ empresaId: string }> {
  const resultado = await dbComoInvitacion(token, usuarioId, async (tx) => {
    const filas = await tx.select().from(invitaciones).where(eq(invitaciones.token, token));
    if (filas.length === 0) throw new Error("Invitación no encontrada.");
    const inv = filas[0];
    if (inv.expiraTs.getTime() < Date.now()) throw new Error("Esta invitación ya venció.");

    // Se devuelve una señal en vez de lanzar: lanzar revertiría la
    // transacción y el intento rechazado no podría quedar en auditoría.
    const [u] = await tx.select({ email: usuarios.email }).from(usuarios).where(eq(usuarios.id, usuarioId));
    if (!mismoCorreo(u?.email, inv.email)) return { rechazada: true as const, empresaId: inv.empresaId };

    let yaEraMiembro = Boolean(inv.aceptadaTs);
    if (!inv.aceptadaTs) {
      try {
        // Tarea 1.12 — bug real encontrado en vivo en staging: un
        // try/catch de JavaScript alrededor de este insert NO alcanza
        // a "perdonar" el choque con la restricción única — Postgres
        // deja TODA la transacción envenenada en cuanto una sentencia
        // falla (hay que hacer ROLLBACK o ROLLBACK TO SAVEPOINT, un
        // catch de JS no lo deshace solo), así que el UPDATE de abajo
        // también reventaba. tx.transaction(...) anidado SÍ crea un
        // SAVEPOINT real en Drizzle (node_modules/drizzle-orm/
        // postgres-js/session.js) — si este insert falla, solo se
        // deshace él, la transacción de afuera sigue sana.
        await tx.transaction(async (tx2) => {
          await tx2.insert(membresias).values({ id: randomUUID(), usuarioId, empresaId: inv.empresaId, rolId: inv.rolId });
        });
      } catch (error) {
        // 23505 = unique_violation (membresias_usuario_empresa_unica) —
        // ya era miembro, por ejemplo si volvió a abrir el mismo link.
        // No es un error real, solo no hay nada nuevo que crear.
        if (!(error && typeof error === "object" && "code" in error && error.code === "23505")) throw error;
        yaEraMiembro = true;
      }
      await tx.update(invitaciones).set({ aceptadaTs: new Date() }).where(eq(invitaciones.id, inv.id));
    }

    return { rechazada: false as const, empresaId: inv.empresaId, yaEraMiembro };
  });

  if (resultado.rechazada) {
    // Sin token ni correos en el detalle, a propósito.
    await dbComoEmpresa(resultado.empresaId, (tx) =>
      registrarAuditoria(tx, {
        empresaId: resultado.empresaId,
        usuarioId,
        actorTipo: "persona",
        accion: "rechazar_invitacion_otro_correo",
        entidad: "invitacion",
        detalle: "Intento de aceptar una invitación dirigida a otro correo.",
      })
    );
    throw new InvitacionParaOtroCorreoError();
  }
  const { empresaId, yaEraMiembro } = resultado;

  // Tarea 1.9 — el registro de auditoría se escribe aparte, ya con la
  // empresa activa de verdad (dbComoEmpresa), no dentro de
  // dbComoInvitacion(): esa transacción fija empresa_actual a un
  // UUID centinela (ver db/empresa-context.ts) porque todavía no hay
  // membresía — escribir ahí obligaría a abrir una política de RLS
  // nueva en `auditoria` solo para este caso. Acá, inmediatamente
  // después, quien acaba de aceptar YA es miembro real, así que el
  // camino normal alcanza. Solo se registra la primera vez que se
  // acepta, nunca si alguien vuelve a abrir el mismo link.
  if (!yaEraMiembro) {
    await dbComoEmpresa(empresaId, (tx) =>
      registrarAuditoria(tx, {
        empresaId,
        usuarioId,
        actorTipo: "persona",
        accion: "aceptar_invitacion",
        entidad: "membresia",
        detalle: "Se unió a la empresa aceptando una invitación.",
      })
    );
  }

  return { empresaId };
}
