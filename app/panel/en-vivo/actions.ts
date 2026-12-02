"use server";

import { revalidatePath } from "next/cache";
import { leerEnVivo, type DatosEnVivo } from "@/lib/en-vivo/datos";
import { leerConstelacion, type DatosConstelacion } from "@/lib/en-vivo/constelacion";
import { leerMontoMeta } from "@/lib/en-vivo/calculo";
import { guardarMetaVentasDia, quitarMetaVentasDia } from "@/lib/en-vivo/meta-dia";
import { EmpresaCambiadaError, exigirEmpresaEsperada } from "@/lib/inventario/sesion";
import { requiereDueno, requierePermiso, SinPermisoError, SoloDuenoError } from "@/lib/permisos";

// Inicio «En vivo» (29-nov). El bloque de Inicio vuelve a pedir los datos
// cada SEGUNDOS_REFRESCO con leerEnVivoAction (ventas.consultar, lo pide
// lib/en-vivo/datos.ts). La meta de ventas del día la fija o la quita solo
// el Dueño.

export type ResultadoEnVivo = { ok: true; datos: DatosEnVivo } | { ok: false; mensaje: string; cambioEmpresa?: true };
export type ResultadoMeta = { ok: true } | { ok: false; mensaje: string; cambioEmpresa?: true };
export type ResultadoConstelacion = { ok: true; datos: DatosConstelacion } | { ok: false; mensaje: string; cambioEmpresa?: true };

function sinEmpresa(error: unknown): null {
  if (error instanceof EmpresaCambiadaError) return null;
  throw error;
}

const CAMBIO_EMPRESA = { ok: false, cambioEmpresa: true, mensaje: "Cambiaste de empresa; se recarga la pantalla." } as const;

export async function leerEnVivoAction(empresaIdEsperada: string): Promise<ResultadoEnVivo> {
  const sesion = await exigirEmpresaEsperada(empresaIdEsperada).catch(sinEmpresa);
  if (!sesion) return CAMBIO_EMPRESA;
  const { usuarioId, empresaId } = sesion;
  try {
    await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
    return { ok: true, datos: await leerEnVivo(empresaId, usuarioId) };
  } catch (error) {
    if (error instanceof SinPermisoError) return { ok: false, mensaje: "Tu rol no puede ver ventas." };
    throw error;
  }
}

// Vista «Constelación» (1-dic-2026): mismo permiso que el resto de En vivo.
// Solo se pide mientras esa vista está abierta.
export async function leerConstelacionAction(empresaIdEsperada: string): Promise<ResultadoConstelacion> {
  const sesion = await exigirEmpresaEsperada(empresaIdEsperada).catch(sinEmpresa);
  if (!sesion) return CAMBIO_EMPRESA;
  const { usuarioId, empresaId } = sesion;
  try {
    await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
    return { ok: true, datos: await leerConstelacion(empresaId, usuarioId) };
  } catch (error) {
    if (error instanceof SinPermisoError) return { ok: false, mensaje: "Tu rol no puede ver ventas." };
    throw error;
  }
}

async function soloDueno(usuarioId: string, empresaId: string): Promise<ResultadoMeta | null> {
  try {
    await requierePermiso(usuarioId, empresaId, "ventas", "consultar");
    await requiereDueno(usuarioId, empresaId);
    return null;
  } catch (error) {
    if (error instanceof SinPermisoError || error instanceof SoloDuenoError) return { ok: false, mensaje: "Solo el Dueño puede cambiar la meta del día." };
    throw error;
  }
}

export async function guardarMetaVentasDiaAction(empresaIdEsperada: string, monto: unknown, moneda: unknown): Promise<ResultadoMeta> {
  const sesion = await exigirEmpresaEsperada(empresaIdEsperada).catch(sinEmpresa);
  if (!sesion) return CAMBIO_EMPRESA;
  const { usuarioId, empresaId } = sesion;
  const sinPermiso = await soloDueno(usuarioId, empresaId);
  if (sinPermiso) return sinPermiso;
  const valor = leerMontoMeta(monto);
  if (!valor) return { ok: false, mensaje: "Escribe la meta en pesos, solo números (por ejemplo 5.000.000)." };
  if (typeof moneda !== "string" || !/^[A-Z]{3}$/.test(moneda)) return { ok: false, mensaje: "Moneda no válida." };
  await guardarMetaVentasDia({ empresaId, usuarioId, monto: valor, moneda });
  revalidatePath("/panel");
  return { ok: true };
}

export async function quitarMetaVentasDiaAction(empresaIdEsperada: string, moneda: unknown): Promise<ResultadoMeta> {
  const sesion = await exigirEmpresaEsperada(empresaIdEsperada).catch(sinEmpresa);
  if (!sesion) return CAMBIO_EMPRESA;
  const { usuarioId, empresaId } = sesion;
  const sinPermiso = await soloDueno(usuarioId, empresaId);
  if (sinPermiso) return sinPermiso;
  if (typeof moneda !== "string" || !/^[A-Z]{3}$/.test(moneda)) return { ok: false, mensaje: "Moneda no válida." };
  await quitarMetaVentasDia({ empresaId, usuarioId, moneda });
  revalidatePath("/panel");
  return { ok: true };
}
