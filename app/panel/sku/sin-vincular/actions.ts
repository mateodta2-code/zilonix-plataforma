"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso } from "@/lib/permisos";
import { vincularPublicacionASku } from "@/lib/ml/sku";
import { aplicarCombos } from "@/lib/ml/sku-combo-aplicar";
import { actualizarSkuPublicacionesEmpresa, CorridaSkuEnCursoError } from "@/lib/trabajos/actualizarSkuPublicacionesMl";
import { mensajeActualizarSku } from "@/lib/ml/sku-publicacion";

export async function vincularAction(formData: FormData) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) throw new Error("No se encontró tu empresa activa.");

  await requierePermiso(usuario.id, empresa.id, "inventario", "modificar");

  const publicacionId = String(formData.get("publicacionId") ?? "");
  const skuId = String(formData.get("skuId") ?? "");
  if (!publicacionId || !skuId) throw new Error("Falta elegir un SKU.");

  await vincularPublicacionASku(empresa.id, usuario.id, publicacionId, skuId);
  redirect("/panel/sku/sin-vincular");
}

// Issue #128 — «Actualizar SKU desde ML»: lee el SKU de cada publicación
// (ítem y variaciones) y lo guarda en sku_ml / publicaciones_variaciones.
// Nunca toca sku_id ni el inventario. Usuario primero, luego el permiso.
export async function actualizarSkuDesdeMlAction() {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) throw new Error("No se encontró tu empresa activa.");

  await requierePermiso(usuario.id, empresa.id, "inventario", "modificar");

  let mensaje: { clave: "ok" | "error"; texto: string };
  try {
    const r = await actualizarSkuPublicacionesEmpresa(empresa.id);
    mensaje = mensajeActualizarSku(r);
  } catch (error) {
    // Issue #828 — otra corrida de la misma empresa sigue en curso.
    if (error instanceof CorridaSkuEnCursoError) {
      mensaje = { clave: "error", texto: "Ya hay una lectura de SKU en curso para tu empresa: espera a que termine (puede tardar un minuto) y recarga la página." };
      redirect(`/panel/sku/sin-vincular?${new URLSearchParams({ [mensaje.clave]: mensaje.texto }).toString()}`);
    }
    console.error("[sin-vincular] no se pudo actualizar el SKU desde ML:", error instanceof Error ? error.name : "error");
    mensaje = { clave: "error", texto: "No se pudo leer el SKU desde Mercado Libre. Intenta de nuevo en unos minutos." };
  }
  redirect(`/panel/sku/sin-vincular?${new URLSearchParams({ [mensaje.clave]: mensaje.texto }).toString()}`);
}

const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Issue #128 — «Vincular combos»: aplica las filas marcadas de la vista
// previa. aplicarCombos vuelve a clasificar cada una dentro de su
// transacción (solo «listo», «ya existe» y «falta en inventario»): el
// formulario no decide nada.
export async function aplicarCombosAction(formData: FormData) {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");

  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) throw new Error("No se encontró tu empresa activa.");

  await requierePermiso(usuario.id, empresa.id, "inventario", "modificar");

  const ids = formData.getAll("publicacionId").map(String).filter((id) => PATRON_UUID.test(id));
  if (ids.length === 0) {
    redirect(`/panel/sku/sin-vincular?${new URLSearchParams({ combos: "1", error: "Marca al menos una publicación." }).toString()}`);
  }

  const r = await aplicarCombos(empresa.id, usuario.id, ids);
  const partes = [`${r.creados} combo(s) creados y enlazados`, `${r.enlazados} enlazado(s) a un SKU que ya existía`];
  if (r.basesCreadas > 0) partes.push(`${r.basesCreadas} SKU base creado(s) desde la tabla maestra`);
  if (r.omitidos > 0) partes.push(`${r.omitidos} omitido(s) (ya enlazados o sin base completa)`);
  const mensaje = r.errores > 0
    ? { clave: "error", texto: `${partes.join(", ")}. ${r.errores} no se pudieron aplicar: vuelve a intentar.` }
    : { clave: "ok", texto: `${partes.join(", ")}.` };
  redirect(`/panel/sku/sin-vincular?${new URLSearchParams({ combos: "1", [mensaje.clave]: mensaje.texto }).toString()}`);
}
