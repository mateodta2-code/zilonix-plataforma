import { redirect } from "next/navigation";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { SinAcceso } from "@/components/marco/SinAcceso";

// Ahora vive como pestaña del panel único de Personas. Se conserva la
// ruta para enlaces y favoritos; pide el mismo permiso de antes
// (personas/crear) ANTES de redirigir, para no bajar el candado.
export default async function InvitarPage() {
  const { usuario, activa: empresa } = await obtenerContextoPanel();
  try {
    await requierePermiso(usuario.id, empresa.id, "personas", "crear");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol no puede invitar personas a ${empresa.nombre}.`} />;
  }
  // redirect() lanza una excepción interna de Next: va fuera del try.
  redirect("/panel/personas?seccion=invitar");
}
