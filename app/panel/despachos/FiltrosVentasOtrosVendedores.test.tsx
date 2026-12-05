// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { diaColombia, FiltrosVentasOtrosVendedores, type ItemVentaOtroVendedor } from "./FiltrosVentasOtrosVendedores";

afterEach(cleanup);

function item(
  id: string,
  tiendaId: string,
  tienda: string,
  estado: ItemVentaOtroVendedor["estado"],
  texto: string,
  fecha = "2026-12-01T15:00:00.000Z",
): ItemVentaOtroVendedor {
  return { id, tiendaId, tienda, estado, fecha, textoBusqueda: texto, nodo: <p>orden-{id}</p> };
}

// Los 4 primeros botones son los atajos de fecha; después vienen las tiendas.
const chipsTienda = () => screen.getAllByRole("button").slice(4).map((b) => b.textContent);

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
    const chips = chipsTienda();
    expect(chips).toEqual(["Todas las tiendas (3)", "Alfa (2)", "Beta (1)"]);
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "todos" } });
    expect(chipsTienda()).toEqual(["Todas las tiendas (5)", "Beta (3)", "Alfa (2)"]);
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
    expect(chipsTienda()).toEqual(["Todas las tiendas (3)", "Alfa (2)", "Beta (1)"]);
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "devuelto" } });
    expect(screen.getAllByText(/^orden-/).map((n) => n.textContent)).toEqual(["orden-6"]);
    expect(chipsTienda()).toEqual(["Todas las tiendas (1)", "Alfa (1)", "Beta (0)"]);
  });

  it("una tienda con convenio y sin ventas sale como «Nombre (0)»", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} tiendas={[{ id: "c", nombre: "Gamma" }]} />);
    expect(chipsTienda()).toEqual(["Todas las tiendas (3)", "Alfa (2)", "Beta (1)", "Gamma (0)"]);
  });

  it("una tienda en tiendas e items no se duplica", () => {
    render(<FiltrosVentasOtrosVendedores items={ITEMS} tiendas={[{ id: "a", nombre: "Alfa" }]} />);
    expect(chipsTienda()).toEqual(["Todas las tiendas (3)", "Alfa (2)", "Beta (1)"]);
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

// Fechas en UTC; Colombia es UTC-5 todo el año.
const CON_FECHAS = [
  item("1", "a", "Alfa", "pendiente", "x", "2026-12-03T05:00:00.000Z"), // 3-dic 00:00 Bogotá (borde inicial)
  item("2", "a", "Alfa", "pendiente", "x", "2026-12-03T04:59:59.000Z"), // 2-dic 23:59:59 Bogotá (fuera)
  item("3", "b", "Beta", "pendiente", "x", "2026-12-05T04:59:59.000Z"), // 4-dic 23:59:59 Bogotá (borde final)
  item("4", "b", "Beta", "despachado", "x", "2026-12-04T15:00:00.000Z"), // 4-dic
  item("5", "b", "Beta", "pendiente", "x", "2026-12-05T05:00:00.000Z"), // 5-dic 00:00 Bogotá (fuera)
];

describe("filtro de fecha", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T14:00:00.000Z")); // 5-dic 9 a. m. Bogotá
    window.history.replaceState(null, "", "/panel/despachos?pesta%C3%B1a=convenios");
  });
  afterEach(() => vi.useRealTimers());

  it("diaColombia usa la hora de Colombia, no UTC", () => {
    expect(diaColombia("2026-12-05T04:59:59.000Z")).toBe("2026-12-04");
    expect(diaColombia("2026-12-05T05:00:00.000Z")).toBe("2026-12-05");
  });

  it("por defecto es Todo y no esconde nada", () => {
    render(<FiltrosVentasOtrosVendedores items={CON_FECHAS} />);
    expect(screen.getByRole("button", { name: "Todo" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Mostrando 4 de 4")).toBeTruthy();
  });

  it("el rango incluye ambos bordes en hora Colombia y los chips lo respetan", () => {
    render(<FiltrosVentasOtrosVendedores items={CON_FECHAS} desdeInicial="2026-12-03" hastaInicial="2026-12-04" />);
    expect(screen.getAllByText(/^orden-/).map((e) => e.textContent)).toEqual(["orden-1", "orden-3"]);
    expect(screen.getByText("Mostrando 2 de 2")).toBeTruthy();
    expect(chipsTienda()).toEqual(["Todas las tiendas (2)", "Alfa (1)", "Beta (1)"]);
  });

  it("se combina con tienda y estado", () => {
    render(<FiltrosVentasOtrosVendedores items={CON_FECHAS} desdeInicial="2026-12-03" hastaInicial="2026-12-04" />);
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "todos" } });
    fireEvent.click(screen.getByText("Beta (2)"));
    expect(screen.getAllByText(/^orden-/).map((e) => e.textContent)).toEqual(["orden-3", "orden-4"]);
    expect(screen.getByText("Mostrando 2 de 3")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "despachado" } });
    expect(screen.getAllByText(/^orden-/).map((e) => e.textContent)).toEqual(["orden-4"]);
  });

  it("atajos Hoy, Ayer y Últimos 7 días, y quedan en la URL", () => {
    render(<FiltrosVentasOtrosVendedores items={CON_FECHAS} />);
    fireEvent.click(screen.getByRole("button", { name: "Hoy" }));
    expect(screen.getAllByText(/^orden-/).map((e) => e.textContent)).toEqual(["orden-5"]);
    expect(new URLSearchParams(window.location.search).get("desde")).toBe("2026-12-05");
    expect(new URLSearchParams(window.location.search).get("pestaña")).toBe("convenios");
    fireEvent.click(screen.getByRole("button", { name: "Ayer" }));
    expect(screen.getAllByText(/^orden-/).map((e) => e.textContent)).toEqual(["orden-3"]);
    fireEvent.click(screen.getByRole("button", { name: "Últimos 7 días" }));
    expect((screen.getByLabelText("Desde") as HTMLInputElement).value).toBe("2026-11-29");
    expect(screen.getByText("Mostrando 4 de 4")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Todo" }));
    expect(window.location.search).not.toContain("desde");
  });

  it("una fecha inválida en la URL se ignora", () => {
    render(<FiltrosVentasOtrosVendedores items={CON_FECHAS} desdeInicial="ayer'; drop" />);
    expect(screen.getByText("Mostrando 4 de 4")).toBeTruthy();
  });
});
