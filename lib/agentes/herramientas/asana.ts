// ver_tareas_asana — tareas por persona. SOLO lectura, con ASANA_TOKEN.
// Abiertas, vencidas, completadas en la última semana y carga por persona.
const BASE = "https://app.asana.com/api/1.0";

async function pedirAsana<T>(ruta: string, token: string): Promise<T> {
  const res = await fetch(`${BASE}${ruta}`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(15000), cache: "no-store" });
  if (!res.ok) throw new Error(`Asana respondió ${res.status} en ${ruta.split("?")[0]}`);
  return ((await res.json()) as { data: T }).data;
}

type Tarea = { name: string; completed: boolean; completed_at: string | null; due_on: string | null };

export type ResumenPersona = { persona: string; abiertas: number; vencidas: number; completadasSemana: number; proximasVencer: string[] };

// Pura y probada: arma el resumen de una persona a partir de sus tareas.
export function resumirTareas(persona: string, tareas: Tarea[], hoy: Date): ResumenPersona {
  const hoyStr = hoy.toISOString().slice(0, 10);
  const hace7 = hoy.getTime() - 7 * 86_400_000;
  const abiertas = tareas.filter((t) => !t.completed);
  return {
    persona,
    abiertas: abiertas.length,
    vencidas: abiertas.filter((t) => t.due_on && t.due_on < hoyStr).length,
    completadasSemana: tareas.filter((t) => t.completed && t.completed_at && new Date(t.completed_at).getTime() >= hace7).length,
    proximasVencer: abiertas
      .filter((t) => t.due_on && t.due_on >= hoyStr)
      .sort((a, b) => String(a.due_on).localeCompare(String(b.due_on)))
      .slice(0, 3)
      .map((t) => `${t.due_on} — ${t.name}`),
  };
}

export async function verTareasAsana(env: Record<string, string | undefined> = process.env, hoy = new Date()) {
  const token = env.ASANA_TOKEN;
  if (!token) return { error: "Falta ASANA_TOKEN en Railway: todavía no se conectó Asana." };
  const espacios = await pedirAsana<{ gid: string; name: string }[]>("/workspaces", token);
  const espacio = espacios.find((e) => e.gid === env.ASANA_WORKSPACE_GID) ?? espacios[0];
  if (!espacio) return { error: "El token de Asana no tiene ningún espacio de trabajo." };
  const personas = await pedirAsana<{ gid: string; name: string }[]>(`/workspaces/${espacio.gid}/users?limit=100`, token);
  const desde = new Date(hoy.getTime() - 7 * 86_400_000).toISOString();
  const resumen: ResumenPersona[] = [];
  for (const p of personas) {
    const tareas = await pedirAsana<Tarea[]>(
      `/tasks?assignee=${p.gid}&workspace=${espacio.gid}&completed_since=${encodeURIComponent(desde)}&opt_fields=name,completed,completed_at,due_on&limit=100`,
      token
    );
    resumen.push(resumirTareas(p.name, tareas, hoy));
  }
  return { espacio: espacio.name, personas: resumen.filter((r) => r.abiertas + r.completadasSemana > 0).sort((a, b) => b.abiertas - a.abiertas) };
}
