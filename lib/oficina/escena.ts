// Oficina Zilonix — lógica pura de la escena (sin three.js ni Next): dónde está
// cada zona, dónde se sienta cada agente y qué estado se le ve. Así la escena 3D
// solo dibuja lo que esta función decide, y se prueba sin pantalla.
export const AREAS_OFICINA = ["consejo", "comunidad", "bodega", "finanzas", "plataforma", "operacion", "calidad", "seguridad", "alianzas"] as const;
export type AreaOficina = (typeof AREAS_OFICINA)[number];

export const ETIQUETA_ZONA: Record<AreaOficina, string> = {
  consejo: "Sala de juntas",
  comunidad: "Comunidad",
  bodega: "Bodega",
  finanzas: "Finanzas",
  plataforma: "Plataforma",
  operacion: "Operación",
  calidad: "Calidad",
  seguridad: "Seguridad",
  alianzas: "Alianzas",
};

export type EstadoVisible = "trabajando" | "esperando_respuesta" | "en_reunion" | "caminando" | "terminado" | "error" | "apagado";

export const ETIQUETA_ESTADO: Record<EstadoVisible, string> = {
  trabajando: "Trabajando",
  esperando_respuesta: "Esperando tu respuesta",
  en_reunion: "En sala de juntas",
  caminando: "Caminando",
  terminado: "Terminado",
  error: "Error",
  apagado: "Apagado",
};

export const COLOR_ESTADO: Record<EstadoVisible, string> = {
  trabajando: "#22c55e",
  esperando_respuesta: "#eab308",
  en_reunion: "#3b82f6",
  caminando: "#f97316",
  terminado: "#9ca3af",
  error: "#ef4444",
  apagado: "#d1d5db",
};

export type Punto = { x: number; z: number };

// Cada zona mide 6 × 5 unidades. La sala de juntas va en el centro, más grande.
const ANCHO_ZONA = 6;
const FONDO_ZONA = 5;
const SEPARACION = 0.6;
const CUADRICULA: AreaOficina[][] = [
  ["comunidad", "bodega", "finanzas"],
  ["plataforma", "consejo", "operacion"],
  ["calidad", "seguridad", "alianzas"],
];

export const TAMANO_ZONA = { ancho: ANCHO_ZONA, fondo: FONDO_ZONA };

export function centroZona(area: AreaOficina): Punto {
  for (let fila = 0; fila < CUADRICULA.length; fila++) {
    const columna = CUADRICULA[fila].indexOf(area);
    if (columna >= 0) return { x: (columna - 1) * (ANCHO_ZONA + SEPARACION), z: (fila - 1) * (FONDO_ZONA + SEPARACION) };
  }
  return { x: 0, z: 0 };
}

export function esAreaOficina(valor: string): valor is AreaOficina {
  return (AREAS_OFICINA as readonly string[]).includes(valor);
}

// Escritorio de un agente: se reparten en fila dentro de su zona (hasta 4 por fila).
export function escritorio(area: AreaOficina, indice: number): Punto {
  const c = centroZona(area);
  const columna = indice % 4;
  const fila = Math.floor(indice / 4);
  return { x: c.x - 2.1 + columna * 1.4, z: c.z - 1.3 + fila * 1.6 };
}

// Asientos alrededor de la mesa de la sala de juntas (óvalo).
export function asientoReunion(indice: number, total: number): Punto {
  const c = centroZona("consejo");
  const n = Math.max(total, 1);
  const angulo = (indice / n) * Math.PI * 2 - Math.PI / 2;
  return { x: c.x + Math.cos(angulo) * 1.9, z: c.z + Math.sin(angulo) * 1.3 };
}

const ABIERTOS = new Set(["trabajando", "esperando_respuesta", "en_reunion"]);
// Una ejecución «abierta» de hace más de 15 minutos es de un proceso que se
// cortó (reinicio del servidor): se muestra terminada para que nadie quede
// «en reunión» para siempre.
export const CADUCIDAD_EJECUCION_MS = 15 * 60_000;

export type EjecucionVista = { estado: string; inicioTs: Date | string; finTs: Date | string | null };

export function estadoDeEjecucion(ejecucion: EjecucionVista | null | undefined, activo: boolean, ahora = new Date()): EstadoVisible {
  if (!activo) return "apagado";
  if (!ejecucion) return "terminado";
  if (ejecucion.estado === "error") return "error";
  if (ABIERTOS.has(ejecucion.estado) && !ejecucion.finTs) {
    const antiguedad = ahora.getTime() - new Date(ejecucion.inicioTs).getTime();
    if (antiguedad > CADUCIDAD_EJECUCION_MS) return "terminado";
    return ejecucion.estado as EstadoVisible;
  }
  return "terminado";
}

export type AgenteEscena = { id: string; area: string; estado: EstadoVisible };

// Dónde debe estar cada agente según su estado. Los que están en reunión van a
// la sala; el resto, a su escritorio. El orden dentro de la zona es estable
// (por id) para que nadie cambie de silla en cada actualización.
export function posicionesObjetivo(agentes: AgenteEscena[]): Map<string, Punto> {
  const ordenados = [...agentes].sort((a, b) => a.id.localeCompare(b.id));
  const enReunion = ordenados.filter((a) => a.estado === "en_reunion");
  const contador = new Map<AreaOficina, number>();
  const salida = new Map<string, Punto>();
  for (const a of ordenados) {
    const area: AreaOficina = esAreaOficina(a.area) ? a.area : "plataforma";
    const indice = contador.get(area) ?? 0;
    contador.set(area, indice + 1);
    if (a.estado === "en_reunion") salida.set(a.id, asientoReunion(enReunion.indexOf(a), enReunion.length));
    else salida.set(a.id, escritorio(area, indice));
  }
  return salida;
}

export function distancia(a: Punto, b: Punto): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
