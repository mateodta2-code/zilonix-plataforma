import { HORAS_SIN_RENOVAR } from "@/lib/superadmin-salud";

// Aviso de reconexión (4-dic) — una cuenta de Mercado Libre «se cayó»
// cuando sigue conectada pero su llave lleva más de HORAS_SIN_RENOVAR
// vencida: los procesos de fondo la renuevan varias veces al día, así que
// si no se renovó es porque Mercado Libre la rechaza (invalid_grant: se
// cambió la clave o se revocó el acceso) y hay que volver a conectarla.
// Es el MISMO criterio que «ML por revisar» de /superadmin/conexiones
// (db/rls-setup.sql) — el vendedor y el superadmin ven lo mismo.
// Una cuenta desconectada a propósito (desconectada_ts) no avisa: fue
// decisión del vendedor.
export function requiereReconexion(cuenta: { tokenExpiraTs: Date; desconectadaTs: Date | null }, ahora: Date = new Date()): boolean {
  if (cuenta.desconectadaTs) return false;
  return cuenta.tokenExpiraTs.getTime() < ahora.getTime() - HORAS_SIN_RENOVAR * 60 * 60 * 1000;
}
