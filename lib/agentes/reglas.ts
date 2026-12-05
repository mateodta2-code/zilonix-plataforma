import { PROVEEDORES, type Proveedor } from "@/lib/ia/adaptadores";

// Consejo Zilonix — reglas puras de un agente (sin base ni Next).
export const AREAS = ["consejo", "bodega", "finanzas", "comunidad", "operacion", "plataforma", "calidad", "seguridad", "alianzas"] as const;
export type Area = (typeof AREAS)[number];

export const ETIQUETA_AREA: Record<Area, string> = {
  consejo: "Sala de juntas (Consejo)",
  bodega: "Bodega",
  finanzas: "Finanzas",
  comunidad: "Comunidad",
  operacion: "Operación",
  plataforma: "Plataforma",
  calidad: "Calidad",
  seguridad: "Seguridad",
  alianzas: "Alianzas",
};

export const PERMISOS = ["lectura", "lectura_escritura"] as const;
export type Permisos = (typeof PERMISOS)[number];
export const ETIQUETA_PERMISOS: Record<Permisos, string> = { lectura: "Solo lectura", lectura_escritura: "Lectura y escritura" };

export const PROMPT_MAXIMO = 50_000;

export type EntradaAgente = {
  nombre: string;
  rol: string;
  area: string;
  proveedor: string;
  modelo: string;
  promptSistema: string;
  herramientas: string[];
  permisos: string;
  activo: boolean;
  origenClave: string;
  claveIaId: string | null;
};

export type AgenteValido = {
  nombre: string;
  rol: string;
  area: Area;
  proveedor: Proveedor;
  modelo: string;
  promptSistema: string;
  herramientas: string[];
  permisos: Permisos;
  activo: boolean;
  origenClave: "empresa" | "personal";
  claveIaId: string | null;
};

// `herramientasValidas` viene del catálogo (lib/agentes/catalogo.ts).
export function validarAgente(e: EntradaAgente, herramientasValidas: readonly string[]): { ok: true; agente: AgenteValido } | { ok: false; error: string } {
  const nombre = e.nombre.trim();
  if (!nombre || nombre.length > 80) return { ok: false, error: "El nombre es obligatorio (máximo 80 caracteres)." };
  const rol = e.rol.trim();
  if (!rol || rol.length > 200) return { ok: false, error: "El rol es obligatorio (texto corto, máximo 200 caracteres)." };
  if (!(AREAS as readonly string[]).includes(e.area)) return { ok: false, error: "Elige un área válida." };
  if (!(PROVEEDORES as readonly string[]).includes(e.proveedor)) return { ok: false, error: "Elige una IA válida (Claude, Grok o ChatGPT)." };
  const modelo = e.modelo.trim();
  if (!modelo || modelo.length > 120) return { ok: false, error: "Escribe el modelo (por ejemplo el nombre que da el proveedor)." };
  const prompt = e.promptSistema.trim();
  if (!prompt) return { ok: false, error: "El prompt del agente es obligatorio." };
  if (prompt.length > PROMPT_MAXIMO) return { ok: false, error: `El prompt es demasiado largo (máximo ${PROMPT_MAXIMO} caracteres).` };
  if (!(PERMISOS as readonly string[]).includes(e.permisos)) return { ok: false, error: "Elige un permiso válido." };
  const herramientas = [...new Set(e.herramientas)];
  const desconocida = herramientas.find((h) => !herramientasValidas.includes(h));
  if (desconocida) return { ok: false, error: `La herramienta «${desconocida}» no existe.` };
  if (e.origenClave !== "empresa" && e.origenClave !== "personal") return { ok: false, error: "Elige de dónde sale la clave." };
  if (e.origenClave === "personal" && !e.claveIaId) return { ok: false, error: "Elige cuál de tus claves personales usa este agente." };
  return {
    ok: true,
    agente: {
      nombre,
      rol,
      area: e.area as Area,
      proveedor: e.proveedor as Proveedor,
      modelo,
      promptSistema: prompt,
      herramientas,
      permisos: e.permisos as Permisos,
      activo: e.activo,
      origenClave: e.origenClave,
      claveIaId: e.origenClave === "personal" ? e.claveIaId : null,
    },
  };
}
