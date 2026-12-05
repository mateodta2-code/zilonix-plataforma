"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { guardarPrecio, PrecioInvalidoError } from "@/lib/ia/consumo";
import { requiereSesionSuperadmin } from "@/lib/superadmin";

const RUTA = "/superadmin/ia-consumo";

export async function guardarPrecioAction(formData: FormData) {
  const { usuarioId } = await requiereSesionSuperadmin();
  try {
    await guardarPrecio(usuarioId, {
      proveedor: String(formData.get("proveedor") ?? ""),
      modelo: String(formData.get("modelo") ?? ""),
      entrada: String(formData.get("entrada") ?? ""),
      salida: String(formData.get("salida") ?? ""),
    });
  } catch (e) {
    if (!(e instanceof PrecioInvalidoError)) throw e;
    redirect(`${RUTA}?error=${encodeURIComponent(e.message)}`);
  }
  revalidatePath(RUTA);
  redirect(`${RUTA}?ok=${encodeURIComponent("Precio guardado.")}`);
}
