import { describe, expect, it } from "vitest";
import { clasificarEstadoFalabella, lineasFalabellaConvenio, pedidoFalabellaParaRegla, plazoFalabella } from "./falabella-reglas";
import { decidirDespachoAutomatico, type ConvenioParaDecision } from "./reglas";

// Refs #855 — traducción de una orden de Falabella a la regla del convenio.
describe("clasificarEstadoFalabella", () => {
  it.each([
    ["pending", "entra"],
    ["ready_to_ship", "entra"],
    ["READY_TO_SHIP", "entra"],
    ["canceled", "cancelada"],
    ["failed", "cancelada"],
    ["shipped", "despachada"],
    ["delivered", "despachada"],
    ["returned", "despachada"],
    ["desconocido", "otro"],
    ["", "otro"],
  ])("%s → %s", (estado, clase) => {
    expect(clasificarEstadoFalabella(estado)).toBe(clase);
  });
});

describe("lineasFalabellaConvenio", () => {
  it("cuenta una unidad por ítem, salta los cancelados y traduce el alias a la maestra", () => {
    const items = [
      { Sku: "fal-ref1", Name: "Uno", ItemPrice: "10.00", Status: "pending" },
      { Sku: "FAL-REF1", Name: "Uno", ItemPrice: "10.00", Status: "pending" },
      { Sku: "OTRO", Name: "Otro", ItemPrice: "5.00", Status: "canceled" },
      { Sku: "REF-2", Name: "Dos", PaidPrice: "7.00", Status: "ready_to_ship" },
    ];
    expect(lineasFalabellaConvenio(items, new Map([["FAL-REF1", "REF-1"]]))).toEqual([
      { sku: "REF-1", cantidad: 2, titulo: "Uno", precioUnitario: "10.00" },
      { sku: "REF-2", cantidad: 1, titulo: "Dos", precioUnitario: "7.00" },
    ]);
  });

  it("sin ítems vivos o sin SKU lanza el mismo error que ML", () => {
    expect(() => lineasFalabellaConvenio([{ Sku: "", Status: "pending" }], new Map())).toThrow(/sin SKU/);
    expect(() => lineasFalabellaConvenio([], new Map())).toThrow(/no tiene productos/);
  });
});

describe("plazoFalabella", () => {
  it("toma el más temprano y null si no viene", () => {
    expect(plazoFalabella([{ PromisedShippingTime: "2026-12-06 18:00:00" }, { PromisedShippingTime: "2026-12-05 12:00:00" }])?.toISOString()).toBe("2026-12-05T17:00:00.000Z");
    expect(plazoFalabella([{ Sku: "X" }])).toBeNull();
  });
});

describe("decisión con una orden de Falabella", () => {
  const ahora = new Date("2026-12-05T15:00:00Z");
  const convenio: ConvenioParaDecision = { id: "c1", estado: "activo", modo: "bodega", creadoTs: new Date("2026-11-01"), decididoTs: new Date("2026-11-02"), terceroId: null, stock: new Map([["REF-1", 0]]) };
  const decidir = (estado: string, horas = 1, items: unknown = [{ Sku: "REF-1", ShippingType: "Dropshipping" }], lineas = [{ sku: "REF-1", cantidad: 1 }]) =>
    decidirDespachoAutomatico({
      pedido: pedidoFalabellaParaRegla(estado, new Date(ahora.getTime() - horas * 3600_000), items),
      lineas,
      convenios: [convenio],
      terceroPorSku: new Map(),
      ahora,
    });

  it("pending y ready_to_ship entran aunque la dueña no tenga stock", () => {
    expect(decidir("pending")).toEqual({ despachar: true, convenioId: "c1" });
    expect(decidir("ready_to_ship")).toEqual({ despachar: true, convenioId: "c1" });
  });
  it("cancelada no entra; enviada cuenta como ya despachada; vieja no entra", () => {
    expect(decidir("canceled")).toEqual({ despachar: false, motivo: "no_pagado" });
    expect(decidir("shipped")).toEqual({ despachar: false, motivo: "ya_despachado" });
    expect(decidir("pending", 100)).toEqual({ despachar: false, motivo: "venta_vieja" });
  });
  it("Fulfillment by Falabella (Own Warehouse) no entra; Dropshipping, Cross docking y desconocido sí", () => {
    expect(decidir("pending", 1, [{ ShippingType: "Own Warehouse" }])).toEqual({ despachar: false, motivo: "full" });
    expect(decidir("pending", 1, [{ ShippingType: "Dropshipping" }])).toEqual({ despachar: true, convenioId: "c1" });
    expect(decidir("pending", 1, [{ ShippingType: "Cross docking" }])).toEqual({ despachar: true, convenioId: "c1" });
    expect(decidir("pending", 1, [{}])).toEqual({ despachar: true, convenioId: "c1" });
  });
  // Regla de Sharel (5-dic, Refs #855): igual que en ML.
  it("SKU de otro proveedor o pedido mezclado no entra: sku_otro_proveedor", () => {
    const items = [{ Sku: "OTRO", ShippingType: "Dropshipping" }];
    expect(decidir("pending", 1, items, [{ sku: "OTRO", cantidad: 1 }])).toEqual({ despachar: false, motivo: "sku_otro_proveedor" });
    expect(decidir("pending", 1, items, [{ sku: "REF-1", cantidad: 1 }, { sku: "OTRO", cantidad: 1 }])).toEqual({ despachar: false, motivo: "sku_otro_proveedor" });
  });
});
