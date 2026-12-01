"use server";

import { redirect } from "next/navigation";
import { requierePermiso } from "@/lib/permisos";
import { crearBodega, TIPOS_BODEGA, type TipoBodega } from "@/lib/inventario/bodegas";
import { cambiarVisibilidadBodega, decidirConvenio, solicitarConvenio } from "@/lib/convenios/bodegas";
import { conAviso, mensajeParaPersona, textoDe, usuarioYEmpresaActiva } from "@/lib/inventario/sesion";

const RUTA_BODEGAS = "/panel/configuracion/bodegas";
const RUTA_CONVENIOS = RUTA_BODEGAS; // Convenios vive al final de Bodegas

// Crear una bodega propia (o externa de referencia) desde Configuración,
// con su visibilidad. inventario.crear, igual que en Productos → Bodegas.
export async function crearBodegaConfiguracionAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "inventario", "crear");
  const tipo = String(formData.get("tipo") ?? "");
  const visibilidad = formData.get("visibilidad") === "publica" ? "publica" : "privada";
  try {
    const { id } = await crearBodega(empresaId, usuarioId, {
      nombre: textoDe(formData.get("nombre")) ?? "",
      tipo: (TIPOS_BODEGA.some((t) => t.valor === tipo) ? tipo : "propia") as TipoBodega,
    });
    const ciudad = textoDe(formData.get("ciudad"));
    if (visibilidad === "publica" || ciudad) await cambiarVisibilidadBodega(empresaId, usuarioId, id, visibilidad, ciudad);
  } catch (error) {
    const mensaje = mensajeParaPersona(error);
    if (!mensaje) throw error;
    redirect(conAviso(RUTA_BODEGAS, "error", mensaje));
  }
  redirect(conAviso(RUTA_BODEGAS, "ok", "Bodega creada."));
}

// Pasar una bodega de privada a pública (o al revés) y fijar su ciudad.
export async function cambiarVisibilidadAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "inventario", "modificar");
  try {
    await cambiarVisibilidadBodega(
      empresaId,
      usuarioId,
      String(formData.get("bodegaId") ?? ""),
      formData.get("visibilidad") === "publica" ? "publica" : "privada",
      textoDe(formData.get("ciudad"))
    );
  } catch (error) {
    const mensaje = mensajeParaPersona(error);
    if (!mensaje) throw error;
    redirect(conAviso(RUTA_BODEGAS, "error", mensaje));
  }
  redirect(conAviso(RUTA_BODEGAS, "ok", "Bodega actualizada."));
}

// La vendedora pide convenio sobre una bodega pública de otra empresa.
// Aprobar o pedir convenios compromete stock de una empresa con otra:
// pide configuracion.autorizar (Dueño y Gerente). Con terceroId (un tercero
// proveedor_producto propio) el convenio es de proveedor (Refs #830).
export async function solicitarConvenioAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "configuracion", "autorizar");
  const bodegaId = String(formData.get("bodegaId") ?? "");
  const terceroId = textoDe(formData.get("terceroId")) ?? null;
  try {
    await solicitarConvenio(empresaId, usuarioId, bodegaId, terceroId);
  } catch (error) {
    const mensaje = mensajeParaPersona(error);
    if (!mensaje) throw error;
    redirect(conAviso(RUTA_CONVENIOS, "error", mensaje));
  }
  redirect(conAviso(RUTA_CONVENIOS, "ok", "Solicitud enviada. Esperando la aprobación de la dueña de la bodega."));
}

// La dueña aprueba, rechaza, pausa, reactiva o revoca un convenio.
export async function decidirConvenioAction(formData: FormData) {
  const { usuarioId, empresaId } = await usuarioYEmpresaActiva();
  await requierePermiso(usuarioId, empresaId, "configuracion", "autorizar");
  try {
    await decidirConvenio(empresaId, usuarioId, String(formData.get("convenioId") ?? ""), String(formData.get("estado") ?? ""));
  } catch (error) {
    const mensaje = mensajeParaPersona(error);
    if (!mensaje) throw error;
    redirect(conAviso(RUTA_CONVENIOS, "error", mensaje));
  }
  redirect(conAviso(RUTA_CONVENIOS, "ok", "Convenio actualizado."));
}
