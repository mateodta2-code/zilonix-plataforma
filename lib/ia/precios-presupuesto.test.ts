import { describe, expect, it } from "vitest";
import { costoDesdePrecio } from "./precios";
import { inicioMesColombia, topeMensualUsd } from "./presupuesto";

describe("costo de una llamada", () => {
  it("precio por millón de tokens, entrada y salida por separado", () => {
    expect(costoDesdePrecio({ entrada: 1_000_000, salida: 0 }, 3, 15)).toBe(3);
    expect(costoDesdePrecio({ entrada: 0, salida: 2_000_000 }, 3, 15)).toBe(30);
    expect(costoDesdePrecio({ entrada: 1200, salida: 800 }, 3, 15)).toBeCloseTo(0.0156, 6);
  });
});

describe("tope de gasto", () => {
  it("sin variable o inválida no hay tope", () => {
    expect(topeMensualUsd(undefined)).toBeNull();
    expect(topeMensualUsd("")).toBeNull();
    expect(topeMensualUsd("abc")).toBeNull();
    expect(topeMensualUsd("0")).toBeNull();
  });
  it("lee el tope", () => expect(topeMensualUsd("150.5")).toBe(150.5));

  it("el mes empieza a medianoche de Colombia (05:00 UTC del día 1)", () => {
    expect(inicioMesColombia(new Date("2026-12-05T18:00:00Z")).toISOString()).toBe("2026-12-01T05:00:00.000Z");
    // 1 dic 02:00 UTC todavía es 30 nov en Colombia: pertenece a noviembre.
    expect(inicioMesColombia(new Date("2026-12-01T02:00:00Z")).toISOString()).toBe("2026-11-01T05:00:00.000Z");
  });
});
