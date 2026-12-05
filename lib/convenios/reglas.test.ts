import { describe, expect, it } from "vitest";
import { agruparLineasConvenio, esEstadoConvenio, puedeSerPublica, puedeTransicionar, transicionesPermitidas, esMotivoDevolucion, validarDevolucion } from "./reglas";

describe("transiciones de un convenio", () => {
  it("la dueña aprueba o rechaza una solicitud pendiente", () => {
    expect(transicionesPermitidas("pendiente")).toEqual(["activo", "rechazado"]);
  });
  it("un convenio activo se pausa o se revoca, y uno pausado se reactiva", () => {
    expect(puedeTransicionar("activo", "pausado")).toBe(true);
    expect(puedeTransicionar("pausado", "activo")).toBe(true);
    expect(puedeTransicionar("activo", "revocado")).toBe(true);
  });
  it("rechazado y revocado no se reactivan", () => {
    expect(transicionesPermitidas("rechazado")).toEqual([]);
    expect(puedeTransicionar("revocado", "activo")).toBe(false);
  });
  it("no se salta de pendiente a pausado", () => {
    expect(puedeTransicionar("pendiente", "pausado")).toBe(false);
  });
  it("reconoce solo estados válidos", () => {
    expect(esEstadoConvenio("activo")).toBe(true);
    expect(esEstadoConvenio("otro")).toBe(false);
  });
});

describe("bodega pública", () => {
  it("solo las propias pueden ser públicas", () => {
    expect(puedeSerPublica("propia")).toBe(true);
    expect(puedeSerPublica("fulfillment_ml")).toBe(false);
    expect(puedeSerPublica("tercero")).toBe(false);
  });
});

describe("agruparLineasConvenio", () => {
  it("suma SKU repetidos sin importar mayúsculas", () => {
    expect(agruparLineasConvenio([{ sku: "a-1", cantidad: 1 }, { sku: "A-1 ", cantidad: 2 }])).toEqual([{ sku: "A-1", cantidad: 3 }]);
  });
  it("rechaza SKU vacío, cantidad inválida y pedido vacío", () => {
    expect(() => agruparLineasConvenio([{ sku: " ", cantidad: 1 }])).toThrow(/sin SKU/);
    expect(() => agruparLineasConvenio([{ sku: "A", cantidad: 0 }])).toThrow(/enteros/);
    expect(() => agruparLineasConvenio([])).toThrow(/no tiene productos/);
  });
});

describe("validarDevolucion (Refs #855)", () => {
  it("exige un motivo válido", () => {
    expect(validarDevolucion("", null)).toBe("Elige el motivo.");
    expect(validarDevolucion("robo", null)).toBe("Elige el motivo.");
    expect(validarDevolucion("sin_stock", null)).toBeNull();
    expect(validarDevolucion("producto_danado", "  ")).toBeNull();
  });
  it("la nota es obligatoria solo con «Otro» y tiene tope de 300", () => {
    expect(validarDevolucion("otro", "  ")).toMatch(/nota/);
    expect(validarDevolucion("otro", "La caja llegó abierta")).toBeNull();
    expect(validarDevolucion("sin_stock", "x".repeat(301))).toMatch(/300/);
  });
});

describe("esMotivoDevolucion (Refs #855)", () => {
  it("solo los motivos propios, nunca propiedades heredadas", () => {
    expect(esMotivoDevolucion("sin_stock")).toBe(true);
    for (const v of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(esMotivoDevolucion(v)).toBe(false);
    expect(validarDevolucion("constructor", null)).toBe("Elige el motivo.");
  });
});
