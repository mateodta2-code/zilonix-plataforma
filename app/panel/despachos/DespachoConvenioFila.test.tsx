// @vitest-environment jsdom
//
// Refs #830 — la tarjeta de «Ventas de otros vendedores» muestra el precio
// de venta en los dos modos (bodega y proveedor: el despacho llega con
// precio en ambos) y nunca ofrece la guía de Mercado Libre a la dueña.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DespachoConvenioFila, type DespachoConvenioVista } from "./DespachoConvenioFila";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const devolver = vi.fn(async () => ({ ok: true as const }));
vi.mock("./actions", () => ({ marcarDespachadoConvenioAction: vi.fn(), devolverDespachoConvenioAction: (...a: unknown[]) => devolver(...(a as [])) }));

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

  it("«No puedo despachar» (Refs #855): pide motivo y nota obligatoria con «Otro»", async () => {
    render(<DespachoConvenioFila d={vista("REF-1")} puedeModificar />);
    fireEvent.click(screen.getByRole("button", { name: "No puedo despachar" }));
    const confirmar = screen.getByRole("button", { name: "Devolver a la tienda" }) as HTMLButtonElement;
    expect(confirmar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "otro" } });
    fireEvent.click(confirmar);
    expect(screen.getByText("Escribe una nota para el motivo «Otro».")).toBeTruthy();
    expect(devolver).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Nota para la tienda"), { target: { value: "Se rompió la caja" } });
    fireEvent.click(confirmar);
    await waitFor(() => expect(devolver).toHaveBeenCalledWith("d-1", "otro", "Se rompió la caja"));
  });

  it("devuelto: sin botones y con el motivo", () => {
    render(<DespachoConvenioFila d={{ ...vista("REF-2"), estado: "devuelto", motivoDevolucion: "sin_stock", notaDevolucion: null }} puedeModificar />);
    expect(screen.queryByRole("button", { name: "Marcar despachado" })).toBeNull();
    expect(screen.queryByRole("button", { name: "No puedo despachar" })).toBeNull();
    expect(screen.getByText(/Devuelto a la tienda: Sin stock/)).toBeTruthy();
  });
});
