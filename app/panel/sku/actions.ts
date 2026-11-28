"use server";

import { redirect } from "next/navigation";
import { requierePermiso } from "@/lib/permisos";
import { conAviso, lineasDelFormulario, usuarioYEmpresaActiva } from "@/lib/inventario/sesion";
import { stockPorBodegaDeSkus } from "@/lib/inventario/stock";
import { definirKit, KitSeContieneASiMismoError, listarSkus } from "@/lib/ml/sku";

// Pedido de Franky (28-nov, Refs #280) — el módulo unificado «Crear
// producto (SKU)» vive en /panel/sku. El alta ya no está acá: la hace
// crearProductoAction (app/panel/sku/crear/actions.ts, con costo,
// precio y stock). Acá queda «Definir kit», que reutiliza definirKit()
// de lib/ml/sku.ts tal cual (hasta ahora no tenía pantalla).
const RUTA = "/panel/sku";
// Mismo número de líneas que pinta la tarjeta de /panel/sku (LINEAS_KIT).
const MAXIMO_COMPONENTES_KIT = 6;
const CANTIDAD_MAXIMA_COMPONENTE = 10_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function definirKitAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "inventario", "modificar");

  const skuKitId = String(formData.get("skuKitId") ?? "").trim();
  if (!UUID_RE.test(skuKitId)) redirect(conAviso(RUTA, "error", "Elige el SKU que va a ser kit."));

  // definirKit() no revisa que los ids sean de esta empresa ni que el
  // componente sea un SKU simple: se valida acá contra el catálogo de
  // la empresa activa (RLS) antes de llamarla.
  const catalogo = new Map((await listarSkus(empresaId)).map((s) => [s.id, s]));
  const kit = catalogo.get(skuKitId);
  if (!kit) redirect(conAviso(RUTA, "error", "Ese SKU no existe en tu empresa."));

  const sumadas = new Map<string, number>();
  for (const linea of lineasDelFormulario(formData, MAXIMO_COMPONENTES_KIT)) {
    const componente = catalogo.get(linea.skuId);
    if (!componente) redirect(conAviso(RUTA, "error", "Uno de los componentes no existe en tu empresa."));
    if (!Number.isSafeInteger(linea.cantidad) || linea.cantidad < 1 || linea.cantidad > CANTIDAD_MAXIMA_COMPONENTE) {
      redirect(conAviso(RUTA, "error", `La cantidad de ${componente.codigo} tiene que ser un número entero entre 1 y ${CANTIDAD_MAXIMA_COMPONENTE.toLocaleString("es-CO")}.`));
    }
    if (componente.esKit && componente.id !== skuKitId) {
      redirect(conAviso(RUTA, "error", `${componente.codigo} ya es un kit: un kit solo se arma con SKU simples.`));
    }
    // El mismo componente en dos líneas se suma (la base no admite dos
    // filas del mismo componente en un kit).
    sumadas.set(linea.skuId, (sumadas.get(linea.skuId) ?? 0) + linea.cantidad);
  }
  if (sumadas.size === 0) redirect(conAviso(RUTA, "error", "Agrega al menos un componente con su cantidad."));

  // Un kit no tiene saldo propio por bodega (su disponible es cuántos se
  // pueden armar): convertir un SKU simple que todavía tiene stock lo
  // dejaría «escondido». Primero se saca ese stock en Inventario.
  if (!kit.esKit) {
    const stock = (await stockPorBodegaDeSkus(empresaId, [kit.id])).get(kit.id);
    if (stock && stock.porBodega.some((b) => b.disponible !== 0)) {
      redirect(conAviso(RUTA, "error", `${kit.codigo} tiene stock propio en bodega: ajústalo a 0 en Inventario antes de convertirlo en kit.`));
    }
  }

  try {
    await definirKit(
      empresaId,
      usuarioId,
      kit.id,
      [...sumadas].map(([skuComponenteId, cantidad]) => ({ skuComponenteId, cantidad }))
    );
  } catch (error) {
    if (error instanceof KitSeContieneASiMismoError) {
      redirect(conAviso(RUTA, "error", `Un kit no puede contenerse a sí mismo: quita ${kit.codigo} de los componentes.`));
    }
    throw error;
  }
  redirect(conAviso(RUTA, "ok", `Kit ${kit.codigo} definido con ${sumadas.size} componente(s).`));
}
