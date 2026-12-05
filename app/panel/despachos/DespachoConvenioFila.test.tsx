// @vitest-environment jsdom
//
// Refs #830 — la tarjeta de «Ventas de otros vendedores» muestra el precio
// de venta en los dos modos (bodega y proveedor: el despacho llega con
// precio en ambos) y ofrece la guía de Mercado Libre solo si el envío está listo (#879).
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
  it.each(["bodega", "proveedor"])("modo %s: muestra «Vendido a»; sin envío listo no hay «Ver guía»", (modo) => {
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

  // B1/B2: cancelado no se pinta como pendiente; devuelto/cancelado sin guía ni acciones.
  it.each([
    ["cancelado", null, "Cancelado"],
    ["cancelado", "sin_stock", "Cancelado por la tienda"],
    ["devuelto", "sin_stock", "Devuelto a la tienda"],
  ] as const)("%s (motivo %s): chip «%s», sin guía ni botones de acción", (estado, motivo, chip) => {
    render(<DespachoConvenioFila d={{ ...vista("REF-c"), estado, motivoDevolucion: motivo }} puedeModificar puedeImprimirGuia />);
    expect(screen.getByText(chip, { selector: "span" })).toBeTruthy();
    expect(screen.queryByText("Pendiente")).toBeNull();
    for (const nombre of ["Marcar despachado", "No puedo despachar", "Ver guía (PDF)", "Ver guía (sticker)"]) {
      expect(screen.queryByRole("button", { name: nombre })).toBeNull();
    }
  });

  // Refs #855: orden de Falabella → chip y, ya despachada sin guía, dónde bajarla.
  it("Falabella: chip y aviso de guía en Seller Center", () => {
    render(<DespachoConvenioFila d={{ ...vista("REF-1"), marketplace: "falabella", estado: "despachado" }} puedeModificar />);
    expect(screen.getByText("Falabella")).toBeTruthy();
    expect(screen.getByText(/Guía de Falabella: descárgala en Seller Center/)).toBeTruthy();
  });

  it("envío listo: salen «Ver guía» PDF y sticker junto a la guía manual", () => {
    render(<DespachoConvenioFila d={vista("REF-x")} puedeModificar puedeImprimirGuia />);
    expect(screen.getByRole("button", { name: "Ver guía (PDF)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ver guía (sticker)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Marcar despachado" })).toBeTruthy();
  });

  it("si el servidor rechaza la guía, muestra el error en la tarjeta y no abre pestaña", async () => {
    const abrir = vi.spyOn(window, "open").mockReturnValue(null);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Ya no es imprimible." }), { status: 409 })));
    render(<DespachoConvenioFila d={vista("REF-y")} puedeModificar puedeImprimirGuia />);
    fireEvent.click(screen.getByRole("button", { name: "Ver guía (PDF)" }));
    expect(await screen.findByText("Ya no es imprimible.")).toBeTruthy();
    expect(abrir).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  // Regla de Mateo (#879): con alerta de stock/SKU la guía se imprime igual y la alerta se conserva.
  it.each(["Sin stock, escalar a la tienda", "SKU no existe en la bodega"])("alerta «%s»: se ve la alerta y también «Ver guía» PDF y sticker", (alerta) => {
    render(<DespachoConvenioFila d={{ ...vista("REF-z"), alertaStock: alerta }} puedeModificar puedeImprimirGuia />);
    expect(screen.getByText(alerta)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ver guía (PDF)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ver guía (sticker)" })).toBeTruthy();
  });
});

// Kits (Refs #855, 5-dic): debajo de la línea del kit se ven sus piezas,
// para que bodega sepa qué empacar.
describe("DespachoConvenioFila — kit", () => {
  it("lista las piezas del kit como «cantidad × SKU · nombre»", () => {
    const d = vista("FULKIT6311");
    d.lineas[0] = {
      ...d.lineas[0],
      cantidad: 2,
      piezas: [
        { sku: "PIEZA-A", nombre: "Lápiz", cantidad: 6 },
        { sku: "PIEZA-B", nombre: "Borrador", cantidad: 2 },
      ],
    };
    render(<DespachoConvenioFila d={d} puedeModificar />);
    const lista = screen.getByRole("list", { name: "Piezas del kit FULKIT6311" });
    expect(lista.textContent).toContain("6 × PIEZA-A · Lápiz");
    expect(lista.textContent).toContain("2 × PIEZA-B · Borrador");
  });
  it("una línea normal no muestra lista de piezas", () => {
    render(<DespachoConvenioFila d={vista("REF-1")} puedeModificar />);
    expect(screen.queryByRole("list", { name: /Piezas del kit/ })).toBeNull();
  });
});
