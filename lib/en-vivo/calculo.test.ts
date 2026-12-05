import { describe, expect, it } from "vitest";
import { agruparLineasCategoria, avanceMeta, cruzoMeta, elegirMoneda, idsNuevos, leerMontoMeta, rankingCategorias, serieHoras, variacionPct } from "./calculo";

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

describe("ventas nuevas de Falabella", () => {
  it("una venta nueva de Falabella en el siguiente refresco se detecta como nueva", () => {
    const vistas = new Set(["ml-1"]);
    expect(idsNuevos(vistas, [{ id: "falabella-9" }, { id: "ml-1" }])).toEqual(["falabella-9"]);
  });
});

describe("ranking por categoría", () => {
  it("ordena de mayor a menor monto, solo la moneda elegida, y cuenta aparte lo sin categoría", () => {
    const r = rankingCategorias(
      [
        { categoria: "hogar", moneda: "COP", total: "90000.00", pedidos: 2 },
        { categoria: "mascotas", moneda: "COP", total: "150000.5", pedidos: 3 },
        { categoria: null, moneda: "COP", total: "20000.00", pedidos: 1 },
        { categoria: "tecnologia", moneda: "USD", total: "999999.00", pedidos: 9 },
        { categoria: "belleza", moneda: "COP", total: "90000.00", pedidos: 1 },
      ],
      "COP"
    );
    expect(r.porCategoria).toEqual([
      { categoria: "mascotas", total: "150000.50", pedidos: 3 },
      { categoria: "belleza", total: "90000.00", pedidos: 1 },
      { categoria: "hogar", total: "90000.00", pedidos: 2 },
    ]);
    expect(r.sinCategoria).toBe(1);
  });

  it("sin ventas: lista vacía y cero sin categoría", () => {
    expect(rankingCategorias([], "COP")).toEqual({ porCategoria: [], sinCategoria: 0 });
  });
});

describe("agruparLineasCategoria", () => {
  it("suma por categoría y moneda, y cuenta pedidos distintos (no líneas)", () => {
    const filas = agruparLineasCategoria([
      { pedido: "ml-1", moneda: "COP", categoria: "Hogar, Muebles y Jardín", monto: "30000.00" },
      { pedido: "ml-1", moneda: "COP", categoria: "Hogar, Muebles y Jardín", monto: "5000.50" },
      { pedido: "falabella-9", moneda: "COP", categoria: "hogar", monto: "45000.00" },
      { pedido: "ml-2", moneda: "COP", categoria: null, monto: "7000.00" },
      { pedido: "ml-3", moneda: "COP", categoria: null, monto: "1000.00" },
      { pedido: "ml-4", moneda: "USD", categoria: "Hogar, Muebles y Jardín", monto: "10.00" },
    ]);
    const buscar = (categoria: string | null, moneda: string) => filas.find((f) => f.categoria === categoria && f.moneda === moneda);
    expect(buscar("Hogar, Muebles y Jardín", "COP")).toEqual({ categoria: "Hogar, Muebles y Jardín", moneda: "COP", total: "35000.50", pedidos: 1 });
    // La clave del SKU y el nombre de ML son filas distintas (decisión del usuario).
    expect(buscar("hogar", "COP")?.pedidos).toBe(1);
    expect(buscar(null, "COP")).toEqual({ categoria: null, moneda: "COP", total: "8000.00", pedidos: 2 });
    expect(buscar("Hogar, Muebles y Jardín", "USD")?.total).toBe("10.00");
    expect(filas).toHaveLength(4);
  });
});
