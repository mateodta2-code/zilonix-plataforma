import { describe, expect, it, vi } from "vitest";
import type { FalabellaUtilidad, UtilidadMes } from "@/lib/finanzas/tablero";
import { notasUtilidadFalabella } from "./textosTablero";

// tablero.ts y panel-kpis.ts importan la base (exigen DATABASE_URL_APP);
// estas notas son puras y no la necesitan, así que la prueba corre también
// sin Postgres.
vi.mock("@/lib/finanzas/tablero", () => ({ textoVariacion: () => "" }));
vi.mock("@/lib/panel-kpis", () => ({ formatearMonto: (m: string) => m }));

// Issue #809 (4-dic) — las órdenes estimadas de Falabella SÍ entran en la
// utilidad de Inicio, con una nota que dice cuánto es estimado.
const fmt = (m: string) => `$${m}`;

const FAL: FalabellaUtilidad = {
  incluida: true,
  utilidad: "20000.00",
  utilidadConfirmada: "20000.00",
  ventasCalculadas: "100000.00",
  ventasEstimadas: "0.00",
  ordenesCalculadas: 2,
  ordenesSinReporte: 0,
  ordenesFaltaCosto: 0,
  ordenesConflicto: 0,
  ordenesEstimadas: 0,
  utilidadEstimadas: "0.00",
  recortado: false,
  error: null,
};

function utilidad(falabella: FalabellaUtilidad | null): UtilidadMes {
  return {
    ventas: 2,
    ventasConCosto: 2,
    ventasSinCosto: 0,
    utilidad: "0.00",
    utilidadMl: "34000.00",
    falabella,
    recaudoSinCosto: "0.00",
    porcentajeVentasConCosto: "100.00",
    rechazadas: 0,
    variasMonedas: false,
  };
}

describe("notasUtilidadFalabella", () => {
  it("sin órdenes de Falabella no hay notas", () => {
    expect(notasUtilidadFalabella(utilidad(null), fmt)).toEqual([]);
  });

  it("solo calculadas: el desglose de siempre, sin nota de estimadas", () => {
    expect(notasUtilidadFalabella(utilidad(FAL), fmt)).toEqual(["Mercado Libre $34000.00 · Falabella $20000.00"]);
  });

  it("solo estimadas: entran con su nota y sin «no está incluida»", () => {
    const f = { ...FAL, utilidad: "1570832.00", utilidadConfirmada: null, ordenesCalculadas: 0, ordenesEstimadas: 28, utilidadEstimadas: "1570832.00" };
    const notas = notasUtilidadFalabella(utilidad(f), fmt);
    expect(notas).toEqual([
      "Mercado Libre $34000.00 · Falabella $1570832.00",
      "Falabella incluye 28 órdenes estimadas (≈ $1570832.00), sin reporte de transacciones todavía",
    ]);
    expect(notas.join(" ")).not.toMatch(/no está incluida|no incluidas/);
  });

  it("calculadas + estimadas: confirmado + estimado en el desglose", () => {
    const f = { ...FAL, utilidad: "90000.00", ordenesEstimadas: 1, utilidadEstimadas: "70000.00", ordenesSinReporte: 2 };
    expect(notasUtilidadFalabella(utilidad(f), fmt)).toEqual([
      "Mercado Libre $34000.00 · Falabella $90000.00 (confirmado $20000.00 + estimado $70000.00)",
      "Falabella: 2 órdenes sin reporte no entran",
      "Falabella incluye 1 orden estimada (≈ $70000.00), sin reporte de transacciones todavía",
    ]);
  });

  it("sin calculadas ni estimadas: sigue la nota de que no está incluida", () => {
    const f = { ...FAL, incluida: false, utilidad: null, utilidadConfirmada: null, ordenesCalculadas: 0, ordenesSinReporte: 3 };
    expect(notasUtilidadFalabella(utilidad(f), fmt)).toEqual(["Falabella aún no tiene reporte de transacciones en este período: su utilidad no está incluida"]);
  });

  it("con error: solo el motivo", () => {
    const f = { ...FAL, incluida: false, utilidad: null, utilidadConfirmada: null, error: "varias monedas" };
    expect(notasUtilidadFalabella(utilidad(f), fmt)).toEqual(["Falabella no entra en la utilidad: varias monedas"]);
  });
});
