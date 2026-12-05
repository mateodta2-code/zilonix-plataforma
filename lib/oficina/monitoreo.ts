import { verEstadoProduccion } from "@/lib/agentes/herramientas/produccion";
import { verGitHub } from "@/lib/agentes/herramientas/github";
import { verTareasAsana, type ResumenPersona } from "@/lib/agentes/herramientas/asana";
import { gastoMesEmpresa, topeMensualUsd } from "@/lib/ia/presupuesto";

// Franja de monitoreo de toda la empresa (spec §10). Cada dato se pide por su
// cuenta y, si falla o falta el token, solo ese cuadro queda en «—»: nunca
// tumba la Oficina. Los datos externos se guardan 2 minutos para no llamar a
// GitHub ni a Asana en cada actualización de la pantalla.
export type Monitoreo = {
  produccion: { version: string | null; commit: string | null; salud: string | null; url: string } | null;
  staging: { version: string | null; commit: string | null; salud: string | null; url: string } | null;
  prsAbiertos: number | null;
  tareasVencidas: { persona: string; vencidas: number }[] | null;
  gastoIa: { gastado: number; tope: number | null } | null;
  avisos: string[];
};

const TTL_MS = 120_000;
const memo = new Map<string, { ts: number; valor: unknown }>();

async function conCache<T>(clave: string, pedir: () => Promise<T>): Promise<T> {
  const previo = memo.get(clave);
  if (previo && Date.now() - previo.ts < TTL_MS) return previo.valor as T;
  const valor = await pedir();
  memo.set(clave, { ts: Date.now(), valor });
  return valor;
}

type RespuestaPlana = { estado: number | null; cuerpo: unknown };
type Ambiente = { url: string; version: RespuestaPlana; salud: RespuestaPlana };

function resumirAmbiente(a: Ambiente | undefined): Monitoreo["produccion"] {
  if (!a) return null;
  const v = (a.version.cuerpo ?? {}) as { version?: string; commit?: string };
  const s = (a.salud.cuerpo ?? {}) as { base?: string; estado?: string };
  const salud = a.salud.estado === 200 ? (s.base ?? s.estado ?? "ok") : a.salud.estado ? `error ${a.salud.estado}` : "sin respuesta";
  return { version: v.version ?? null, commit: v.commit ?? null, salud, url: a.url };
}

export async function cargarMonitoreo(): Promise<Monitoreo> {
  const avisos: string[] = [];
  const [prod, github, asana, gasto] = await Promise.allSettled([
    conCache("produccion", verEstadoProduccion),
    conCache("github", () => verGitHub()),
    conCache("asana", () => verTareasAsana()),
    gastoMesEmpresa(),
  ]);

  const estados = prod.status === "fulfilled" ? (prod.value as Record<string, Ambiente>) : null;

  let prsAbiertos: number | null = null;
  if (github.status === "fulfilled") {
    const g = github.value as { error?: string; prsAbiertos?: unknown[] };
    if (g.error) avisos.push(g.error);
    else prsAbiertos = g.prsAbiertos?.length ?? 0;
  }

  let tareasVencidas: Monitoreo["tareasVencidas"] = null;
  if (asana.status === "fulfilled") {
    const a = asana.value as { error?: string; personas?: ResumenPersona[] };
    if (a.error) avisos.push(a.error);
    else tareasVencidas = (a.personas ?? []).filter((p) => p.vencidas > 0).map((p) => ({ persona: p.persona, vencidas: p.vencidas }));
  }

  return {
    produccion: resumirAmbiente(estados?.produccion),
    staging: resumirAmbiente(estados?.staging),
    prsAbiertos,
    tareasVencidas,
    gastoIa: gasto.status === "fulfilled" ? { gastado: gasto.value, tope: topeMensualUsd() } : null,
    avisos,
  };
}
