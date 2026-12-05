import { dbSuperadmin } from "@/db/superadmin-context";
import { iaPrecios } from "@/db/schema";
import type { Proveedor } from "./adaptadores";

// Costo en USD de una llamada. El precio por millón de tokens sale de la
// tabla ia_precios (editable en /superadmin/ia-consumo), nunca fijo en el
// código. Sin precio cargado para ese modelo el costo es 0 y se marca
// `sinPrecio` para que la pantalla avise.
export type Uso = { entrada: number; salida: number };

export function costoDesdePrecio(uso: Uso, usdEntradaMillon: number, usdSalidaMillon: number): number {
  const costo = (uso.entrada / 1_000_000) * usdEntradaMillon + (uso.salida / 1_000_000) * usdSalidaMillon;
  return Math.round(costo * 1e6) / 1e6;
}

export async function calcularCosto(proveedor: Proveedor, modelo: string, uso: Uso): Promise<{ costoUsd: number; sinPrecio: boolean }> {
  const filas = await dbSuperadmin.select().from(iaPrecios);
  const fila = filas.find((p) => p.proveedor === proveedor && p.modelo === modelo);
  if (!fila) return { costoUsd: 0, sinPrecio: true };
  return { costoUsd: costoDesdePrecio(uso, Number(fila.usdEntradaMillon), Number(fila.usdSalidaMillon)), sinPrecio: false };
}
