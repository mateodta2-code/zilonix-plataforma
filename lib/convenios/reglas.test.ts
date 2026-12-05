import { describe, expect, it } from "vitest";
import {
  agruparLineasConvenio,
  decidirDespachoAutomatico,
  esEstadoConvenio,
  esMotivoDevolucion,
  mensajeSinDespachoAutomatico,
  puedeSerPublica,
  puedeTransicionar,
  transicionesPermitidas,
  validarDevolucion,
  type ConvenioParaDecision,
  type EntradaDecisionAutomatica,
} from "./reglas";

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

// Regla de Sharel (5-dic, Refs #855): un pedido va al convenio de bodega solo
// si TODOS sus SKU existen en la dueña, con o sin stock.
describe("decidirDespachoAutomatico — SKU de otro proveedor", () => {
  const ahora = new Date("2026-12-05T18:00:00Z");
  const bodega = (id: string, stock: [string, number][], duenaNombre = "infinity"): ConvenioParaDecision => ({
    id,
    estado: "activo",
    modo: "bodega",
    creadoTs: new Date(id === "c1" ? "2026-11-01T00:00:00Z" : "2026-11-10T00:00:00Z"),
    decididoTs: new Date("2026-11-02T00:00:00Z"),
    terceroId: null,
    duenaNombre,
    stock: new Map(stock),
  });
  const decidir = (lineas: { sku: string; cantidad: number }[], convenios: ConvenioParaDecision[]) => {
    const e: EntradaDecisionAutomatica = {
      pedido: { estado: "paid", fecha: new Date("2026-12-05T16:00:00Z"), esFull: false, yaDespachado: false },
      lineas,
      convenios,
      terceroPorSku: new Map(),
      ahora,
    };
    return decidirDespachoAutomatico(e);
  };

  it("todos los SKU existen en la dueña y tienen stock → va al convenio", () => {
    expect(decidir([{ sku: "INF-1", cantidad: 1 }, { sku: "INF-2", cantidad: 2 }], [bodega("c1", [["INF-1", 4], ["INF-2", 9]])])).toEqual({ despachar: true, convenioId: "c1" });
  });
  it("todos existen pero sin stock → va igual", () => {
    expect(decidir([{ sku: "INF-1", cantidad: 3 }], [bodega("c1", [["INF-1", 0]])])).toEqual({ despachar: true, convenioId: "c1" });
  });
  it("un SKU de otro proveedor → no va, sku_otro_proveedor con el nombre de la dueña", () => {
    const d = decidir([{ sku: "VITALCON-1", cantidad: 1 }], [bodega("c1", [["INF-1", 4]])]);
    expect(d).toEqual({ despachar: false, motivo: "sku_otro_proveedor", duenaNombre: "infinity" });
    if (!d.despachar) expect(mensajeSinDespachoAutomatico(d)).toBe("No se despachó solo: producto de otro proveedor, no va a infinity");
  });
  it("sin el nombre de la dueña, el aviso dice «la bodega del convenio»", () => {
    expect(mensajeSinDespachoAutomatico({ motivo: "sku_otro_proveedor" })).toBe("No se despachó solo: producto de otro proveedor, no va a la bodega del convenio");
  });
  it("pedido mezclado (uno de la dueña y uno de otro) → no va", () => {
    expect(decidir([{ sku: "INF-1", cantidad: 1 }, { sku: "PRENDAS-1", cantidad: 1 }], [bodega("c1", [["INF-1", 4]])])).toMatchObject({ despachar: false, motivo: "sku_otro_proveedor" });
  });
  it("dos convenios de bodega y solo el segundo tiene todos los SKU → va al segundo", () => {
    const primero = bodega("c1", [["INF-1", 4]]);
    const segundo = bodega("c2", [["VIT-1", 1], ["VIT-2", 0]], "Vitalcon");
    expect(decidir([{ sku: "VIT-1", cantidad: 1 }, { sku: "VIT-2", cantidad: 1 }], [primero, segundo])).toEqual({ despachar: true, convenioId: "c2" });
  });
  it("dos bodegas de dueñas distintas sin los SKU → aviso genérico (sin nombre)", () => {
    expect(decidir([{ sku: "X-1", cantidad: 1 }], [bodega("c1", [["INF-1", 1]]), bodega("c2", [["VIT-1", 1]], "Vitalcon")])).toEqual({ despachar: false, motivo: "sku_otro_proveedor" });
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

// Kits (Refs #855, regla de Sharel 5-dic): stock_convenio_para_lineas devuelve
// el kit de la dueña como existente (aunque falte stock de una pieza), así
// que el pedido va al convenio y no se queda con «producto de otro proveedor».
describe("decidirDespachoAutomatico — kit de la dueña", () => {
  const convenio: ConvenioParaDecision = {
    id: "c1",
    estado: "activo",
    modo: "bodega",
    creadoTs: new Date("2026-11-01T00:00:00Z"),
    decididoTs: new Date("2026-11-02T00:00:00Z"),
    terceroId: null,
    duenaNombre: "infinity",
    stock: new Map([["FULKIT6311", 0]]),
  };
  it("un kit de la dueña sin piezas suficientes va al convenio", () => {
    const e: EntradaDecisionAutomatica = {
      pedido: { estado: "paid", fecha: new Date("2026-12-05T16:00:00Z"), esFull: false, yaDespachado: false },
      lineas: [{ sku: "FULKIT6311", cantidad: 2 }],
      convenios: [convenio],
      terceroPorSku: new Map(),
      ahora: new Date("2026-12-05T18:00:00Z"),
    };
    expect(decidirDespachoAutomatico(e)).toEqual({ despachar: true, convenioId: "c1" });
  });
});
