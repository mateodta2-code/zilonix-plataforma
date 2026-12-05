import { describe, expect, it, vi } from "vitest";

// Solo funciones puras: la base no se toca (sin DATABASE_URL_APP).
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));

import { deltaDeMovimiento } from "./calculos";
import { calcularSaldos, esNumeroMl, hrefTrazabilidad, parsearFiltroTrazabilidad, pedidosDeFilas, resumirDespachos } from "./trazabilidad";

const UUID = "0b9f6a3e-2c1d-4e5f-8a7b-9c0d1e2f3a4b";

// Arma la fila como la guarda el kardex: saldo previo + delta.
function fila(previo: { disponible: number; reservado: number }, delta: { disponible: number; reservado: number }) {
  return {
    deltaDisponible: delta.disponible,
    deltaReservado: delta.reservado,
    saldoDisponible: previo.disponible + delta.disponible,
    saldoReservado: previo.reservado + delta.reservado,
  };
}

describe("calcularSaldos (unidades físicas = disponible + reservado)", () => {
  it("entrada de 5 en una bodega con 3: +5, antes 3, después 8", () => {
    expect(calcularSaldos(fila({ disponible: 3, reservado: 0 }, deltaDeMovimiento("entrada", 5)))).toEqual({ cantidad: 5, saldoAntes: 3, saldoDespues: 8 });
  });

  it("salida de 2: −2", () => {
    expect(calcularSaldos(fila({ disponible: 8, reservado: 0 }, deltaDeMovimiento("salida", 2)))).toEqual({ cantidad: -2, saldoAntes: 8, saldoDespues: 6 });
  });

  it("reserva: 0 y el saldo físico no cambia", () => {
    expect(calcularSaldos(fila({ disponible: 8, reservado: 0 }, deltaDeMovimiento("reserva", 1)))).toEqual({ cantidad: 0, saldoAntes: 8, saldoDespues: 8 });
  });

  it("liberación: 0", () => {
    expect(calcularSaldos(fila({ disponible: 7, reservado: 1 }, deltaDeMovimiento("liberacion", 1)))).toEqual({ cantidad: 0, saldoAntes: 8, saldoDespues: 8 });
  });

  it("confirmación de 1 (despacho real de ML): −1", () => {
    expect(calcularSaldos(fila({ disponible: 7, reservado: 1 }, deltaDeMovimiento("confirmacion", 1)))).toEqual({ cantidad: -1, saldoAntes: 8, saldoDespues: 7 });
  });

  it("traslado: −N en origen y +N en destino", () => {
    expect(calcularSaldos(fila({ disponible: 4, reservado: 0 }, deltaDeMovimiento("traslado", 3, "origen")))).toEqual({ cantidad: -3, saldoAntes: 4, saldoDespues: 1 });
    expect(calcularSaldos(fila({ disponible: 0, reservado: 0 }, deltaDeMovimiento("traslado", 3, "destino")))).toEqual({ cantidad: 3, saldoAntes: 0, saldoDespues: 3 });
  });
});

describe("parsearFiltroTrazabilidad", () => {
  it("ignora uuid malo y valores fuera de la lista", () => {
    const f = parsearFiltroTrazabilidad({ sku: "no-es-uuid", bodega: "1; drop table", tipo: "robo", origen: "devolucion", movimiento: "todo", responsable: "admin" });
    expect(f).toEqual({});
  });

  it("acepta los valores válidos", () => {
    const f = parsearFiltroTrazabilidad(new URLSearchParams({ sku: UUID, bodega: UUID, tipo: "entrada", origen: "pedido_ml", movimiento: "entradas", responsable: UUID, q: "  taza  " }));
    expect(f).toMatchObject({ skuId: UUID, bodegaId: UUID, tipo: "entrada", origen: "pedido_ml", movimiento: "entradas", responsable: UUID, busqueda: "taza" });
  });

  it('acepta responsable "sistema"', () => {
    expect(parsearFiltroTrazabilidad({ responsable: "sistema" }).responsable).toBe("sistema");
  });

  it("toma el primer valor de un parámetro repetido", () => {
    expect(parsearFiltroTrazabilidad({ movimiento: ["salidas", "entradas"] }).movimiento).toBe("salidas");
  });

  it("ignora fechas inválidas", () => {
    const f = parsearFiltroTrazabilidad({ desde: "2026-02-30", hasta: "ayer" });
    expect(f.desde).toBeUndefined();
    expect(f.hastaExclusivo).toBeUndefined();
  });

  it("usa el día de Bogotá: desde inclusivo, hasta exclusivo al día siguiente", () => {
    const f = parsearFiltroTrazabilidad({ desde: "2026-11-01", hasta: "2026-11-28" });
    expect(f.desde?.toISOString()).toBe("2026-11-01T05:00:00.000Z");
    expect(f.hastaExclusivo?.toISOString()).toBe("2026-11-29T05:00:00.000Z");
  });

  it("intercambia desde > hasta", () => {
    const f = parsearFiltroTrazabilidad({ desde: "2026-11-28", hasta: "2026-11-01" });
    expect(f.desde?.toISOString()).toBe("2026-11-01T05:00:00.000Z");
    expect(f.hastaExclusivo?.toISOString()).toBe("2026-11-29T05:00:00.000Z");
  });

  it("recorta la búsqueda al largo máximo", () => {
    expect(parsearFiltroTrazabilidad({ q: "x".repeat(500) }).busqueda).toHaveLength(100);
  });
});

describe("hrefTrazabilidad", () => {
  it("sin filtros no deja parámetros", () => {
    expect(hrefTrazabilidad({})).toBe("/panel/inventario/kardex");
    expect(hrefTrazabilidad({}, 1)).toBe("/panel/inventario/kardex");
  });

  it("ida y vuelta: conserva los filtros y la página, sin vacíos", () => {
    const filtro = parsearFiltroTrazabilidad({ sku: UUID, movimiento: "entradas", desde: "2026-11-01", hasta: "2026-11-28", q: "", tipo: "" });
    const href = hrefTrazabilidad(filtro, 3);
    const params = new URLSearchParams(href.split("?")[1]);
    expect(Object.fromEntries(params)).toEqual({ sku: UUID, movimiento: "entradas", desde: "2026-11-01", hasta: "2026-11-28", pagina: "3" });
    expect(parsearFiltroTrazabilidad(params)).toEqual(filtro);
  });

  it("enlace de «Historial ingresos»", () => {
    expect(hrefTrazabilidad({ skuId: UUID, movimiento: "entradas" })).toBe(`/panel/inventario/kardex?sku=${UUID}&movimiento=entradas`);
  });

  it("base del CSV", () => {
    expect(hrefTrazabilidad({ bodegaId: UUID }, undefined, "/api/inventario/kardex/exportar")).toBe(`/api/inventario/kardex/exportar?bodega=${UUID}`);
  });
});

// Pedido de Johnny (5-dic): la guía de ML sale del despacho del pedido.
describe("guía de Mercado Libre en la trazabilidad", () => {
  const PEDIDO_B = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

  it("esNumeroMl: solo dígitos, 6 a 20; nada con letras ni vacío", () => {
    expect(esNumeroMl("45120001234")).toBe(true);
    expect(esNumeroMl("2000009876543210")).toBe(true);
    expect(esNumeroMl("12345")).toBe(false);
    expect(esNumeroMl("TAZA-01")).toBe(false);
    expect(esNumeroMl("4512 0001")).toBe(false);
    expect(esNumeroMl(undefined)).toBe(false);
  });

  it("pedidosDeFilas: solo origen pedido_ml con UUID, sin repetir", () => {
    expect(
      pedidosDeFilas([
        { origen: "pedido_ml", referenciaId: UUID },
        { origen: "pedido_ml", referenciaId: UUID },
        { origen: "recepcion", referenciaId: PEDIDO_B },
        { origen: "pedido_ml", referenciaId: null },
        { origen: "pedido_ml", referenciaId: "no-es-uuid" },
      ])
    ).toEqual([UUID]);
  });

  it("resumirDespachos: un pedido sin envío todavía queda con número y sin guía", () => {
    const r = resumirDespachos([{ pedidoId: UUID, pedidoNumero: "2000001", guiaMl: null, despachadoTs: null, despachadoPorNombre: null }]);
    expect(r.get(UUID)).toEqual({ pedidoNumero: "2000001", guiaMl: null, despachadoTs: null, despachadoPorNombre: null });
  });

  it("resumirDespachos: paquete partido junta las guías en orden y toma el despacho más reciente", () => {
    const antes = new Date("2026-12-05T13:00:00Z");
    const despues = new Date("2026-12-05T15:00:00Z");
    const r = resumirDespachos([
      { pedidoId: UUID, pedidoNumero: "2000001", guiaMl: "45120009", despachadoTs: despues, despachadoPorNombre: "Johnny" },
      { pedidoId: UUID, pedidoNumero: "2000001", guiaMl: "45120001", despachadoTs: antes, despachadoPorNombre: "Mateo" },
      { pedidoId: UUID, pedidoNumero: "2000001", guiaMl: "45120001", despachadoTs: null, despachadoPorNombre: null },
      { pedidoId: PEDIDO_B, pedidoNumero: "2000002", guiaMl: "45120005", despachadoTs: null, despachadoPorNombre: null },
    ]);
    expect(r.get(UUID)).toEqual({ pedidoNumero: "2000001", guiaMl: "45120001, 45120009", despachadoTs: despues, despachadoPorNombre: "Johnny" });
    expect(r.get(PEDIDO_B)?.guiaMl).toBe("45120005");
    expect(r.get(PEDIDO_B)?.despachadoTs).toBeNull();
  });
});
