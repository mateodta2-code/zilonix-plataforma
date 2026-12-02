import { tienePermiso } from "@/lib/roles-plantillas";
import type { ItemNav } from "./tipos";

// Tarea 2.3/1.7 — links del grupo "Administración" de la barra lateral
// (app/panel/layout.tsx). Cada link sale con el mismo permiso que pide
// su página (requierePermiso en app/panel/personas, soporte,
// conectar-ml, conectar-ia y avisos-ml): si una página cambia de permiso, este
// cambio va con ella.
export function itemsAdministracion(permisos: { modulo: string; accion: string }[]): ItemNav[] {
  return [
    // Panel único (personas, invitar, roles) en /panel/personas: sale con
    // cualquiera de los permisos de sus tres pestañas; cada pestaña vuelve
    // a pedir el suyo.
    ...(tienePermiso(permisos, "personas", "consultar") ||
    tienePermiso(permisos, "personas", "crear") ||
    tienePermiso(permisos, "configuracion", "autorizar")
      ? [{ etiqueta: "Personas", href: "/panel/personas", icono: "personas" as const }]
      : []),
    ...(tienePermiso(permisos, "configuracion", "autorizar") ? [{ etiqueta: "Acceso de soporte", href: "/panel/soporte", icono: "soporte" as const }] : []),
    ...(tienePermiso(permisos, "configuracion", "consultar")
      ? [
          // Pedido de Sharel/Pablo (15/11): la pantalla ya no es solo
          // Mercado Libre, unifica los dos canales (ver conector
          // Falabella) — ruta y permiso sin cambios, solo la etiqueta.
          { etiqueta: "Conectar marketplaces", href: "/panel/conectar-ml", icono: "conectarMl" as const },
          // Varias IA por empresa (máx. 5) y qué IA usa cada módulo; antes
          // vivía escondida en Configuración.
          { etiqueta: "Conectar IA", href: "/panel/conectar-ia", icono: "conectarIa" as const },
          { etiqueta: "Avisos de Mercado Libre", href: "/panel/avisos-ml", icono: "avisosMl" as const },
          // 28-nov: Configuración bajó de la parte principal del menú a
          // Administración; ahí se crean las bodegas (privadas o públicas)
          // y se gestionan los convenios entre empresas.
          { etiqueta: "Configuración", href: "/panel/configuracion", icono: "configuracion" as const },
        ]
      : []),
  ];
}
