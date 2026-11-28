import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { generarPlantillaCargaMasiva, nombreArchivoPlantilla, TIPO_CONTENIDO_XLSX } from "@/lib/inventario/plantilla-carga-masiva";

// Issue #280 — «Descargar plantilla» de la carga masiva en /panel/sku.
// Route Handler (no Server Action) porque devuelve un archivo crudo.
// Mismo permiso que la carga masiva: inventario.crear. No lee ni
// escribe datos de la empresa: la plantilla es igual para todas.
export async function GET() {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) return NextResponse.json({ error: "Sin sesión." }, { status: 401 });

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) return NextResponse.json({ error: "Sin empresa activa." }, { status: 400 });

  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "crear");
  } catch (error) {
    if (error instanceof SinPermisoError) return NextResponse.json({ error: "Tu rol no puede crear productos." }, { status: 403 });
    throw error;
  }

  return new NextResponse(generarPlantillaCargaMasiva(), {
    headers: {
      "content-type": TIPO_CONTENIDO_XLSX,
      "content-disposition": `attachment; filename="${nombreArchivoPlantilla()}"`,
      "cache-control": "no-store",
    },
  });
}
