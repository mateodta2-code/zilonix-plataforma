import { formatearMonto } from "@/lib/panel-kpis";
import { textoVariacion, type MontoMoneda, type TableroMes, type UtilidadMes } from "@/lib/finanzas/tablero";

// Issue #143 — textos de las tarjetas del tablero del mes, compartidos
// por /panel/finanzas y el tablero de Inicio
// (InicioFinanzas.tsx): las mismas cifras se dicen igual en las
// dos pantallas.

export function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

// "COP 1.234.000 · USD 50"; sin ventas, "COP 0" (mismo criterio que
// Ventas del mes de /panel).
export function porMoneda(tablero: TableroMes, campo: "actual" | "promedioActual"): string {
  if (tablero.recaudo.length === 0) return "COP 0";
  return tablero.recaudo.map((r) => `${r.moneda} ${formatearMonto(r[campo])}`).join(" · ");
}

// "COP 1.234.000 · USD 50" de una lista de montos; vacía → "—".
export function montosPorMoneda(montos: MontoMoneda[]): string {
  if (montos.length === 0) return "—";
  return montos.map((m) => `${m.moneda} ${formatearMonto(m.monto)}`).join(" · ");
}

// Una línea de variación por moneda (con el código solo si hay varias).
export function variacionesPorMoneda(tablero: TableroMes, campo: "variacion" | "variacionPromedio"): string[] {
  const sinSincronizarAntes = tablero.sinSincronizar.anterior > 0;
  if (tablero.recaudo.length === 0) return [textoVariacion(null, sinSincronizarAntes)];
  const varias = tablero.recaudo.length > 1;
  return tablero.recaudo.map((r) => `${varias ? `${r.moneda}: ` : ""}${textoVariacion(r[campo], sinSincronizarAntes)}`);
}

// "COP 1.234.567" con la moneda del mes (sin ventas, COP); "—" si no se
// puede sumar (sin costos o varias monedas).
export function valorUtilidad(tablero: TableroMes, utilidad: UtilidadMes): string {
  if (utilidad.utilidad === null) return "—";
  return `${tablero.recaudo[0]?.moneda ?? "COP"} ${formatearMonto(utilidad.utilidad)}`;
}

// El aviso de ventas sin sincronizar del mes en curso ([] si no faltan).
export function avisoFaltanVentas(tablero: TableroMes): string[] {
  const faltan = tablero.sinSincronizar.actual;
  return faltan > 0 ? [`Faltan ${faltan} ${faltan === 1 ? "venta" : "ventas"} por sincronizar · usa “Traer ventas de este mes” en Finanzas → Ventas`] : [];
}

// Las líneas de la tarjeta «Utilidad del mes (antes de publicidad)».
export function detalleUtilidadMes(tablero: TableroMes, utilidad: UtilidadMes): string[] {
  const moneda = tablero.recaudo[0]?.moneda ?? "COP";
  return [
    "Suma de la utilidad de cada venta con costo: recaudo − comisión ML − flete ML − costo − packing − envío. Sin restar publicidad.",
    ...(utilidad.ventasSinCosto > 0
      ? [`${plural(utilidad.ventasSinCosto, "venta", "ventas")} sin costo (${moneda} ${formatearMonto(utilidad.recaudoSinCosto)}) no entran`]
      : []),
    ...(utilidad.rechazadas > 0 ? [`${plural(utilidad.rechazadas, "venta no se pudo", "ventas no se pudieron")} calcular · revisa Finanzas → Ventas`] : []),
    ...(utilidad.variasMonedas ? ["Hay ventas en varias monedas: la utilidad por moneda llega después"] : []),
    ...(!utilidad.variasMonedas && utilidad.utilidad === null ? ["Ninguna venta del mes tiene costo cargado"] : []),
    ...avisoFaltanVentas(tablero),
  ];
}

// Issue #809 — notas de Falabella en la utilidad de Inicio. Solo salen las
// que aplican (con 0 no hay ruido). Las estimadas SÍ suman (4-dic) y la
// nota dice cuánto de la cifra es estimado. `fmt`
// formatea un monto con la moneda de los datos.
export function notasUtilidadFalabella(utilidad: UtilidadMes, fmt: (monto: string) => string): string[] {
  const f = utilidad.falabella;
  if (!f) return [];
  const notas: string[] = [];
  if (f.error !== null) {
    notas.push(`Falabella no entra en la utilidad: ${f.error}`);
    return notas;
  }
  if (f.incluida && utilidad.utilidadMl !== undefined && f.utilidad !== null) {
    const desglose = f.utilidadConfirmada !== null && f.ordenesEstimadas > 0 ? ` (confirmado ${fmt(f.utilidadConfirmada)} + estimado ${fmt(f.utilidadEstimadas)})` : "";
    notas.push(`Mercado Libre ${utilidad.utilidadMl === null ? "—" : fmt(utilidad.utilidadMl)} · Falabella ${fmt(f.utilidad)}${desglose}`);
  } else if (!f.incluida) {
    notas.push("Falabella aún no tiene reporte de transacciones en este período: su utilidad no está incluida");
  }
  if (f.recortado) notas.push("Falabella: hay más órdenes de las que se pueden leer, su utilidad entra incompleta");
  const noEntran = [
    f.ordenesSinReporte > 0 ? `${plural(f.ordenesSinReporte, "orden sin reporte", "órdenes sin reporte")}` : null,
    f.ordenesFaltaCosto > 0 ? `${f.ordenesFaltaCosto} sin costo` : null,
    f.ordenesConflicto > 0 ? `${plural(f.ordenesConflicto, "en conflicto", "en conflicto")}` : null,
  ].filter((x): x is string => x !== null);
  if (noEntran.length > 0 && f.incluida) notas.push(`Falabella: ${noEntran.join(" y ")} no entran`);
  if (f.incluida && f.ordenesEstimadas > 0) {
    notas.push(`Falabella incluye ${plural(f.ordenesEstimadas, "orden estimada", "órdenes estimadas")} (≈ ${fmt(f.utilidadEstimadas)}), sin reporte de transacciones todavía`);
  }
  return notas;
}
