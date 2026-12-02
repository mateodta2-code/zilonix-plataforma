"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { InvitacionParaOtroCorreoError, aceptarInvitacion } from "@/lib/invitaciones";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";

export async function aceptarInvitacionAction(formData: FormData) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const token = String(formData.get("token") ?? "");
  if (!token) throw new Error("Falta el token de la invitación.");

  let empresaId: string;
  try {
    ({ empresaId } = await aceptarInvitacion(token, usuario.id));
  } catch (error) {
    // No se fija la cookie: se vuelve a la página con el aviso.
    if (error instanceof InvitacionParaOtroCorreoError) {
      redirect(`/invitacion/${encodeURIComponent(token)}?error=otro-correo`);
    }
    throw error;
  }

  cookies().set("empresa_actual", empresaId, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
  redirect("/panel");
}
