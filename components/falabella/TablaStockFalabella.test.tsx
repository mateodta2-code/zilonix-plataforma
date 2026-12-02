// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FilaPanelStockFalabella } from "@/lib/falabella/panel-stock";
import { TablaStockFalabella } from "./TablaStockFalabella";

afterEach(cleanup);

const AHORA = Date.parse("2026-12-02T15:00:00Z");

function fila(p: Partial<FilaPanelStockFalabella>): FilaPanelStockFalabella {
  return {
    id: p.skuVendedor ?? "x",
    cuentaId: "c1",
    skuVendedor: "SKU-1",
    nombre: "Producto",
    imagenUrl: null,
    url: null,
    estadoVenta: "active",
    codigoMaestra: "SKU-1",
    via: "exacto",
    multiplicador: 1,
    stockFalabella: 5,
    stockPropio: 5,
    stockConvenio: 0,
    diferencia: 0,
    estado: "ok",
    vistoTs: "2026-12-02T14:50:00Z",
    ...p,
  };
}

const FILAS = [
  fila({ skuVendedor: "FULKit6027fulfy", nombre: "Pistola Láser", estado: "sin_stock", stockPropio: 0, stockFalabella: 4 }),
  fila({ skuVendedor: "AGUJA-1", nombre: "Aguja", estado: "bajo", stockPropio: 1 }),
  fila({ skuVendedor: "NADA-1", nombre: "Sin maestra", estado: "sin_cruce", codigoMaestra: null, via: "sin_cruce", cuentaId: "c2" }),
  fila({ skuVendedor: "VIEJO-1", nombre: "Retirado", estadoVenta: "inactive", estado: "inactivo" }),
];
const CUENTAS = [
  { id: "c1", nickname: "Tienda Uno" },
  { id: "c2", nickname: "Tienda Dos" },
];

const buscar = (t: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value: t } });
const skusVisibles = () => screen.queryAllByRole("button", { name: /^Copiar SKU / }).map((b) => b.getAttribute("aria-label")!.replace("Copiar SKU ", ""));
const selector = (etiqueta: string) => screen.getByLabelText(etiqueta) as HTMLSelectElement;

describe("TablaStockFalabella", () => {
  it("por defecto muestra solo activos, con el contador «X de Y SKU»", () => {
    render(<TablaStockFalabella filas={FILAS} cuentas={CUENTAS} ahora={AHORA} />);
    expect(skusVisibles()).toEqual(["FULKit6027fulfy", "AGUJA-1", "NADA-1"]);
    expect(screen.getByText("3 de 4 SKU")).toBeTruthy();
    expect(screen.getAllByText("hace 10 min").length).toBeGreaterThan(0);
  });

  it("«Solo activos» apagado muestra también los inactivos", () => {
    render(<TablaStockFalabella filas={FILAS} cuentas={CUENTAS} ahora={AHORA} />);
    fireEvent.click(screen.getByRole("button", { name: "Solo activos" }));
    expect(skusVisibles()).toContain("VIEJO-1");
    expect(screen.getByText("4 de 4 SKU")).toBeTruthy();
  });

  it("busca por SKU o nombre sin mayúsculas ni tildes", () => {
    render(<TablaStockFalabella filas={FILAS} cuentas={CUENTAS} ahora={AHORA} />);
    buscar("fulkit");
    expect(skusVisibles()).toEqual(["FULKit6027fulfy"]);
    buscar("PISTOLA LASER");
    expect(skusVisibles()).toEqual(["FULKit6027fulfy"]);
  });

  it("filtra por cuenta y por estado", () => {
    render(<TablaStockFalabella filas={FILAS} cuentas={CUENTAS} ahora={AHORA} />);
    fireEvent.change(selector("Cuenta"), { target: { value: "c2" } });
    expect(skusVisibles()).toEqual(["NADA-1"]);
    fireEvent.change(selector("Cuenta"), { target: { value: "todas" } });
    fireEvent.change(selector("Estado"), { target: { value: "bajo" } });
    expect(skusVisibles()).toEqual(["AGUJA-1"]);
  });

  it("con una sola cuenta no muestra el selector de cuenta", () => {
    render(<TablaStockFalabella filas={FILAS} cuentas={[CUENTAS[0]]} ahora={AHORA} />);
    expect(screen.queryByLabelText("Cuenta")).toBeNull();
  });

  it("sin coincidencias muestra el estado vacío", () => {
    render(<TablaStockFalabella filas={FILAS} cuentas={CUENTAS} ahora={AHORA} />);
    buscar("no-existe");
    expect(screen.getByText("Ningún SKU coincide con el filtro.")).toBeTruthy();
    expect(screen.getByText("0 de 4 SKU")).toBeTruthy();
  });
});
