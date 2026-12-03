import { ETIQUETA_ESTIMADO } from "@/lib/ml/estimacionVentas";

// Issue #196 (apoya #195/#175) — "Hoy" y "~30 días" en el panel de
// seguimiento necesitan unidades vendidas en un período, no el
// acumulado histórico crudo que guarda cada foto. Mismo criterio real
// ya confirmado en lib/seguimiento/alertas.ts (alertasDeVendidos):
// `vendidos` es sold_quantity, un contador ACUMULADO que Mercado Libre
// nunca hace bajar — la resta entre dos fotos reales SÍ es una venta
// real confirmada, nunca una estimación.
//
// Puro, sin Postgres ni fetch — separado de lib/seguimiento/seguimientos.ts
// (que sí hace las consultas) para poder probar la regla de negocio
// sola, igual que compararFotos/alertasDeVendidos en alertas.ts.

// Pedido explícito: nunca inventar un número cuando falta un dato (null
// si cualquiera de las dos fotos no trajo `vendidos`) y nunca devolver
// un negativo — `vendidos` nunca debería bajar entre dos fotos reales;
// si el resto da negativo es un dato dudoso (reinicio de contador del
// lado de Mercado Libre, fotos fuera de orden, etc.), nunca una "venta
// negativa" fabricada — se trata igual que "no hay dato confiable".
export function ventasDelPeriodo(actual: number | null, anterior: number | null): number | null {
  if (actual == null || anterior == null) return null;
  const diferencia = actual - anterior;
  return diferencia < 0 ? null : diferencia;
}

// Issue #222 — ventaja real sobre Selltrix: cuando el producto YA está
// en Seguimiento con suficiente historial real (ver buscarMedicionSiExiste
// en lib/seguimiento/seguimientos.ts), hay un número MEDIDO (resta de
// dos fotos reales, arriba) en vez de la fórmula estimada de Selltrix
// (lib/ml/estimacionVentas.ts). Medido gana siempre que exista — nunca
// se promedia ni se mezcla con el estimado, y nunca se etiqueta un
// número medido como si fuera estimado o viceversa.
export const ETIQUETA_MEDIDO = "Medido";

export type VentasMesConEtiqueta = { valor: number | null; etiqueta: typeof ETIQUETA_MEDIDO | typeof ETIQUETA_ESTIMADO };

// Puro — a esta función ya le llega el medido (o null) resuelto por
// buscarMedicionSiExiste y el estimado (o null) resuelto por
// ventasMesEst(); acá no se toca Postgres ni se decide la ventana de
// 7 días, solo la regla "cuál mostrar".
export function elegirVentasMes(estimado: number | null, medido: number | null): VentasMesConEtiqueta {
  if (medido != null) return { valor: medido, etiqueta: ETIQUETA_MEDIDO };
  return { valor: estimado, etiqueta: ETIQUETA_ESTIMADO };
}

// Issue #883 — venta MEDIDA a 30 días para el total del nicho. Distinta de
// la ventana de ~7 días de buscarMedicionSiExiste (esa devuelve la
// diferencia cruda): aquí se exigen al menos 14 días entre dos fotos
// reales y se normaliza a una tasa de 30 días. Puro, sin Postgres.
export const DIAS_MINIMOS_MEDICION_MES = 14;
const MS_DIA = 86_400_000;

export type FotoParaMedicion = { fecha: Date; vendidos: number | null };

// La foto más reciente con dato es la "actual"; la "anterior" es la más
// reciente con dato que quede a ≥14 días de la actual (el par más reciente
// que cumple). Sin par válido, o con una resta dudosa (null), devuelve
// null — nunca un número inventado.
export function ventasMes30Medidas(fotos: readonly FotoParaMedicion[]): number | null {
  const conDato = fotos.filter((f) => f.vendidos != null).sort((a, b) => b.fecha.getTime() - a.fecha.getTime());
  const actual = conDato[0];
  if (!actual) return null;
  const anterior = conDato.find((f) => (actual.fecha.getTime() - f.fecha.getTime()) / MS_DIA >= DIAS_MINIMOS_MEDICION_MES);
  if (!anterior) return null;
  const dias = Math.round((actual.fecha.getTime() - anterior.fecha.getTime()) / MS_DIA);
  const diferencia = ventasDelPeriodo(actual.vendidos, anterior.vendidos);
  return diferencia == null ? null : (diferencia / dias) * 30;
}
