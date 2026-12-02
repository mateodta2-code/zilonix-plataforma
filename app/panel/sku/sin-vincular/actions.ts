"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso } from "@/lib/permisos";
import { vincularPublicacionASku } from "@/lib/ml/sku";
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
