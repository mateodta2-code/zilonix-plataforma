import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { normalizarParametro } from "@/lib/filtros-listado";
import { parsearFiltroArchivados } from "@/lib/inventario/archivar-sku";
import { armarDescargaParaEditar, listarProductosParaEditar } from "@/lib/inventario/actualizacion-masiva-productos";
import { armarCsv, fechaArchivoBogota } from "@/lib/csv-exportar";
import { armarXlsx, TIPO_CONTENIDO_XLSX } from "@/lib/xlsx-exportar";

// Issue #280 — «Descargar productos para editar» de la tarjeta
// «Actualización masiva» de /panel/sku: los productos actuales en el
// MISMO formato que se sube (hoja «PRODUCTOS», que es la que lee
// leerXlsx), para editarlos y volver a subirlos tal cual. Route Handler
// porque devuelve un archivo crudo. Pide inventario.modificar (el mismo
// permiso de la actualización); costo y precio salen solo con
// finanzas.consultar. Solo lee, por dbComoEmpresa (RLS). Por partes de
// 1000 (?parte=N): nunca una fila de aviso dentro de los datos, porque
// rompería la subida.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // Excel por defecto; CSV solo con ?formato=csv exacto.
  const formato = params.getAll("formato").length === 1 && params.get("formato") === "csv" ? "csv" : "xlsx";
  const parteTexto = params.get("parte");
  const parte = parteTexto === null || parteTexto === "" ? 1 : /^\d{1,6}$/.test(parteTexto) ? Number(parteTexto) : NaN;
  if (!Number.isSafeInteger(parte) || parte < 1) return NextResponse.json({ error: "Parte inválida." }, { status: 400 });

  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) return NextResponse.json({ error: "Sin sesión." }, { status: 401 });

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) return NextResponse.json({ error: "Sin empresa activa." }, { status: 400 });

  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "modificar");
  } catch (error) {
    if (error instanceof SinPermisoError) return NextResponse.json({ error: "Tu rol no puede modificar SKU." }, { status: 403 });
    throw error;
  }

  let veFinanzas = true;
  try {
    await requierePermiso(usuario.id, empresa.id, "finanzas", "consultar");
  } catch (error) {
    if (!(error instanceof SinPermisoError)) throw error;
    veFinanzas = false;
  }

  const q = normalizarParametro(params.get("q") ?? undefined);
  const archivados = parsearFiltroArchivados(normalizarParametro(params.get("archivados") ?? undefined));
  const { filas } = await listarProductosParaEditar(empresa.id, { q, archivados, parte });
  const { encabezados, cuerpo } = armarDescargaParaEditar(filas, { incluirFinanzas: veFinanzas });

  // El nombre del archivo nunca lleva datos de la persona.
  const nombre = `productos-para-editar-${fechaArchivoBogota()}${archivados ? "-archivados" : ""}${parte > 1 ? `-parte-${parte}` : ""}.${formato}`;
  const contenido = formato === "xlsx" ? armarXlsx(encabezados, cuerpo, { nombreHoja: "PRODUCTOS" }) : armarCsv(encabezados, cuerpo);
  return new NextResponse(contenido, {
    headers: {
      "content-type": formato === "xlsx" ? TIPO_CONTENIDO_XLSX : "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${nombre}"`,
      "cache-control": "no-store",
    },
  });
}
