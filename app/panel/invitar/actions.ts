"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { crearInvitacion } from "@/lib/invitaciones";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { NOMBRES_PLANTILLA, permisosDeRolesPorNombre, plantillasQuePuedeDar, type NombrePlantilla } from "@/lib/roles";
import { exigirSinFreno, requierePermiso } from "@/lib/permisos";

export async function crearInvitacionAction(formData: FormData) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const empresaId = cookies().get("empresa_actual")?.value;
  const propias = await listarEmpresasDeUsuario(usuario.id);
  // Mismo criterio que page.tsx: si la cookie falta o quedó vieja, se usa
  // la primera empresa (si no, la pantalla se ve bien y el envío falla).
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) throw new Error("No se encontró tu empresa activa.");

  // Tarea 1.8 — invitar es "crear" en "personas". Reemplaza el
  // candado "solo el Dueño invita" de la 1.7: requierePermiso() lanza
  // SinPermisoError si el rol de quien manda el formulario no lo
  // tiene, aunque haya manipulado el HTML para saltarse la pantalla.
  const miMembresia = await requierePermiso(usuario.id, empresa.id, "personas", "crear");
  // Freno de seguridad (28-nov): muchas invitaciones en poco tiempo.
  await exigirSinFreno(empresa.id, usuario.id, "invitaciones");

  const email = String(formData.get("email") ?? "").trim();
  const rolNombre = String(formData.get("rol") ?? "") as NombrePlantilla;
  if (!email) throw new Error("El correo es obligatorio.");
  if (!NOMBRES_PLANTILLA.includes(rolNombre)) throw new Error("Elige un rol válido.");

  // Issue #124 — candado contra escalada: el selector de la pantalla
  // ya esconde los roles que esta persona no puede dar, pero eso es
  // solo HTML. Acá se vuelve a comprobar en el servidor, contra los
  // permisos reales de su rol y del rol que se va a dar.
  const permisosExistentes = await permisosDeRolesPorNombre(empresa.id);
  if (!plantillasQuePuedeDar(miMembresia.permisos, permisosExistentes).includes(rolNombre)) {
    throw new Error(`Tu rol (${miMembresia.rolNombre}) no puede invitar a alguien como ${rolNombre}: ese rol tiene permisos que tú no tienes.`);
  }

  const { token } = await crearInvitacion({
    empresaId: empresa.id,
    empresaNombre: empresa.nombre,
    email,
    rolNombre,
    invitadoPor: usuario.id,
  });

  redirect(`/panel/invitar/listo?token=${encodeURIComponent(token)}`);
}
