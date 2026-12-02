import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { listarTrazabilidadParaExportar, parsearFiltroTrazabilidad, TOPE_EXPORTAR_TRAZABILIDAD } from "@/lib/inventario/trazabilidad";
import { armarCsv, fechaArchivoBogota, type ValorCsv } from "@/lib/csv-exportar";
import { armarDescargaKardex } from "@/lib/inventario/exportar-kardex";
import { armarXlsx, parsearFormatoExportar, TIPO_CONTENIDO_XLSX, type FormatoExportar } from "@/lib/xlsx-exportar";

// Issue #280 — «Descargar CSV» y «Descargar Excel» (?formato=xlsx) de /panel/inventario/kardex: los
// movimientos con los filtros puestos, lo más reciente primero (mismo
// orden que la pantalla). Route Handler porque devuelve un archivo
// crudo. Pide inventario.consultar; solo lee, por dbComoEmpresa (RLS).
export async function GET(request: NextRequest) {
  const formato = parsearFormatoExportar(request.nextUrl.searchParams);
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) return NextResponse.json({ error: "Sin sesión." }, { status: 401 });

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) return NextResponse.json({ error: "Sin empresa activa." }, { status: 400 });

  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "consultar");
  } catch (error) {
    if (error instanceof SinPermisoError) return NextResponse.json({ error: "Tu rol no puede ver el kardex." }, { status: 403 });
    throw error;
  }

  // Misma validación que la pantalla: lo que no pasa la lista blanca,
  // el UUID o la fecha válida se ignora y no llega a la base.
  const filtro = parsearFiltroTrazabilidad(request.nextUrl.searchParams);
  const { filas, recortado } = await listarTrazabilidadParaExportar(empresa.id, filtro);

  // Las columnas las arma una función pura (lib/inventario/exportar-kardex.ts):
  // las mismas 11, en el mismo orden, en CSV y en Excel.
  const { encabezados, cuerpo } = armarDescargaKardex(filas, { recortado, tope: TOPE_EXPORTAR_TRAZABILIDAD });

  return respuestaArchivo(formato, "kardex", "Trazabilidad", encabezados, cuerpo);
}

// El mismo encabezado y cuerpo, en el formato que se pidió (CSV por
// defecto; .xlsx solo con ?formato=xlsx).
function respuestaArchivo(formato: FormatoExportar, prefijo: string, nombreHoja: string, encabezados: string[], cuerpo: ValorCsv[][]) {
  const nombre = `${prefijo}-${fechaArchivoBogota()}.${formato}`;
  const cuerpoArchivo = formato === "xlsx" ? armarXlsx(encabezados, cuerpo, { nombreHoja }) : armarCsv(encabezados, cuerpo);
  return new NextResponse(cuerpoArchivo, {
    headers: {
      "content-type": formato === "xlsx" ? TIPO_CONTENIDO_XLSX : "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${nombre}"`,
      "cache-control": "no-store",
    },
  });
}
