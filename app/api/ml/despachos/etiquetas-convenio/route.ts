import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso } from "@/lib/permisos";
import { obtenerDespachoConvenioParaGuia, type DespachoConvenioParaGuia } from "@/lib/convenios/despachos";
import { EtiquetaNoImprimibleError, obtenerEtiquetasPdfPorEnvio } from "@/lib/ml/despachos";
import { prepararGuiaDeLote, unirPdfs } from "@/lib/pdf-etiqueta";

// Refs #879 — impresión masiva de la dueña del convenio («Ventas de otros
// vendedores»). Los ids que llegan son de despachos_convenio (nunca de
// despachos_ml). Decisión de autorización: si UN solo id no es de la empresa
// de la sesión (empresa_duena_id) o no se puede imprimir, se RECHAZA TODO el
// request (404/400/409) antes de pedir ningún token ni llamar a ML — nada de
// saltarse ids en silencio. shipmentId, cuenta y token se resuelven en el
// servidor (obtenerDespachoConvenioParaGuia → obtenerEtiquetasPdfPorEnvio →
// lib/ml/cliente.ts, solo GET). Un lote = una sola vendedora y una sola cuenta
// ML. No escribe guia_vista_ts ni etiqueta_impresa_ts de la vendedora.
const MAX_POR_LOTE = 50;

export async function POST(request: NextRequest) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) return NextResponse.json({ error: "Sin sesión." }, { status: 401 });

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) return NextResponse.json({ error: "Sin empresa activa." }, { status: 400 });

  await requierePermiso(usuario.id, empresa.id, "ventas", "modificar");

  const formData = await request.formData();
  const ids = [...new Set(formData.getAll("despachoId").map(String))];
  if (ids.length === 0) return NextResponse.json({ error: "No se eligió ningún despacho." }, { status: 400 });
  if (ids.length > MAX_POR_LOTE) return NextResponse.json({ error: `Elige máximo ${MAX_POR_LOTE} despachos por lote.` }, { status: 400 });
  const sticker = formData.get("formato") === "sticker";

  const despachos: DespachoConvenioParaGuia[] = [];
  for (const id of ids) {
    // null si no existe o es de otra empresa: no se distingue.
    const d = await obtenerDespachoConvenioParaGuia(empresa.id, id);
    if (!d) return NextResponse.json({ error: "Despacho no encontrado." }, { status: 404 });
    if (d.logisticType === "fulfillment") return NextResponse.json({ error: "Un envío Full no tiene guía propia — lo despacha Mercado Libre." }, { status: 400 });
    if (d.status !== "ready_to_ship") return NextResponse.json({ error: "Alguno de los envíos todavía no está listo para despachar." }, { status: 409 });
    despachos.push(d);
  }
  const { empresaVendedoraId, cuentaMlId } = despachos[0];
  if (despachos.some((d) => d.empresaVendedoraId !== empresaVendedoraId || d.cuentaMlId !== cuentaMlId)) {
    return NextResponse.json({ error: "Elige despachos de un solo vendedor y una sola cuenta de Mercado Libre a la vez." }, { status: 400 });
  }

  try {
    const shipmentIds = despachos.map((d) => d.shipmentIdExterno);
    const pdfs = await obtenerEtiquetasPdfPorEnvio(empresaVendedoraId, cuentaMlId, shipmentIds);
    const guias = await Promise.all(
      pdfs.map(async (pdf, i) => {
        try {
          return await prepararGuiaDeLote(pdf, despachos[i].items, sticker);
        } catch (errorFormato) {
          console.warn(`[api/ml/despachos/etiquetas-convenio] no se pudo ajustar la guía del envío ${shipmentIds[i]}, va la de Mercado Libre tal cual:`, errorFormato instanceof Error ? errorFormato.message : String(errorFormato));
          return pdf;
        }
      })
    );
    const cuerpo = guias.length === 1 ? guias[0] : await unirPdfs(guias);
    return new NextResponse(cuerpo, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename=etiquetas-convenio${sticker ? "-sticker" : ""}.pdf` } });
  } catch (error) {
    if (error instanceof EtiquetaNoImprimibleError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.warn("[api/ml/despachos/etiquetas-convenio] no se pudo imprimir el lote:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "No se pudieron obtener las guías de Mercado Libre." }, { status: 502 });
  }
}
