import { describe, expect, it, vi } from "vitest";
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
  it("sin stock suficiente → despacha igual (regla 4-dic: el saldo queda en negativo)", () => {
    expect(decidirDespachoAutomatico(entrada({ lineas: [{ sku: "REF-1", cantidad: 6 }] }))).toEqual({ despachar: true, convenioId: "c1" });
    expect(decidirDespachoAutomatico(entrada({ convenios: [convenio({ stock: new Map([["REF-1", -3]]) })] }))).toEqual({ despachar: true, convenioId: "c1" });
  });
  // Regla de Sharel (5-dic, Refs #855) reemplaza el despacho de respaldo del #928.
  it("SKU que no existe en la dueña (o una línea sí y otra no) → no va, sku_otro_proveedor", () => {
    expect(decidirDespachoAutomatico(entrada({ lineas: [{ sku: "OTRO", cantidad: 1 }] }))).toEqual({ despachar: false, motivo: "sku_otro_proveedor" });
    expect(decidirDespachoAutomatico(entrada({ lineas: [{ sku: "REF-1", cantidad: 1 }, { sku: "OTRO", cantidad: 1 }] }))).toEqual({ despachar: false, motivo: "sku_otro_proveedor" });
  });
  it("con varios convenios de bodega, prefiere el que tiene todos los SKU aunque sea más nuevo", () => {
    const sinSku = convenio({ id: "c1", stock: new Map() });
    const conSku = convenio({ id: "c2", creadoTs: new Date("2026-11-15T00:00:00Z"), stock: new Map([["REF-1", 0]]) });
    expect(decidirDespachoAutomatico(entrada({ convenios: [sinSku, conSku] }))).toEqual({ despachar: true, convenioId: "c2" });
  });
  it("una línea sin SKU sigue sin despacharse sola", () => {
    expect(decidirDespachoAutomatico(entrada({ lineas: [{ sku: "", cantidad: 1 }] }))).toEqual({ despachar: false, motivo: "sku_no_coincide" });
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

// ---------------------------------------------------------------------------
// Refs #855 (orden 2000019998006962 de Mango, SKU FULFAR6020): la dueña tiene
// el SKU con stock, pero la vendedora NO lo tiene en su maestra. Antes el
// despacho automático armaba el stock con stock_bodega_convenio() (que solo
// trae lo de la maestra) y decía «el SKU no está en el convenio». Ahora lo
// busca con stock_convenio_para_lineas() directo en la dueña y despacha (la
// reserva la hace enviarPedidoAConvenio; la prueba con Postgres real está en
// db/rls-convenio-sku-sin-maestra.test.ts).
// ---------------------------------------------------------------------------
const mocks = vi.hoisted(() => ({ consultas: [] as string[], enviar: vi.fn() }));
vi.mock("./despachos", () => ({ enviarPedidoAConvenio: mocks.enviar }));
vi.mock("@/db/empresa-context", async () => {
  const schema = await import("@/db/schema");
  const ahoraPrueba = new Date();
  const porTabla = new Map<unknown, unknown[]>([
    [schema.pedidos, [{ id: "p1", numero: "2000019998006962", estado: "paid", fecha: ahoraPrueba }]],
    [schema.conveniosBodega, [{ id: "conv-mango", estado: "activo", modo: "bodega", bodegaId: "b-infinity", creadoTs: new Date(0), decididoTs: new Date(0), terceroId: null }]],
    [schema.pedidoItems, [{ pedidoId: "p1", sku: "fulfar6020 ", cantidad: 1 }]],
    [schema.despachosMl, []],
    [schema.pedidosFinanzas, []],
    [schema.despachosConvenio, []],
    // Maestra de la vendedora: vacía (el SKU no está ahí).
    [schema.costosSku, []],
  ]);
  const textoDe = (q: unknown): string => {
    const partes: string[] = [];
    const recorrer = (x: unknown) => {
      if (!x || typeof x !== "object") return;
      const o = x as { value?: unknown; queryChunks?: unknown[] };
      if (Array.isArray(o.value)) partes.push(...o.value.filter((v): v is string => typeof v === "string"));
      if (Array.isArray(o.queryChunks)) o.queryChunks.forEach(recorrer);
    };
    recorrer(q);
    return partes.join("");
  };
  const tx = {
    select: () => ({ from: (t: unknown) => ({ where: async () => porTabla.get(t) ?? [] }) }),
    execute: async (q: unknown) => {
      const texto = textoDe(q);
      mocks.consultas.push(texto);
      return texto.includes("stock_convenio_para_lineas") ? [{ bodega_id: "b-infinity", sku: "FULFAR6020", disponible: 10 }] : [];
    },
  };
  return { dbComoEmpresa: async (_e: string, fn: (t: typeof tx) => unknown) => fn(tx) };
});

describe("despacharAutomaticoAConvenio — SKU en la dueña pero no en la maestra", () => {
  it("despacha al convenio de bodega (y no lee stock_bodega_convenio)", async () => {
    mocks.enviar.mockResolvedValue({ despachoId: "d1", yaExistia: false });
    const { despacharAutomaticoAConvenio } = await import("./auto-despacho");
    expect(await despacharAutomaticoAConvenio("mango", "p1")).toEqual({ creado: true, motivo: undefined });
    expect(mocks.enviar).toHaveBeenCalledWith("mango", null, "2000019998006962", "conv-mango", { automatico: true });
    expect(mocks.consultas.some((c) => c.includes("stock_convenio_para_lineas"))).toBe(true);
    expect(mocks.consultas.some((c) => c.includes("stock_bodega_convenio"))).toBe(false);
  });
});
