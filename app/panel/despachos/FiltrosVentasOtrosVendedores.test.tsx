// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FiltrosVentasOtrosVendedores, type ItemVentaOtroVendedor } from "./FiltrosVentasOtrosVendedores";

afterEach(cleanup);

function item(id: string, tiendaId: string, tienda: string, estado: ItemVentaOtroVendedor["estado"], texto: string): ItemVentaOtroVendedor {
  return { id, tiendaId, tienda, estado, textoBusqueda: texto, nodo: <p>orden-{id}</p> };
}

const ITEMS = [
  item("1", "a", "Alfa", "pendiente", "2001 sku-aaa camisa"),
  item("2", "a", "Alfa", "pendiente", "2002 sku-bbb"),
  item("3", "b", "Beta", "pendiente", "2003 sku-ccc pantalon"),
  item("4", "b", "Beta", "despachado", "2004 sku-ddd"),
  item("5", "b", "Beta", "cancelado", "2005 sku-eee"),
];

describe("FiltrosVentasOtrosVendedores", () => {
  it("por defecto solo salen los pendientes", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} />);
    expect(screen.getAllByText(/^orden-/)).toHaveLength(3);
    expect(screen.getByText("Mostrando 3 de 3")).toBeTruthy();
  });

  it("Despachados y Todos", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} />);
    const sel = screen.getByLabelText("Estado");
    fireEvent.change(sel, { target: { value: "despachado" } });
    expect(screen.getAllByText(/^orden-/)).toHaveLength(1);
    fireEvent.change(sel, { target: { value: "todos" } });
    expect(screen.getAllByText(/^orden-/)).toHaveLength(5);
  });

  it("chips con conteo por estado y orden de mayor a menor", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} />);
    const chips = screen.getAllByRole("button").map((b) => b.textContent);
    expect(chips).toEqual(["Todas las tiendas (3)", "Alfa (2)", "Beta (1)"]);
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "todos" } });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Todas las tiendas (5)", "Beta (3)", "Alfa (2)"]);
  });

  it("clic en una tienda filtra y Todas las tiendas quita el filtro", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} />);
    fireEvent.click(screen.getByText("Beta (1)"));
    expect(screen.getAllByText(/^orden-/)).toHaveLength(1);
    fireEvent.click(screen.getByText(/^Todas las tiendas/));
    expect(screen.getAllByText(/^orden-/)).toHaveLength(3);
  });

  it("el buscador encuentra por SKU y orden, con tildes y mayúsculas", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} />);
    const caja = screen.getByLabelText("Buscar");
    fireEvent.change(caja, { target: { value: "SKU-CCC" } });
    expect(screen.getAllByText(/^orden-/)).toHaveLength(1);
    fireEvent.change(caja, { target: { value: "2001" } });
    expect(screen.getByText("orden-1")).toBeTruthy();
    fireEvent.change(caja, { target: { value: "PANTALÓN" } });
    expect(screen.getByText("orden-3")).toBeTruthy();
  });

  it("Devueltas (Refs #855): no salen en «No despachados» ni suman a sus contadores", () => {
    const conDevuelta = [...ITEMS, item("6", "a", "Alfa", "devuelto", "2006 sku-fff")];
    render(<FiltrosVentasOtrosVendedores items={conDevuelta} />);
    expect(screen.getAllByText(/^orden-/)).toHaveLength(3);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Todas las tiendas (3)", "Alfa (2)", "Beta (1)"]);
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "devuelto" } });
    expect(screen.getAllByText(/^orden-/).map((n) => n.textContent)).toEqual(["orden-6"]);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Todas las tiendas (1)", "Alfa (1)", "Beta (0)"]);
  });

  it("una tienda con convenio y sin ventas sale como «Nombre (0)»", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} tiendas={[{ id: "c", nombre: "Gamma" }]} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Todas las tiendas (3)", "Alfa (2)", "Beta (1)", "Gamma (0)"]);
  });

  it("una tienda en tiendas e items no se duplica", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} tiendas={[{ id: "a", nombre: "Alfa" }]} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Todas las tiendas (3)", "Alfa (2)", "Beta (1)"]);
  });

  it("sin items y con tiendas se ven los chips y el mensaje vacío", () => {
    render(<FiltrosVentasOtrosVendedores items={[]} tiendas={[{ id: "c", nombre: "Gamma" }]} />);
    expect(screen.getByText("Gamma (0)")).toBeTruthy();
    expect(screen.getByText("No hay ventas con este filtro.")).toBeTruthy();
  });

  it("mensajes vacíos", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} />);
    fireEvent.click(screen.getByText("Beta (1)"));
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "despachado" } });
    fireEvent.click(screen.getByText(/^Alfa/));
    expect(screen.getByText("No hay ventas de Alfa con este filtro.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "zzz" } });
    expect(screen.getByText('Nada coincide con "zzz".')).toBeTruthy();
  });
});
