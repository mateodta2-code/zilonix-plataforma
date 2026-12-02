import { redirect } from "next/navigation";
import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { SinAcceso } from "@/components/marco/SinAcceso";

// Ahora vive como pestaña del panel único de Personas. Se conserva la
// ruta porque las acciones de roles hacen redirect("/panel/roles"); pide
// el mismo permiso de antes (configuracion/autorizar) ANTES de redirigir.
export default async function RolesPage() {
  const { usuario, activa: empresa } = await obtenerContextoPanel();
  try {
    await requierePermiso(usuario.id, empresa.id, "configuracion", "autorizar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    return <SinAcceso mensaje={`Tu rol no puede ajustar los roles de ${empresa.nombre}.`} />;
  }
  // redirect() lanza una excepción interna de Next: va fuera del try.
  redirect("/panel/personas?seccion=roles");
}
