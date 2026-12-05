"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso } from "@/lib/permisos";
import { listarCuentasConectadas, CandadoDeRenovacionError, CuentaDesconectadaError, RenovacionTokenFallidaError } from "@/lib/ml/cuentas";
import { LimiteMercadoLibreError, MlNoAutorizadoError, MlSinPermisoAppError } from "@/lib/ml/cliente";
import { buscarItemPorSku } from "@/lib/ml/buscar-item-por-sku";
import { idItemDesdeLinkMl } from "../formulario-logica";

async function empresaActivaDe(usuarioId: string) {
  const propias = await listarEmpresasDeUsuario(usuarioId);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) throw new Error("No se encontró tu empresa activa.");
  return empresa;
}

export type EstadoImportarSku =
  | { tipo: "inicial" }
  | { tipo: "no_encontrado"; sku: string }
  | { tipo: "error"; mensaje: string; sku: string };

// Nunca error.message crudo hacia la UI (mismo criterio que
// app/api/ml/publicar/_ayudantes.ts): se mapea por instanceof a un texto fijo.
function mensajeDeErrorPorCuenta(error: unknown, nickname: string): string {
  if (error instanceof CuentaDesconectadaError) return `La cuenta ${nickname} está desconectada, hay que reconectarla.`;
  if (error instanceof MlNoAutorizadoError || error instanceof RenovacionTokenFallidaError) return `La conexión con ${nickname} ya no es válida, hay que reconectarla.`;
  if (error instanceof MlSinPermisoAppError) return `Mercado Libre no deja a la aplicación buscar por SKU en ${nickname}.`;
  if (error instanceof LimiteMercadoLibreError) return "Mercado Libre está limitando las consultas, intenta en un minuto.";
  if (error instanceof CandadoDeRenovacionError) return `La cuenta ${nickname} se está renovando, intenta de nuevo en unos segundos.`;
  return "Mercado Libre no respondió, intenta de nuevo en un momento.";
}

// Parte 3, punto A.1 — "Importar por SKU propio": varias cuentas elegidas,
// se prueba cada una en orden (cada una en su propio try/catch: una que
// falla no impide probar las demás) hasta la primera que tenga el SKU.
// Solo el ÉXITO navega (redirect → ?importarItemId/importarCuentaId, que
// page.tsx resuelve con importarItemCompleto). "No encontrado", validación
// y errores DEVUELVEN estado: no navegan, así el formulario de abajo no se
// reinicia ni pierde lo que la persona ya escribió.
export async function buscarImportacionPorSkuAction(_estadoPrevio: EstadoImportarSku, formData: FormData): Promise<EstadoImportarSku> {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");
  const empresa = await empresaActivaDe(usuario.id);
  await requierePermiso(usuario.id, empresa.id, "inventario", "consultar");

  const cuentaIds = formData.getAll("cuentaId").map(String).filter(Boolean);
  const sku = String(formData.get("sku") ?? "").trim();
  if (cuentaIds.length === 0 || !sku) {
    return { tipo: "error", mensaje: "Elige al menos una cuenta y escribe el SKU.", sku };
  }

  let cuentas: Awaited<ReturnType<typeof listarCuentasConectadas>>;
  try {
    cuentas = await listarCuentasConectadas(empresa.id);
  } catch (error) {
    console.error("[importar-sku] no se pudieron listar las cuentas:", error instanceof Error ? error.message.slice(0, 300) : "error desconocido");
    return { tipo: "error", mensaje: "No se pudieron leer las cuentas conectadas, intenta de nuevo.", sku };
  }

  const fallos: string[] = [];
  let encontrado: { itemId: string; cuentaId: string } | null = null;
  for (const cuentaId of cuentaIds) {
    const cuenta = cuentas.find((c) => c.id === cuentaId && !c.desconectadaTs);
    if (!cuenta) continue;
    try {
      const item = await buscarItemPorSku(empresa.id, { id: cuenta.id, cuentaIdExterna: cuenta.cuentaIdExterna }, sku);
      if (item) {
        encontrado = { itemId: item.itemId, cuentaId: cuenta.id };
        break;
      }
    } catch (error) {
      console.error("[importar-sku] falló la búsqueda en una cuenta:", error instanceof Error ? error.message.slice(0, 300) : "error desconocido");
      fallos.push(mensajeDeErrorPorCuenta(error, cuenta.nickname));
    }
  }

  // redirect() lanza internamente: va FUERA de todo try/catch.
  if (encontrado) {
    const params = new URLSearchParams({ importarItemId: encontrado.itemId, importarCuentaId: encontrado.cuentaId, importarOrigen: "sku" });
    redirect(`/panel/publicar?${params.toString()}#importar`);
  }

  // Si alguna cuenta falló no se puede afirmar "no existe": se avisa el error.
  if (fallos.length > 0) return { tipo: "error", mensaje: Array.from(new Set(fallos)).join(" "), sku };
  return { tipo: "no_encontrado", sku };
}

// Parte 3, punto A.2 — "Importar desde un link": el texto pegado se
// interpreta con idItemDesdeLinkMl (formulario-logica.ts, puro, sin
// llamar a nada) y recién con ese id ya validado se pide el ítem por la
// API OFICIAL, con el token de la PRIMERA cuenta conectada de la
// empresa — nunca se scrapea la página del link (prohibido, ver
// CLAUDE.md: "server-side scraping of ML is prohibited"). Si el link
// no trae ningún id reconocible, o la empresa no tiene ninguna cuenta
// conectada todavía, se avisa ANTES de intentar nada contra Mercado
// Libre.
export async function buscarImportacionPorLinkAction(formData: FormData): Promise<void> {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");
  const empresa = await empresaActivaDe(usuario.id);
  await requierePermiso(usuario.id, empresa.id, "inventario", "consultar");

  const link = String(formData.get("link") ?? "").trim();
  const itemId = idItemDesdeLinkMl(link);
  if (!itemId) {
    redirect(`/panel/publicar?importarLinkError=formato#importar`);
  }

  const cuentas = (await listarCuentasConectadas(empresa.id)).filter((c) => !c.desconectadaTs);
  const cuenta = cuentas[0];
  if (!cuenta) {
    redirect(`/panel/publicar?importarLinkError=sin_cuenta#importar`);
  }

  // La verificación real de "¿Mercado Libre nos deja traer este ítem?"
  // (403/404 típico de una publicación ajena) pasa en page.tsx, al
  // llamar importarItemCompleto — acá solo se resuelve el id y la
  // cuenta con la que se va a intentar.
  const params = new URLSearchParams({ importarItemId: itemId, importarCuentaId: cuenta.id, importarOrigen: "link" });
  redirect(`/panel/publicar?${params.toString()}#importar`);
}
