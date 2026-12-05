import { and, eq, gte, sql } from "drizzle-orm";
import { dbSuperadmin } from "@/db/superadmin-context";
import { iaConsumo } from "@/db/schema";

// Tope de gasto mensual de las claves de la EMPRESA (IA_PRESUPUESTO_MENSUAL_USD).
// Al llegar, el consejo y los agentes se pausan y avisan. Las claves
// personales no cuentan: cada persona paga la suya.
export class PresupuestoAgotadoError extends Error {
  constructor(
    readonly gastado: number,
    readonly tope: number
  ) {
    super(`Se llegó al tope de gasto de IA del mes (USD ${gastado.toFixed(2)} de ${tope.toFixed(2)}). El consejo queda en pausa hasta el próximo mes o hasta subir IA_PRESUPUESTO_MENSUAL_USD en Railway.`);
    this.name = "PresupuestoAgotadoError";
  }
}

export function topeMensualUsd(env: string | undefined = process.env.IA_PRESUPUESTO_MENSUAL_USD): number | null {
  if (!env) return null;
  const n = Number(env);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// El mes se cuenta en hora de Colombia (UTC-5, sin horario de verano).
export function inicioMesColombia(ahora = new Date()): Date {
  const col = new Date(ahora.getTime() - 5 * 3600_000);
  return new Date(Date.UTC(col.getUTCFullYear(), col.getUTCMonth(), 1, 5));
}

export async function gastoMesEmpresa(ahora = new Date()): Promise<number> {
  const [fila] = await dbSuperadmin
    .select({ total: sql<string>`coalesce(sum(${iaConsumo.costoUsd}), 0)` })
    .from(iaConsumo)
    .where(and(eq(iaConsumo.origen, "empresa"), gte(iaConsumo.creadoTs, inicioMesColombia(ahora))));
  return Number(fila?.total ?? 0);
}

export async function revisarPresupuesto(): Promise<void> {
  const tope = topeMensualUsd();
  if (tope === null) return;
  const gastado = await gastoMesEmpresa();
  if (gastado >= tope) throw new PresupuestoAgotadoError(gastado, tope);
}
