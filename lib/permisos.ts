import { obtenerMiMembresia, type MiMembresia } from "@/lib/membresias";
import { tienePermiso, type Accion, type Modulo } from "@/lib/roles";
import { estadoFreno } from "@/lib/seguridad/freno";
import type { ReglaFreno } from "@/lib/seguridad/reglas-freno";

export class SinPermisoError extends Error {
  constructor(modulo: Modulo, accion: Accion) {
    super(`No tienes permiso para "${accion}" en "${modulo}".`);
    this.name = "SinPermisoError";
  }
}

// Freno de seguridad (28-nov, lib/seguridad/freno.ts): la persona tiene
// permiso, pero está haciendo algo inusual (ráfaga de cambios, precios en
// masa, accesos…) y queda frenada unos minutos. Hereda de SinPermisoError
// a propósito: las pantallas que ya manejan «sin permiso» no se rompen
// (esconden los botones de editar) y las acciones que muestran el mensaje
// del error dicen por qué.
export class FrenoSeguridadError extends SinPermisoError {
  readonly regla: ReglaFreno;
  constructor(regla: ReglaFreno, mensaje: string) {
    super("configuracion" as Modulo, "modificar");
    this.message = mensaje;
    this.name = "FrenoSeguridadError";
    this.regla = regla;
  }
}

// Las reglas específicas (precios, invitaciones, quitar accesos, roles)
// se llaman desde su acción, antes de hacer el cambio.
export async function exigirSinFreno(empresaId: string, usuarioId: string, regla: ReglaFreno): Promise<void> {
  const estado = await estadoFreno(empresaId, usuarioId, regla);
  if (estado.frenado) throw new FrenoSeguridadError(estado.regla, estado.mensaje);
}

// Tarea 1.8 — la ÚNICA función que toda ruta de negocio debe llamar
// antes de leer o escribir algo de una empresa: "¿este usuario puede
// [accion] en [modulo] de esta empresa?". Las tareas 1.6 y 1.7 hacían
// esta pregunta a mano, cada pantalla con su propio candado
// provisional ("solo el Dueño puede...") — acá se vuelve una sola
// función, y scripts/verificar-permisos.test.ts hace fallar el CI si
// una ruta que toca datos de negocio no la llama.
//
// Lanza SinPermisoError (nunca devuelve false en silencio) — una ruta
// que no la captura deja que el error.tsx de su carpeta muestre el
// mensaje; una que quiere un mensaje propio la captura con try/catch.
export async function requierePermiso(
  usuarioId: string,
  empresaId: string,
  modulo: Modulo,
  accion: Accion
): Promise<MiMembresia> {
  const miMembresia = await obtenerMiMembresia(usuarioId, empresaId);
  if (!miMembresia || !tienePermiso(miMembresia.permisos, modulo, accion)) {
    throw new SinPermisoError(modulo, accion);
  }
  // Freno general (28-nov): todo lo que no es consultar pasa por acá, así
  // que una ráfaga de cambios queda frenada en cualquier módulo.
  if (accion !== "consultar") await exigirSinFreno(empresaId, usuarioId, "rafaga");
  return miMembresia;
}

// Issue #126 — algunas cosas las decide solo el Dueño de la empresa (la
// meta mensual de utilidad, Sharel 24-oct y 13-nov). Tener
// finanzas.modificar no alcanza: Gerente, Auxiliar y Contador también lo
// tienen. "Dueño" es el rol que crea crearEmpresaConDueno (lib/empresas.ts):
// no se edita en /panel/roles ni se da por invitación o en Personas.
export class SoloDuenoError extends Error {
  constructor() {
    super("Solo el Dueño de la empresa puede hacer esto.");
    this.name = "SoloDuenoError";
  }
}

export async function requiereDueno(usuarioId: string, empresaId: string): Promise<MiMembresia> {
  const miMembresia = await obtenerMiMembresia(usuarioId, empresaId);
  if (!miMembresia || miMembresia.empresaSuspendida || miMembresia.rolNombre !== "Dueño") throw new SoloDuenoError();
  return miMembresia;
}
