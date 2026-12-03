import { describe, expect, it } from "vitest";
import { codigoDepartamento, DEPARTAMENTOS, ISLAS_SAN_ANDRES, proyectar, PUNTOS_SILUETA, RECUADRO_SAN_ANDRES } from "./mapa-colombia";
import { destinoDeEnvio } from "@/lib/finanzas/venta-ml";

describe("mapa de Colombia (Inicio «En vivo»)", () => {
  it("reconoce los nombres con o sin tildes, mayúsculas y alias de Bogotá", () => {
    expect(codigoDepartamento("Bogotá D.C.")).toBe("DC");
    expect(codigoDepartamento("BOGOTA")).toBe("DC");
    expect(codigoDepartamento("Valle Del Cauca")).toBe("VAC");
    expect(codigoDepartamento("norte de santander")).toBe("NSA");
    expect(codigoDepartamento("Atlantico")).toBe("ATL");
    expect(codigoDepartamento("San Andrés, Providencia y Santa Catalina")).toBe("SAP");
  });

  it("reconoce cómo podría escribirlos Falabella (mayúsculas, coma en Bogotá)", () => {
    expect(codigoDepartamento("BOGOTA, D.C.")).toBe("DC");
    expect(codigoDepartamento("VALLE DEL CAUCA")).toBe("VAC");
    expect(codigoDepartamento("ARCHIPIÉLAGO DE SAN ANDRÉS, PROVIDENCIA Y SANTA CATALINA")).toBe("SAP");
  });

  it("lo que no reconoce queda fuera (nunca se adivina)", () => {
    expect(codigoDepartamento("Pichincha")).toBeNull();
    expect(codigoDepartamento("")).toBeNull();
    expect(codigoDepartamento(null)).toBeNull();
  });

  it("33 departamentos únicos y cada punto (salvo San Andrés) cae sobre la silueta", () => {
    expect(new Set(DEPARTAMENTOS.map((d) => d.codigo)).size).toBe(33);
    for (const d of DEPARTAMENTOS) {
      if (d.codigo === "SAP") continue;
      const { x, y } = proyectar(d.lat, d.lon);
      const cerca = PUNTOS_SILUETA.some((p) => Math.hypot(p.x - x, p.y - y) <= 1.5);
      expect(cerca, d.nombre).toBe(true);
    }
  });
});

describe("San Andrés y Providencia", () => {
  it("las islas y el punto del departamento quedan dentro del recuadro, y el punto cae sobre San Andrés", () => {
    const r = RECUADRO_SAN_ANDRES;
    const dentro = (p: { x: number; y: number }) => p.x > r.x && p.x < r.x + r.ancho && p.y > r.y && p.y < r.y + r.alto;
    for (const isla of ISLAS_SAN_ANDRES) expect(dentro(isla)).toBe(true);
    const sap = DEPARTAMENTOS.find((d) => d.codigo === "SAP")!;
    const punto = proyectar(sap.lat, sap.lon);
    expect(dentro(punto)).toBe(true);
    expect(ISLAS_SAN_ANDRES.some((p) => Math.hypot(p.x - punto.x, p.y - punto.y) <= 0.6)).toBe(true);
    // El recuadro no tapa la silueta del continente.
    expect(PUNTOS_SILUETA.some(dentro)).toBe(false);
  });
});

describe("destinoDeEnvio", () => {
  it("toma city.name y state.name de receiver_address", () => {
    expect(destinoDeEnvio({ city: { id: "x", name: " Medellín " }, state: { id: "CO-ANT", name: "Antioquia" }, address_line: "Calle 1" })).toEqual({
      envioCiudad: "Medellín",
      envioDepartamento: "Antioquia",
    });
  });

  it("sin dirección o con forma rara devuelve nulos", () => {
    expect(destinoDeEnvio(undefined)).toEqual({ envioCiudad: null, envioDepartamento: null });
    expect(destinoDeEnvio({ city: 3, state: { name: "" } })).toEqual({ envioCiudad: null, envioDepartamento: null });
    expect(destinoDeEnvio({ city: "Cali" }).envioCiudad).toBe("Cali");
  });
});
