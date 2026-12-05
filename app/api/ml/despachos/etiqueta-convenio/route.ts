import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso } from "@/lib/permisos";
import { obtenerDespachoConvenioParaGuia } from "@/lib/convenios/despachos";
import { EtiquetaNoImprimibleError, obtenerEtiquetasPdf } from "@/lib/ml/despachos";
import { agregarContenidoAEtiqueta, recortarGuias, reescalarEtiquetaASticker } from "@/lib/pdf-etiqueta";

// Refs #879 — «Ver guía» de la dueña del convenio (bodega que empaca) en
// «Ventas de otros vendedores». despachoId es el id de despachos_convenio
// (nunca el de despachos_ml). Excepción acotada de aislamiento: solo la
// empresa_duena_id de ESE despacho obtiene la guía, con el token de la
// vendedora usado únicamente en el servidor (obtenerEtiquetasPdf →
// lib/ml/cliente.ts, un GET). No escribe guia_vista_ts ni etiqueta_impresa_ts
// de la vendedora: esos gates son del «Marcar despachado» de ella.
export async function GET(request: NextRequest) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) return NextResponse.json({ error: "Sin sesión." }, { status: 401 });

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) return NextResponse.json({ error: "Sin empresa activa." }, { status: 400 });

  await requierePermiso(usuario.id, empresa.id, "ventas", "consultar");

  const despachoId = request.nextUrl.searchParams.get("despachoId") ?? "";
  if (!despachoId) return NextResponse.json({ error: "Falta despachoId." }, { status: 400 });
  const formato = request.nextUrl.searchParams.get("formato") === "sticker" ? "sticker" : "normal";

  // null tanto si no existe como si es de otra empresa: no se distingue.
  const despacho = await obtenerDespachoConvenioParaGuia(empresa.id, despachoId);
  if (!despacho) return NextResponse.json({ error: "Despacho no encontrado." }, { status: 404 });
  if (despacho.logisticType === "fulfillment") {
    return NextResponse.json({ error: "Un envío Full no tiene guía propia — lo despacha Mercado Libre." }, { status: 400 });
  }
  if (despacho.status !== "ready_to_ship") {
    return NextResponse.json({ error: "El envío todavía no está listo para despachar." }, { status: 409 });
  }

  try {
    const pdf = await obtenerEtiquetasPdf(despacho.empresaVendedoraId, despacho.cuentaMlId, [despacho.shipmentIdExterno]);
    let base = pdf;
    if (formato === "sticker") {
      try {
        base = await recortarGuias(pdf);
      } catch (errorRecorte) {
        console.warn(`[api/ml/despachos/etiqueta-convenio] no se pudo recortar la guía del despacho ${despachoId}:`, errorRecorte instanceof Error ? errorRecorte.message : String(errorRecorte));
      }
    }
    let conContenido = base;
    try {
      conContenido = await agregarContenidoAEtiqueta(base, despacho.items);
    } catch (errorFranja) {
      console.warn(`[api/ml/despachos/etiqueta-convenio] no se pudo agregar el contenido a la guía del despacho ${despachoId}:`, errorFranja instanceof Error ? errorFranja.message : String(errorFranja));
    }
    const cuerpo = formato === "sticker" ? await reescalarEtiquetaASticker(conContenido) : conContenido;
    return new NextResponse(cuerpo, {
      headers: { "content-type": "application/pdf", "content-disposition": `inline; filename=guia-${despacho.shipmentIdExterno}${formato === "sticker" ? "-sticker" : ""}.pdf` },
    });
  } catch (error) {
    if (error instanceof EtiquetaNoImprimibleError) return NextResponse.json({ error: error.message }, { status: 409 });
    // Mensaje fijo afuera; el detalle de ML solo en el log del servidor.
    console.warn(`[api/ml/despachos/etiqueta-convenio] no se pudo obtener la guía del despacho ${despachoId}:`, error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "No se pudo obtener la guía de Mercado Libre." }, { status: 502 });
  }
}
