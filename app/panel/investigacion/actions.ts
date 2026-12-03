"use server";

import { cookies } from "next/headers";
import { listarEmpresasDeUsuario } from "@/lib/empresas";
import { obtenerOCrearUsuarioActual } from "@/lib/usuarios";
import { requierePermiso } from "@/lib/permisos";
import { completarQueriesAnalizar, dedupQueries, TOPE_QUERIES_ANALIZAR } from "@/lib/ml/variantesBusqueda";
import { obtenerConexionIAPrincipal } from "@/lib/ia/conexion";
import { generarVariantesIA, generarVariantesPlataforma, type PlataformaMultiplataforma } from "@/lib/ml/variantesIA";

// Issue #225 — "Analizar estilo OS": Server Action (nunca un Route
// Handler — regla de CLAUDE.md, "Server Actions por defecto"; esta
// plataforma no tenía todavía un cliente de Anthropic, así que este
// es el primer lugar que lo usa) que le da a PanelInvestigacion.tsx (Client
// Component) las hasta 5 queries a escanear con la extensión: el
// término + 4 variantes de IA (lib/ml/variantesIA.ts), completadas con
// la heurística de reglas (lib/ml/variantesBusqueda.ts) si la IA
// falla, viene vacía o repite el término. Mismo permiso que
// page.tsx (consultar Investigación) — generar variantes de búsqueda
// es parte del mismo módulo, nunca una acción nueva de negocio.
async function empresaActivaDe(usuarioId: string) {
  const propias = await listarEmpresasDeUsuario(usuarioId);
  const empresaId = cookies().get("empresa_actual")?.value;
  const empresa = propias.find((e) => e.id === empresaId) ?? propias[0];
  if (!empresa) throw new Error("No se encontró tu empresa activa.");
  return empresa;
}

// Issue #884 — `iaDisponible: false` deja que el panel avise con
// honestidad que las búsquedas son de respaldo (la falla ya se registró
// en lib/ml/variantesIA.ts con console.error, sin secretos).
// `sinIaConectada`: la empresa no conectó IA — el panel muestra el aviso
// «Conecta tu IA para búsquedas más precisas». Nunca rompe Analizar.
export type ResultadoQueries = { queries: string[]; iaDisponible: boolean; sinIaConectada: boolean };

// La IA principal de la empresa; si leerla falla, se trata como sin IA.
async function conexionDeLaEmpresa(empresaId: string) {
  try {
    return await obtenerConexionIAPrincipal(empresaId);
  } catch {
    console.error("[variantes-ia] no se pudo leer la IA conectada");
    return null;
  }
}

export async function generarQueriesAnalizarAction(termino: string): Promise<ResultadoQueries> {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) throw new Error("Sin sesión.");
  const empresa = await empresaActivaDe(usuario.id);
  await requierePermiso(usuario.id, empresa.id, "inventario", "consultar");

  const conexion = await conexionDeLaEmpresa(empresa.id);
  const { variantes, iaDisponible, sinConexion } = await generarVariantesIA(termino, empresa.id, conexion); // nunca lanza
  return { queries: completarQueriesAnalizar(termino, variantes), iaDisponible, sinIaConectada: sinConexion };
}

// Issue #225 (parte B) / #884 — plataformas no-ML. Si la IA falla: en
// las de español (Temu/AliExpress/Shein/Falabella) respaldo mecánico
// (mismas reglas que ML); en Amazon/Alibaba (inglés) solo el término
// original — nunca se inventa una traducción.
const PLATAFORMAS_EN_INGLES: PlataformaMultiplataforma[] = ["amazon", "alibaba"];

export async function generarQueriesPlataformaAction(termino: string, plataforma: PlataformaMultiplataforma): Promise<ResultadoQueries> {
  const usuario = await obtenerOCrearUsuarioActual();
  if (!usuario) throw new Error("Sin sesión.");
  const empresa = await empresaActivaDe(usuario.id);
  await requierePermiso(usuario.id, empresa.id, "inventario", "consultar");

  const conexion = await conexionDeLaEmpresa(empresa.id);
  const { variantes, iaDisponible, sinConexion } = await generarVariantesPlataforma(termino, plataforma, empresa.id, conexion); // nunca lanza
  if (!iaDisponible && !PLATAFORMAS_EN_INGLES.includes(plataforma)) {
    return { queries: completarQueriesAnalizar(termino, []), iaDisponible, sinIaConectada: sinConexion };
  }
  return { queries: dedupQueries(variantes, TOPE_QUERIES_ANALIZAR), iaDisponible, sinIaConectada: sinConexion };
}
