import type { HerramientaIA } from "@/lib/ia/adaptadores";

// Consejo Zilonix — catálogo de herramientas que un agente puede tener.
// Fase 1: SOLO lectura. Ninguna escribe ni borra nada. `disponible: false`
// = todavía sin construir (se ve en la pantalla pero no se puede marcar).
export type DefHerramienta = HerramientaIA & { etiqueta: string; disponible: boolean };

const SIN_PARAMETROS = { type: "object", properties: {}, additionalProperties: false } as const;

export const CATALOGO: DefHerramienta[] = [
  {
    nombre: "ver_equipo",
    etiqueta: "Ver equipo",
    descripcion: "Personas del equipo de Zilonix, sus roles y áreas.",
    parametros: SIN_PARAMETROS,
    disponible: true,
  },
  {
    nombre: "ver_estado_produccion",
    etiqueta: "Ver estado de producción y staging",
    descripcion: "Versión desplegada y salud (/api/version y /api/salud) de producción y de staging.",
    parametros: SIN_PARAMETROS,
    disponible: true,
  },
  {
    nombre: "ver_github",
    etiqueta: "Ver GitHub",
    descripcion: "Pull requests abiertos, issues abiertos, últimos commits y quién subió qué en el repositorio de la plataforma.",
    parametros: SIN_PARAMETROS,
    disponible: true,
  },
  {
    nombre: "ver_consejo_historial",
    etiqueta: "Ver historial del consejo",
    descripcion: "Resúmenes de las sesiones anteriores del Consejo Zilonix.",
    parametros: { type: "object", properties: { limite: { type: "integer", minimum: 1, maximum: 20, description: "Cuántas sesiones traer (por defecto 5)." } }, additionalProperties: false },
    disponible: true,
  },
  {
    nombre: "ver_tareas_asana",
    etiqueta: "Ver tareas de Asana",
    descripcion: "Tareas por persona en Asana: abiertas, vencidas, completadas en la última semana y carga por persona. Solo lectura.",
    parametros: SIN_PARAMETROS,
    disponible: true,
  },
  {
    nombre: "ver_resumen_ventas",
    etiqueta: "Ver resumen de ventas (pendiente)",
    descripcion: "Ventas por marketplace y por día (solo totales).",
    parametros: SIN_PARAMETROS,
    disponible: false,
  },
  {
    nombre: "ver_inventario",
    etiqueta: "Ver inventario (pendiente)",
    descripcion: "Alertas de stock, SKU sin stock y saldos en negativo.",
    parametros: SIN_PARAMETROS,
    disponible: false,
  },
  {
    nombre: "ver_indicadores_finanzas",
    etiqueta: "Ver indicadores de finanzas (pendiente)",
    descripcion: "Solo indicadores y tendencias, nunca saldos ni números de cuenta.",
    parametros: SIN_PARAMETROS,
    disponible: false,
  },
];

export const NOMBRES_HERRAMIENTAS = CATALOGO.map((h) => h.nombre);
export const NOMBRES_DISPONIBLES = CATALOGO.filter((h) => h.disponible).map((h) => h.nombre);

export function definicionesParaAgente(nombres: string[]): HerramientaIA[] {
  return CATALOGO.filter((h) => h.disponible && nombres.includes(h.nombre)).map(({ nombre, descripcion, parametros }) => ({ nombre, descripcion, parametros }));
}
