import { describe, expect, it } from "vitest";
import { codigoDepartamento, DEPARTAMENTOS, proyectar, PUNTOS_SILUETA } from "./mapa-colombia";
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
