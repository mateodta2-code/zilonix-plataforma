import { describe, expect, it } from "vitest";
import { requiereReconexion } from "./reconexion";

const ahora = new Date("2026-12-04T12:00:00Z");
const horasAtras = (h: number) => new Date(ahora.getTime() - h * 60 * 60 * 1000);

describe("requiereReconexion", () => {
  it("no avisa si la llave está vigente o venció hace poco", () => {
    expect(requiereReconexion({ tokenExpiraTs: new Date(ahora.getTime() + 3600_000), desconectadaTs: null }, ahora)).toBe(false);
    expect(requiereReconexion({ tokenExpiraTs: horasAtras(23), desconectadaTs: null }, ahora)).toBe(false);
  });

  it("avisa si la llave lleva más de 24 h sin renovarse", () => {
    expect(requiereReconexion({ tokenExpiraTs: horasAtras(25), desconectadaTs: null }, ahora)).toBe(true);
  });

  it("no avisa por una cuenta desconectada a propósito", () => {
    expect(requiereReconexion({ tokenExpiraTs: horasAtras(100), desconectadaTs: horasAtras(50) }, ahora)).toBe(false);
  });
});
