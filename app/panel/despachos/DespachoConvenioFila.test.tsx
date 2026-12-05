// @vitest-environment jsdom
//
// Refs #830 — la tarjeta de «Ventas de otros vendedores» muestra el precio
// de venta en los dos modos (bodega y proveedor: el despacho llega con
// precio en ambos) y nunca ofrece la guía de Mercado Libre a la dueña.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { DespachoConvenioFila, type DespachoConvenioVista } from "./DespachoConvenioFila";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({ marcarDespachadoConvenioAction: vi.fn() }));

afterEach(cleanup);

function vista(sku: string): DespachoConvenioVista {
  return {
    id: "d-1",
    vendedora: "JCR",
    cuentaNickname: "VENDEDOR_PRUEBA",
    numeroPedido: "2000001",
    comprador: null,
    fecha: new Date("2026-12-01T15:00:00Z"),
    estado: "pendiente",
    etiquetaTipo: "🚚 Colecta",
    esFlex: false,
    chipPlazo: null,
    estadoPlazo: null,
    guia: null,
    lineas: [{ clave: sku, itemIdExterno: null, titulo: "Producto", cantidad: 1, skuCodigo: sku, imagenUrl: null, precioUnitario: "50000.00" }],
  };
}

describe("DespachoConvenioFila", () => {
  it.each(["bodega", "proveedor"])("modo %s: muestra «Vendido a» y solo guía manual", (modo) => {
    render(<DespachoConvenioFila d={vista(`REF-${modo}`)} puedeModificar />);
    expect(screen.getByText(/Vendido a: .*50\.000/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ver guía/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Marcar despachado" })).toBeTruthy();
    expect(screen.getByLabelText("Guía o referencia")).toBeTruthy();
  });

  // Refs #855: orden de Falabella → chip y, ya despachada sin guía, dónde bajarla.
  it("Falabella: chip y aviso de guía en Seller Center", () => {
    render(<DespachoConvenioFila d={{ ...vista("REF-1"), marketplace: "falabella", estado: "despachado" }} puedeModificar />);
    expect(screen.getByText("Falabella")).toBeTruthy();
    expect(screen.getByText(/Guía de Falabella: descárgala en Seller Center/)).toBeTruthy();
  });
});
