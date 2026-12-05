"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { abrirSesion, enviarMensaje, SesionConsejoError } from "@/lib/consejo/orquestador";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { esUuid } from "@/lib/validacion";

// Consejo Zilonix. Toda acción pide sesión de superadmin propia. El debate corre
// en segundo plano: la acción vuelve enseguida y la pantalla se actualiza sola.
const RUTA = "/superadmin/consejo";

function invitadosDe(formData: FormData): string[] {
  return formData.getAll("invitados").map(String).filter(esUuid);
}

function conError(ruta: string, error: unknown): never {
  if (!(error instanceof SesionConsejoError)) throw error;
  redirect(`${ruta}?error=${encodeURIComponent(error.message)}`);
}

export async function abrirSesionAction(formData: FormData) {
  const { usuarioId } = await requiereSesionSuperadmin();
  let id = "";
  try {
    id = await abrirSesion(usuarioId, String(formData.get("tema") ?? ""), invitadosDe(formData));
  } catch (e) {
    conError(RUTA, e);
  }
  revalidatePath(RUTA);
  redirect(`${RUTA}/${id}`);
}

export async function enviarMensajeAction(formData: FormData) {
  const { usuarioId } = await requiereSesionSuperadmin();
  const id = String(formData.get("sesionId") ?? "");
  if (!esUuid(id)) redirect(`${RUTA}?error=${encodeURIComponent("Esa sesión ya no existe.")}`);
  try {
    await enviarMensaje(usuarioId, id, String(formData.get("mensaje") ?? ""), invitadosDe(formData));
  } catch (e) {
    conError(`${RUTA}/${id}`, e);
  }
  revalidatePath(`${RUTA}/${id}`);
  redirect(`${RUTA}/${id}`);
}
