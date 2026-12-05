import { cookies } from "next/headers";
import { respuestaSiEmpresaCambio } from "@/app/api/ml/publicar/_ayudantes";
import { NextRequest, NextResponse } from "next/server";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso } from "@/lib/permisos";
import { obtenerAccessTokenVigente, obtenerSitioDeCuenta } from "@/lib/ml/cuentas";
import { calentarArbolCategorias } from "@/lib/ml/publicar";
import { respuestaDeErrorMl, respuestaSiCuentaIdInvalido, respuestaSiSinPermiso } from "../../_ayudantes";

// Calienta el árbol de categorías en memoria (issue #933): la primera búsqueda
// de cada proceso descarga ~12 k categorías; así ya está lista (o en camino)
// cuando la persona busca. Mismo permiso que buscar; nunca escribe nada.
export async function GET(request: NextRequest) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) return NextResponse.json({ error: "Sin sesión." }, { status: 401 });

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) return NextResponse.json({ error: "Sin empresa activa." }, { status: 400 });
  const respuestaEmpresa = respuestaSiEmpresaCambio(request, empresa.id);
  if (respuestaEmpresa) return respuestaEmpresa;

  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "crear");
  } catch (error) {
    const respuestaPermiso = respuestaSiSinPermiso(error);
    if (respuestaPermiso) return respuestaPermiso;
    throw error;
  }

  const cuentaId = request.nextUrl.searchParams.get("cuentaId");
  const respuestaId = respuestaSiCuentaIdInvalido(cuentaId);
  if (respuestaId) return respuestaId;

  try {
    const token = await obtenerAccessTokenVigente(empresa.id, cuentaId as string);
    const { siteId } = await obtenerSitioDeCuenta(empresa.id, cuentaId as string);
    calentarArbolCategorias(siteId, token); // sin esperar: solo deja el árbol listo en memoria
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return respuestaDeErrorMl(error);
  }
}
