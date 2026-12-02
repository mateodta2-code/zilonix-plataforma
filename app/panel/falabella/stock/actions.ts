"use server";

import { revalidatePath } from "next/cache";
import { dbComoEmpresa } from "@/db/empresa-context";
import { registrarAuditoria } from "@/lib/auditoria";
import { FalabellaApiError, FalabellaNoDisponibleError } from "@/lib/falabella/cliente";
import { traducirErrorFalabella } from "@/lib/falabella/errores";
import { cuentasParaActualizar, ESPERA_ENTRE_ACTUALIZACIONES_MS, importarListados } from "@/lib/falabella/listados";
import { EmpresaCambiadaError, exigirEmpresaEsperada } from "@/lib/inventario/sesion";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";

// «Actualizar desde Falabella» del panel Publicado vs stock (2-dic-2026,
// Refs #847). Solo LEE de Falabella (GetProducts) y guarda en
// listados_falabella: nunca envía stock ni cambia nada allá.

export type EstadoActualizarListados = { tipo: "inicial" | "ok" | "aviso" | "error"; mensaje: string };

// Límite de 2 minutos para no martillar la API de Falabella. `visto_ts`
// no alcanza: una cuenta sin filas o una importación que falló no dejan
// rastro en listados_falabella. Por eso también se recuerda aquí la hora de
// cada INTENTO (fallidos incluidos), por empresa+cuenta. Es memoria del
// proceso: vale por instancia y se pierde al reiniciar; el límite firme
// llegará con el cron de Falabella (Fase A2).
const ultimoIntento = new Map<string, number>();
const claveIntento = (empresaId: string, cuentaId: string) => `${empresaId}:${cuentaId}`;

function mensajeError(error: unknown): string {
  if (error instanceof FalabellaNoDisponibleError) return "Falabella no respondió bien en este momento. Intenta de nuevo en unos minutos.";
  if (error instanceof FalabellaApiError) return `Falabella rechazó la consulta: ${traducirErrorFalabella(error.message)}`;
  return "No se pudieron traer los listados de Falabella. Intenta de nuevo en un momento.";
}

export async function actualizarListadosFalabella(_previo: EstadoActualizarListados, datos: FormData): Promise<EstadoActualizarListados> {
  // Issue #842: la pantalla manda la empresa con la que se pintó; si la
  // activa cambió, no se lee nada ni se llama a Falabella.
  let sesion: { usuarioId: string; empresaId: string };
  try {
    sesion = await exigirEmpresaEsperada(datos.get("empresaEsperada"));
  } catch (error) {
    if (error instanceof EmpresaCambiadaError) return { tipo: "aviso", mensaje: "La empresa activa cambió; recarga la pantalla." };
    throw error;
  }
  const usuario = { id: sesion.usuarioId };
  const empresa = { id: sesion.empresaId };
  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "modificar");
  } catch (error) {
    if (error instanceof SinPermisoError) return { tipo: "error", mensaje: "Tu rol no tiene permiso para actualizar los listados de Falabella." };
    throw error;
  }

  const cuentas = await cuentasParaActualizar(empresa.id);
  if (cuentas.length === 0) return { tipo: "error", mensaje: "No hay ninguna cuenta de Falabella conectada." };

  const ahora = Date.now();
  const recientes = cuentas.filter((c) => {
    const intento = ultimoIntento.get(claveIntento(empresa.id, c.id));
    const visto = c.ultimoVisto?.getTime();
    return [intento, visto].some((t) => t !== undefined && ahora - t < ESPERA_ENTRE_ACTUALIZACIONES_MS);
  });
  const porActualizar = cuentas.filter((c) => !recientes.includes(c));
  if (porActualizar.length === 0) {
    return { tipo: "aviso", mensaje: "Ya se actualizó hace menos de 2 minutos. Espera un momento antes de volver a pedirlo." };
  }

  let vistos = 0;
  let desactivados = 0;
  let truncadas = 0;
  let fallidas = 0;
  let primerError: string | null = null;
  for (const cuenta of porActualizar) {
    // Antes de llamar: así un intento fallido también cuenta para el límite.
    ultimoIntento.set(claveIntento(empresa.id, cuenta.id), Date.now());
    try {
      const r = await importarListados(empresa.id, cuenta.id);
      vistos += r.vistos;
      desactivados += r.desactivados;
      if (r.truncada) truncadas += 1;
    } catch (error) {
      fallidas += 1;
      primerError ??= mensajeError(error);
      // En el log solo el tipo y el código: nunca URLs, correos ni la firma.
      console.warn("[falabella/stock] no se pudieron importar listados:", error instanceof FalabellaApiError ? error.codigo : error instanceof Error ? error.name : "desconocido");
    }
  }

  await dbComoEmpresa(empresa.id, (tx) =>
    registrarAuditoria(tx, {
      empresaId: empresa.id,
      usuarioId: usuario.id,
      actorTipo: "persona",
      accion: "falabella.listados_actualizados",
      entidad: "listados_falabella",
      detalle: `Cuentas actualizadas: ${porActualizar.length - fallidas}; con error: ${fallidas}; omitidas por límite de 2 min: ${recientes.length}; SKU vistos: ${vistos}; marcados no vigentes: ${desactivados}; truncadas: ${truncadas}.`,
    })
  );
  revalidatePath("/panel/falabella/stock");

  if (fallidas === porActualizar.length) return { tipo: "error", mensaje: primerError ?? mensajeError(null) };
  const partes = [`Listo: ${vistos.toLocaleString("es-CO")} SKU leídos de Falabella.`];
  if (truncadas > 0) partes.push("Falabella tiene más listados de los que se leen en una corrida: no se marcó ninguno como retirado.");
  if (recientes.length > 0) partes.push(`${recientes.length} cuenta(s) se actualizaron hace menos de 2 minutos y no se volvieron a pedir.`);
  if (fallidas > 0) partes.push(`${fallidas} cuenta(s) fallaron: ${primerError}`);
  return { tipo: fallidas > 0 || truncadas > 0 ? "aviso" : "ok", mensaje: partes.join(" ") };
}
