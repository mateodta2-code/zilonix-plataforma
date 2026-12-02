// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FilaStockConvenio } from "@/lib/convenios/stock";
import { TablaStockConvenio } from "./TablaStockConvenio";

afterEach(cleanup);

function fila(p: Partial<FilaStockConvenio>): FilaStockConvenio {
  return { bodegaId: "b1", bodegaNombre: "Bodega Norte", duenaNombre: "Empresa A", sku: "SKU-1", nombre: "Producto", disponible: 5, fotoUrl: null, miCosto: null, ...p };
}

const FILAS = [
  fila({ sku: "CAM-001", nombre: "Cámara Digital", disponible: 3 }),
  fila({ sku: "AUD-002", nombre: "Audífonos", disponible: 0 }),
  fila({ bodegaId: "b2", bodegaNombre: "Bodega Sur", duenaNombre: "Empresa B", sku: "LAM-003", nombre: "Lámpara", disponible: 7 }),
];

const buscar = (t: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value: t } });
const skusVisibles = () => screen.queryAllByRole("button", { name: /^Copiar SKU / }).map((b) => b.getAttribute("aria-label")!.replace("Copiar SKU ", ""));

describe("TablaStockConvenio", () => {
  it("sin filtro muestra todo y el contador «Y de Y SKU»", () => {
    render(<TablaStockConvenio filas={FILAS} />);
    expect(skusVisibles()).toEqual(["CAM-001", "AUD-002", "LAM-003"]);
    expect(screen.getByText("3 de 3 SKU")).toBeTruthy();
  });

  it("busca por SKU sin distinguir mayúsculas", () => {
    render(<TablaStockConvenio filas={FILAS} />);
    buscar("cam-0");
    expect(skusVisibles()).toEqual(["CAM-001"]);
    expect(screen.getByText("1 de 3 SKU")).toBeTruthy();
  });

  it("busca por nombre sin distinguir tildes", () => {
    render(<TablaStockConvenio filas={FILAS} />);
    buscar("LAMPARA");
    expect(skusVisibles()).toEqual(["LAM-003"]);
    buscar("audifonos");
    expect(skusVisibles()).toEqual(["AUD-002"]);
  });

  it("«Solo con stock» oculta los disponibles en 0", () => {
    render(<TablaStockConvenio filas={FILAS} />);
    const boton = screen.getByRole("button", { name: "Solo con stock" });
    fireEvent.click(boton);
    expect(boton.getAttribute("aria-pressed")).toBe("true");
    expect(skusVisibles()).toEqual(["CAM-001", "LAM-003"]);
    expect(screen.getByText("2 de 3 SKU")).toBeTruthy();
  });

  it("el selector de bodega filtra y solo aparece con más de una bodega", () => {
    render(<TablaStockConvenio filas={FILAS} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "b2" } });
    expect(skusVisibles()).toEqual(["LAM-003"]);
    cleanup();

    render(<TablaStockConvenio filas={FILAS.filter((f) => f.bodegaId === "b1")} />);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("si el filtro no deja resultados muestra el estado vacío", () => {
    render(<TablaStockConvenio filas={FILAS} />);
    buscar("no-existe");
    expect(screen.getByText("Ningún SKU coincide con el filtro.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("0 de 3 SKU")).toBeTruthy();
  });
});
