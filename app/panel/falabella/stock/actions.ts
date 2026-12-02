"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { dbComoEmpresa } from "@/db/empresa-context";
import { registrarAuditoria } from "@/lib/auditoria";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { FalabellaApiError, FalabellaNoDisponibleError } from "@/lib/falabella/cliente";
import { traducirErrorFalabella } from "@/lib/falabella/errores";
import { cuentasParaActualizar, importarListados } from "@/lib/falabella/listados";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";

// «Actualizar desde Falabella» del panel Publicado vs stock (2-dic-2026,
// Refs #847). Solo LEE de Falabella (GetProducts) y guarda en
// listados_falabella: nunca envía stock ni cambia nada allá.

export type EstadoActualizarListados = { tipo: "inicial" | "ok" | "aviso" | "error"; mensaje: string };

// Evita martillar la API de Falabella con clics repetidos.
export const ESPERA_ENTRE_ACTUALIZACIONES_MS = 2 * 60 * 1000;

async function empresaActualOFalla() {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) redirect("/sign-in");
  const propias = await listarEmpresasDeUsuario(usuario.id);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) redirect("/crear-empresa");
  return { usuario, empresa };
}

function mensajeError(error: unknown): string {
  if (error instanceof FalabellaNoDisponibleError) return "Falabella no respondió bien en este momento. Intenta de nuevo en unos minutos.";
  if (error instanceof FalabellaApiError) return `Falabella rechazó la consulta: ${traducirErrorFalabella(error.message)}`;
  return "No se pudieron traer los listados de Falabella. Intenta de nuevo en un momento.";
}

export async function actualizarListadosFalabella(_previo: EstadoActualizarListados, _datos?: FormData): Promise<EstadoActualizarListados> {
  const { usuario, empresa } = await empresaActualOFalla();
  try {
    await requierePermiso(usuario.id, empresa.id, "inventario", "modificar");
  } catch (error) {
    if (error instanceof SinPermisoError) return { tipo: "error", mensaje: "Tu rol no tiene permiso para actualizar los listados de Falabella." };
    throw error;
  }

  const cuentas = await cuentasParaActualizar(empresa.id);
  if (cuentas.length === 0) return { tipo: "error", mensaje: "No hay ninguna cuenta de Falabella conectada." };

  const ahora = Date.now();
  const recientes = cuentas.filter((c) => c.ultimoVisto && ahora - c.ultimoVisto.getTime() < ESPERA_ENTRE_ACTUALIZACIONES_MS);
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
