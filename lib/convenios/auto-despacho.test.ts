import { describe, expect, it } from "vitest";
import { decidirDespachoAutomatico, MENSAJE_SIN_DESPACHO_AUTOMATICO, type ConvenioParaDecision, type EntradaDecisionAutomatica } from "./reglas";

const ahora = new Date("2026-12-02T18:00:00Z");
const convenio = (extra: Partial<ConvenioParaDecision> = {}): ConvenioParaDecision => ({
  id: "c1",
  estado: "activo",
  modo: "bodega",
  creadoTs: new Date("2026-11-01T00:00:00Z"),
  decididoTs: new Date("2026-11-02T00:00:00Z"),
  terceroId: null,
  stock: new Map([["REF-1", 5]]),
  ...extra,
});
const entrada = (extra: Partial<EntradaDecisionAutomatica> = {}): EntradaDecisionAutomatica => ({
  pedido: { estado: "paid", fecha: new Date("2026-12-02T16:00:00Z"), esFull: false, yaDespachado: false },
  lineas: [{ sku: " ref-1 ", cantidad: 2 }],
  convenios: [convenio()],
  terceroPorSku: new Map(),
  ahora,
  ...extra,
});

describe("decidirDespachoAutomatico", () => {
  it("SKU coincide y hay stock → despacha", () => {
    expect(decidirDespachoAutomatico(entrada())).toEqual({ despachar: true, convenioId: "c1" });
  });
  it("sin stock suficiente", () => {
    expect(decidirDespachoAutomatico(entrada({ lineas: [{ sku: "REF-1", cantidad: 6 }] }))).toEqual({ despachar: false, motivo: "sin_stock" });
  });
  it("SKU que no coincide (o una línea sí y otra no)", () => {
    expect(decidirDespachoAutomatico(entrada({ lineas: [{ sku: "OTRO", cantidad: 1 }] }))).toEqual({ despachar: false, motivo: "sku_no_coincide" });
    expect(decidirDespachoAutomatico(entrada({ lineas: [{ sku: "REF-1", cantidad: 1 }, { sku: "OTRO", cantidad: 1 }] }))).toEqual({ despachar: false, motivo: "sku_no_coincide" });
  });
  it("convenio pausado → no", () => {
    expect(decidirDespachoAutomatico(entrada({ convenios: [convenio({ estado: "pausado" })] }))).toEqual({ despachar: false, motivo: "convenio_inactivo" });
  });
  it("venta vieja o anterior a la aprobación → no", () => {
    const vieja = { estado: "paid", fecha: new Date("2026-11-20T00:00:00Z"), esFull: false, yaDespachado: false };
    expect(decidirDespachoAutomatico(entrada({ pedido: vieja }))).toEqual({ despachar: false, motivo: "venta_vieja" });
    expect(decidirDespachoAutomatico(entrada({ convenios: [convenio({ decididoTs: new Date("2026-12-02T17:00:00Z") })] }))).toEqual({ despachar: false, motivo: "venta_vieja" });
  });
  it("no pagado, Full o ya despachado → no", () => {
    const base = entrada().pedido;
    expect(decidirDespachoAutomatico(entrada({ pedido: { ...base, estado: "cancelled" } }))).toEqual({ despachar: false, motivo: "no_pagado" });
    expect(decidirDespachoAutomatico(entrada({ pedido: { ...base, esFull: true } }))).toEqual({ despachar: false, motivo: "full" });
    expect(decidirDespachoAutomatico(entrada({ pedido: { ...base, yaDespachado: true } }))).toEqual({ despachar: false, motivo: "ya_despachado" });
  });
  it("Full conocido solo por la forma de entrega (sin despachos_ml) → full (Refs #915)", () => {
    // evaluar() arma esFull con despachos_ml O pedidos_finanzas.forma_entrega = full_ml.
    const esFull = (tipo: string | undefined, forma: string) => tipo === "fulfillment" || forma === "full_ml";
    expect(decidirDespachoAutomatico(entrada({ pedido: { ...entrada().pedido, esFull: esFull(undefined, "full_ml") } }))).toEqual({ despachar: false, motivo: "full" });
    expect(esFull(undefined, "flex")).toBe(false);
  });
  it("con varios convenios que cubren, elige el más antiguo", () => {
    const nuevo = convenio({ id: "c0", creadoTs: new Date("2026-11-15T00:00:00Z") });
    expect(decidirDespachoAutomatico(entrada({ convenios: [nuevo, convenio()] }))).toEqual({ despachar: true, convenioId: "c1" });
  });
  it("proveedor: solo si todas las líneas son de su tercero", () => {
    const prov = convenio({ modo: "proveedor", terceroId: "t1", stock: new Map() });
    expect(decidirDespachoAutomatico(entrada({ convenios: [prov], terceroPorSku: new Map([["REF-1", "t1"]]) }))).toEqual({ despachar: true, convenioId: "c1" });
    expect(decidirDespachoAutomatico(entrada({ convenios: [prov], terceroPorSku: new Map([["REF-1", "t2"]]) }))).toEqual({ despachar: false, motivo: "proveedor_no_coincide" });
  });
  it("todos los motivos tienen mensaje en español", () => {
    for (const m of Object.values(MENSAJE_SIN_DESPACHO_AUTOMATICO)) expect(m.startsWith("No se despachó solo")).toBe(true);
  });
});
