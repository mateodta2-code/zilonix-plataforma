import { describe, expect, it } from "vitest";
import { avanceMeta, cruzoMeta, elegirMoneda, etiquetaVenta, haceCuanto, idsNuevos, leerMontoMeta, serieHoras, variacionPct } from "./calculo";

describe("en vivo — cálculos puros", () => {
  it("elige la moneda con más pedidos de hoy, COP si no hay ventas", () => {
    expect(elegirMoneda([])).toBe("COP");
    expect(elegirMoneda([{ moneda: "USD", total: "0", pedidos: 0 }])).toBe("COP");
    expect(
      elegirMoneda([
        { moneda: "USD", total: "10", pedidos: 1 },
        { moneda: "COP", total: "500000", pedidos: 4 },
      ])
    ).toBe("COP");
    // Empate: orden alfabético, estable entre refrescos.
    expect(
      elegirMoneda([
        { moneda: "USD", total: "10", pedidos: 2 },
        { moneda: "COP", total: "10", pedidos: 2 },
      ])
    ).toBe("COP");
  });

  it("arma 24 horas solo con la moneda elegida e ignora horas inválidas", () => {
    const serie = serieHoras(
      [
        { hora: 9, moneda: "COP", total: "1000.50" },
        { hora: 9, moneda: "COP", total: "500" },
        { hora: 10, moneda: "USD", total: "99" },
        { hora: 24, moneda: "COP", total: "1" },
        { hora: -1, moneda: "COP", total: "1" },
      ],
      "COP"
    );
    expect(serie).toHaveLength(24);
    expect(serie[9]).toBeCloseTo(1500.5);
    expect(serie[10]).toBe(0);
    expect(serie.reduce((a, b) => a + b, 0)).toBeCloseTo(1500.5);
  });

  it("variación contra ayer: null si ayer no había ventas", () => {
    expect(variacionPct("1100", "1000")).toBe(10);
    expect(variacionPct("900", "1000")).toBe(-10);
    expect(variacionPct("500", "0")).toBeNull();
    expect(variacionPct("500", "x")).toBeNull();
  });

  it("avance y cruce de meta", () => {
    expect(avanceMeta(2500000, 5000000)).toBe(50);
    expect(avanceMeta(6000000, 5000000)).toBe(120);
    expect(avanceMeta(100, null)).toBeNull();
    expect(cruzoMeta(4_900_000, 5_000_000, 5_000_000)).toBe(true);
    expect(cruzoMeta(4_900_000, 5_100_000, 5_000_000)).toBe(true);
    // Ya estaba cumplida al abrir: no celebra otra vez.
    expect(cruzoMeta(5_100_000, 5_200_000, 5_000_000)).toBe(false);
    expect(cruzoMeta(4_000_000, 4_500_000, 5_000_000)).toBe(false);
    expect(cruzoMeta(0, 10, null)).toBe(false);
  });

  it("detecta ventas nuevas por id", () => {
    expect(idsNuevos(new Set(["a", "b"]), [{ id: "c" }, { id: "a" }, { id: "d" }])).toEqual(["c", "d"]);
  });

  it("hace cuánto", () => {
    const ahora = new Date("2026-11-29T15:00:00Z");
    expect(haceCuanto("2026-11-29T14:59:30Z", ahora)).toBe("justo ahora");
    expect(haceCuanto("2026-11-29T14:57:00Z", ahora)).toBe("hace 3 min");
    expect(haceCuanto("2026-11-29T12:30:00Z", ahora)).toBe("hace 2 h");
  });

  it("lee el monto de la meta como se escribe en Colombia", () => {
    expect(leerMontoMeta("5.000.000")).toBe("5000000.00");
    expect(leerMontoMeta("$ 2,500,000")).toBe("2500000.00");
    expect(leerMontoMeta("1500000")).toBe("1500000.00");
    expect(leerMontoMeta("0")).toBeNull();
    expect(leerMontoMeta("-5")).toBeNull();
    expect(leerMontoMeta("abc")).toBeNull();
    expect(leerMontoMeta("1234567890123")).toBeNull();
    expect(leerMontoMeta(42)).toBeNull();
  });
});

describe("etiquetaVenta y ventas nuevas de Falabella", () => {
  it("rotula cada marketplace con su tienda", () => {
    expect(etiquetaVenta("ml", "TIENDA1")).toBe("Mercado Libre · TIENDA1");
    expect(etiquetaVenta("falabella", "Mi Falabella")).toBe("Falabella · Mi Falabella");
  });
  it("una venta nueva de Falabella en el siguiente refresco se detecta como nueva", () => {
    const vistas = new Set(["ml-1"]);
    expect(idsNuevos(vistas, [{ id: "falabella-9" }, { id: "ml-1" }])).toEqual(["falabella-9"]);
  });
});
