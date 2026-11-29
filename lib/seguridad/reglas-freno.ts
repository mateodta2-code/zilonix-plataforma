// Freno de seguridad (28-nov) — reglas puras, sin base ni Next.
// Pedido del usuario: que el sistema NO DEJE y avise cuando alguien que
// ya entró hace algo inusual. Cada regla cuenta las acciones del usuario
// en la empresa (auditoría) en una ventana; si llega al límite, la acción
// se frena y el usuario queda frenado BLOQUEO_MINUTOS para esa regla.

export const ACCION_FRENADO = "seguridad.frenado";
export const BLOQUEO_MINUTOS = 15;

export type ReglaFreno = "rafaga" | "precios" | "invitaciones" | "quitar_accesos" | "roles";

export type DefinicionRegla = {
  // null = cualquier acción del usuario (la ráfaga general).
  acciones: readonly string[] | null;
  ventanaMinutos: number;
  limite: number;
  // Qué ve la persona frenada y qué ve el superadmin.
  mensaje: string;
  titulo: string;
};

export const REGLAS_FRENO: Record<ReglaFreno, DefinicionRegla> = {
  rafaga: {
    acciones: null,
    ventanaMinutos: 10,
    limite: 30,
    titulo: "Ráfaga de cambios",
    mensaje: "Hiciste muchos cambios seguidos. Por seguridad, espera unos minutos antes de seguir.",
  },
  precios: {
    acciones: ["cambiar_precio_publicacion"],
    ventanaMinutos: 60,
    limite: 10,
    titulo: "Precios en masa",
    mensaje: "Cambiaste muchos precios en poco tiempo. Por seguridad, espera unos minutos antes de cambiar más.",
  },
  invitaciones: {
    acciones: ["invitar"],
    ventanaMinutos: 60,
    limite: 5,
    titulo: "Muchas invitaciones",
    mensaje: "Invitaste a muchas personas en poco tiempo. Por seguridad, espera unos minutos antes de invitar más.",
  },
  quitar_accesos: {
    acciones: ["quitar_acceso"],
    ventanaMinutos: 60,
    limite: 3,
    titulo: "Accesos quitados en masa",
    mensaje: "Quitaste el acceso a varias personas en poco tiempo. Por seguridad, espera unos minutos antes de seguir.",
  },
  roles: {
    acciones: ["cambiar_rol", "cambiar_permisos"],
    ventanaMinutos: 60,
    limite: 5,
    titulo: "Cambios de roles o permisos",
    mensaje: "Cambiaste muchos roles o permisos en poco tiempo. Por seguridad, espera unos minutos antes de seguir.",
  },
};

export function esReglaFreno(valor: unknown): valor is ReglaFreno {
  return typeof valor === "string" && valor in REGLAS_FRENO;
}

// ¿Esta cuenta de acciones en la ventana ya llegó al límite?
export function superaLimite(regla: ReglaFreno, accionesEnVentana: number): boolean {
  return accionesEnVentana >= REGLAS_FRENO[regla].limite;
}

// Detalle que queda en la auditoría (sin datos de negocio: solo números).
export function detalleFrenado(regla: ReglaFreno, accionesEnVentana: number): string {
  const r = REGLAS_FRENO[regla];
  return `${r.titulo}: ${accionesEnVentana} acciones en ${r.ventanaMinutos} min (límite ${r.limite}). Frenado ${BLOQUEO_MINUTOS} min.`;
}
