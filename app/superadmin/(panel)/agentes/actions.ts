"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { actualizarAgente, AgenteInvalidoError, crearAgente, obtenerAgente, restaurarPrompt, sembrarAgentes } from "@/lib/agentes/db";
import { conversar } from "@/lib/agentes/ejecutar";
import { iniciarEjecucion, terminarEjecucion } from "@/lib/agentes/ejecuciones";
import type { EntradaAgente } from "@/lib/agentes/reglas";
import { ErrorClaveIa, cambiarEstadoClave, guardarClave, validarEntradaClave } from "@/lib/ia/claves";
import { describirErrorInesperado } from "@/lib/ia/errores";
import { PresupuestoAgotadoError } from "@/lib/ia/presupuesto";
import { ErrorProveedorIA, type Proveedor } from "@/lib/ia/adaptadores";
import { requiereSesionSuperadmin } from "@/lib/superadmin";
import { esUuid } from "@/lib/validacion";

// Agentes del Consejo Zilonix. Toda acción pide sesión de superadmin propia y
// deja su renglón en auditoría (lib/agentes/db.ts). Un error esperado vuelve
// a la pantalla con su mensaje (?error=), nunca un 500.
const RUTA = "/superadmin/agentes";

function entradaDe(formData: FormData): EntradaAgente {
  const origen = String(formData.get("origenClave") ?? "empresa");
  return {
    nombre: String(formData.get("nombre") ?? ""),
    rol: String(formData.get("rol") ?? ""),
    area: String(formData.get("area") ?? ""),
    proveedor: String(formData.get("proveedor") ?? ""),
    modelo: String(formData.get("modelo") ?? ""),
    promptSistema: String(formData.get("promptSistema") ?? ""),
    herramientas: formData.getAll("herramientas").map(String),
    permisos: String(formData.get("permisos") ?? "lectura"),
    activo: formData.get("activo") === "on",
    origenClave: origen,
    claveIaId: origen === "personal" ? String(formData.get("claveIaId") ?? "") || null : null,
  };
}

function conError(ruta: string, error: unknown): never {
  if (!(error instanceof AgenteInvalidoError || error instanceof ErrorClaveIa)) throw error;
  redirect(`${ruta}?error=${encodeURIComponent(error.message)}`);
}

export async function sembrarAgentesAction() {
  const { usuarioId } = await requiereSesionSuperadmin();
  let creados: string[] = [];
  try {
    creados = await sembrarAgentes(usuarioId);
  } catch (e) {
    conError(RUTA, e);
  }
  revalidatePath(RUTA);
  redirect(`${RUTA}?ok=${encodeURIComponent(creados.length ? `Se crearon: ${creados.join(", ")}.` : "Los agentes semilla ya existían, no se tocó nada.")}`);
}

export async function crearAgenteAction(formData: FormData) {
  const { usuarioId } = await requiereSesionSuperadmin();
  let id = "";
  try {
    id = await crearAgente(usuarioId, entradaDe(formData));
  } catch (e) {
    conError(`${RUTA}/nuevo`, e);
  }
  revalidatePath(RUTA);
  redirect(`${RUTA}/${id}?ok=${encodeURIComponent("Agente creado.")}`);
}

export async function actualizarAgenteAction(formData: FormData) {
  const { usuarioId } = await requiereSesionSuperadmin();
  const id = String(formData.get("agenteId") ?? "");
  if (!esUuid(id)) redirect(`${RUTA}?error=${encodeURIComponent("Ese agente ya no existe.")}`);
  try {
    await actualizarAgente(usuarioId, id, entradaDe(formData));
  } catch (e) {
    conError(`${RUTA}/${id}`, e);
  }
  revalidatePath(RUTA);
  redirect(`${RUTA}/${id}?ok=${encodeURIComponent("Cambios guardados.")}`);
}

export async function restaurarPromptAction(formData: FormData) {
  const { usuarioId } = await requiereSesionSuperadmin();
  const id = String(formData.get("agenteId") ?? "");
  const versionId = String(formData.get("versionId") ?? "");
  if (!esUuid(id) || !esUuid(versionId)) redirect(`${RUTA}?error=${encodeURIComponent("Esa versión ya no existe.")}`);
  try {
    await restaurarPrompt(usuarioId, id, versionId);
  } catch (e) {
    conError(`${RUTA}/${id}`, e);
  }
  revalidatePath(`${RUTA}/${id}`);
  redirect(`${RUTA}/${id}?ok=${encodeURIComponent("Prompt restaurado.")}`);
}

export type ResultadoPrueba = { ok: boolean; texto?: string; error?: string; costoUsd?: number; herramientas?: string[]; sinPrecio?: boolean } | null;

// «Probar agente»: un mensaje de prueba, sin guardarlo en el Consejo.
export async function probarAgenteAction(_anterior: ResultadoPrueba, formData: FormData): Promise<ResultadoPrueba> {
  await requiereSesionSuperadmin();
  const id = String(formData.get("agenteId") ?? "");
  const mensaje = String(formData.get("mensaje") ?? "").trim() || "Preséntate en dos frases y dime qué herramientas tienes.";
  if (!esUuid(id)) return { ok: false, error: "Ese agente ya no existe." };
  const agente = await obtenerAgente(id);
  if (!agente) return { ok: false, error: "Ese agente ya no existe." };
  const ejecucion = await iniciarEjecucion(agente.id, "trabajando", "Prueba desde la pantalla de agentes");
  try {
    const r = await conversar({
      agente: { id: agente.id, nombre: agente.nombre, proveedor: agente.proveedor as Proveedor, modelo: agente.modelo, origenClave: agente.origenClave, claveIaId: agente.claveIaId, promptSistema: agente.promptSistema, herramientas: agente.herramientas },
      mensajes: [{ rol: "user", contenido: mensaje }],
      contexto: "prueba",
      maxTokens: 800,
    });
    await terminarEjecucion(ejecucion, "terminado", r.texto);
    return { ok: true, texto: r.texto, costoUsd: r.costoUsd, herramientas: r.herramientasUsadas, sinPrecio: r.sinPrecio };
  } catch (e) {
    const amable = e instanceof ErrorClaveIa || e instanceof ErrorProveedorIA || e instanceof PresupuestoAgotadoError;
    const mensajeError = amable ? e.message : "Falló la prueba por un error inesperado. Revisa los registros del servidor.";
    await terminarEjecucion(ejecucion, "error", undefined, mensajeError);
    if (!amable) console.error("[agentes] prueba:", e);
    return { ok: false, error: mensajeError };
  }
}

// --- Claves de IA --------------------------------------------------------
const RUTA_CLAVES = `${RUTA}/claves`;

export async function conectarClaveAction(formData: FormData) {
  const { usuarioId } = await requiereSesionSuperadmin();
  const proveedor = String(formData.get("proveedor") ?? "");
  const entrada = { proveedor, alias: String(formData.get("alias") ?? ""), apiKey: String(formData.get("apiKey") ?? ""), modelo: String(formData.get("modelo") ?? "") };
  const error = validarEntradaClave(entrada);
  if (error) redirect(`${RUTA_CLAVES}?error=${encodeURIComponent(error)}`);
  const esEmpresa = formData.get("duenio") === "empresa";
  try {
    await guardarClave(usuarioId, esEmpresa ? null : usuarioId, { ...entrada, proveedor: proveedor as Proveedor });
  } catch (e) {
    if (e instanceof AgenteInvalidoError || e instanceof ErrorClaveIa) conError(RUTA_CLAVES, e);
    // Un error inesperado (base de datos, llave de cifrado) antes terminaba en la
    // pantalla genérica «Application error» sin decir nada: ahora se registra y se
    // explica en la misma pantalla.
    console.error("[claves-ia] no se pudo guardar la clave:", e);
    redirect(`${RUTA_CLAVES}?error=${encodeURIComponent(`La clave funcionó pero no se pudo guardar: ${describirErrorInesperado(e)}`)}`);
  }
  revalidatePath(RUTA_CLAVES);
  redirect(`${RUTA_CLAVES}?ok=${encodeURIComponent("Clave conectada. Ya no se vuelve a mostrar completa.")}`);
}

export async function cambiarEstadoClaveAction(formData: FormData) {
  const { usuarioId } = await requiereSesionSuperadmin();
  const id = String(formData.get("claveId") ?? "");
  if (!esUuid(id)) redirect(`${RUTA_CLAVES}?error=${encodeURIComponent("Esa clave ya no existe.")}`);
  try {
    await cambiarEstadoClave(usuarioId, id, formData.get("activa") === "1");
  } catch (e) {
    conError(RUTA_CLAVES, e);
  }
  revalidatePath(RUTA_CLAVES);
  redirect(RUTA_CLAVES);
}

