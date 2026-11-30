import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { listarTrazabilidadParaExportar, parsearFiltroTrazabilidad, TOPE_EXPORTAR_TRAZABILIDAD } from "@/lib/inventario/trazabilidad";
import { armarCsv, fechaArchivoBogota, fechaIsoBogota, type ValorCsv } from "@/lib/csv-exportar";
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

  const encabezados = [
    "fecha",
    "tipo",
    "origen",
    "sku",
    "bodega",
    "delta_disponible",
    "delta_reservado",
    "saldo_disponible",
    "saldo_reservado",
    "actor",
    "referencia",
    "nota",
    // Columnas nuevas AL FINAL: las 12 de arriba siguen en el mismo
    // orden para no romper a quien ya usa el archivo.
    "producto",
    "cantidad",
    "saldo_antes",
    "saldo_despues",
    "responsable_email",
  ];
  const cuerpo: ValorCsv[][] = filas.map((f) => [
    fechaIsoBogota(f.ts),
    f.tipo,
    f.origen,
    f.skuCodigo,
    f.bodegaNombre,
    f.deltaDisponible,
    f.deltaReservado,
    f.saldoDisponible,
    f.saldoReservado,
    f.actorTipo === "sistema" ? "sistema" : (f.responsableNombre ?? "persona"),
    f.referenciaId,
    f.nota,
    f.productoNombre,
    f.cantidad,
    f.saldoAntes,
    f.saldoDespues,
    f.responsableEmail,
  ]);
  if (recortado) cuerpo.push([`Archivo recortado a ${TOPE_EXPORTAR_TRAZABILIDAD} filas: filtra por SKU, bodega o fechas para ver el resto`]);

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
