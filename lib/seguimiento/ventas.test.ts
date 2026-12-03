import { describe, expect, it } from "vitest";
import { ETIQUETA_ESTIMADO } from "@/lib/ml/estimacionVentas";
import { elegirVentasMes, ETIQUETA_MEDIDO, ventasDelPeriodo } from "./ventas";

describe("ventasDelPeriodo — vendidos (sold_quantity, acumulado) de dos fotos reales (issue #196)", () => {
  it("resta normal: actual > anterior", () => {
    expect(ventasDelPeriodo(230, 215)).toBe(15);
  });

  it("sin ventas en el período: 0, un número real, nunca null", () => {
    expect(ventasDelPeriodo(230, 230)).toBe(0);
  });

  it("falta cualquiera de los dos datos: null, nunca 0 ni una resta inventada", () => {
    expect(ventasDelPeriodo(null, 215)).toBeNull();
    expect(ventasDelPeriodo(230, null)).toBeNull();
    expect(ventasDelPeriodo(null, null)).toBeNull();
  });

  it("resultado negativo (vendidos nunca debería bajar): null, nunca un negativo fabricado", () => {
    expect(ventasDelPeriodo(100, 230)).toBeNull();
  });
});

describe("elegirVentasMes — estimado vs medido (issue #222)", () => {
  it("medido gana si no es null, aunque también exista un estimado", () => {
    expect(elegirVentasMes(40, 15)).toEqual({ valor: 15, etiqueta: ETIQUETA_MEDIDO });
  });

  it("medido en 0 (ventas reales en 0 en el período) sigue siendo medido, nunca cae al estimado", () => {
    expect(elegirVentasMes(40, 0)).toEqual({ valor: 0, etiqueta: ETIQUETA_MEDIDO });
  });

  it("sin medido: usa el estimado con su etiqueta de siempre", () => {
    expect(elegirVentasMes(40, null)).toEqual({ valor: 40, etiqueta: ETIQUETA_ESTIMADO });
  });

  it("sin medido ni estimado: valor null, etiqueta Estimado (nunca inventa un número)", () => {
    expect(elegirVentasMes(null, null)).toEqual({ valor: null, etiqueta: ETIQUETA_ESTIMADO });
  });
});

import { ventasMes30Medidas } from "./ventas";

describe("ventasMes30Medidas — venta medida a 30 días con ≥14 días entre fotos (issue #883)", () => {
  const d = (dia: number) => new Date(Date.UTC(2026, 10, dia));
  it("normaliza a 30 días: 20 unidades en 20 días = 30", () => {
    expect(ventasMes30Medidas([{ fecha: d(1), vendidos: 100 }, { fecha: d(21), vendidos: 120 }])).toBe(30);
  });
  it("con menos de 14 días no hay medición", () => {
    expect(ventasMes30Medidas([{ fecha: d(1), vendidos: 100 }, { fecha: d(14), vendidos: 120 }])).toBeNull();
  });
  it("exactamente 14 días sí cuenta, y elige el par más reciente que cumple", () => {
    const fotos = [{ fecha: d(1), vendidos: 0 }, { fecha: d(10), vendidos: 50 }, { fecha: d(20), vendidos: 60 }, { fecha: d(24), vendidos: 70 }];
    expect(ventasMes30Medidas(fotos)).toBeCloseTo((20 / 14) * 30);
  });
  it("sin dato o resta negativa: null", () => {
    expect(ventasMes30Medidas([{ fecha: d(1), vendidos: null }, { fecha: d(21), vendidos: 5 }])).toBeNull();
    expect(ventasMes30Medidas([{ fecha: d(1), vendidos: 50 }, { fecha: d(21), vendidos: 40 }])).toBeNull();
    expect(ventasMes30Medidas([])).toBeNull();
  });
});
