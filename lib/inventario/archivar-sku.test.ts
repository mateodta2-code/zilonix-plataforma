import { describe, expect, it, vi } from "vitest";

// Sin base: db/index.ts exige DATABASE_URL_APP al importarse.
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));

import {
  calcularMotivos,
  codigoConfirmado,
  parsearFiltroArchivados,
  resumenMotivosArchivar,
  resumenMotivosEliminar,
  textoMotivoArchivar,
  textoMotivoEliminar,
  type UsosSku,
} from "./archivar-sku";

const SIN_USO: UsosSku = { stockTotal: 0, kardex: false, ventas: false, publicacion: false, compras: false, kitsDueños: [], proyeccion: false };

// Refs #280 — Archivar / Eliminar SKU, sin base.
describe("archivar y eliminar SKU", () => {
  it("un SKU sin uso se puede eliminar y archivar", () => {
    expect(calcularMotivos(SIN_USO)).toEqual({ motivosEliminar: [], motivosArchivar: [] });
  });

  it("con historial no se elimina, pero sí se archiva", () => {
    const r = calcularMotivos({ ...SIN_USO, kardex: true, ventas: true, publicacion: true, compras: true, proyeccion: true });
    expect(r.motivosEliminar).toEqual(["kardex", "ventas", "publicacion", "compras", "proyeccion"]);
    expect(r.motivosArchivar).toEqual([]);
  });

  it("con stock (cualquier saldo) no se elimina ni se archiva", () => {
    const r = calcularMotivos({ ...SIN_USO, stockTotal: 3 });
    expect(r.motivosEliminar).toEqual(["stock"]);
    expect(r.motivosArchivar).toEqual(["stock"]);
  });

  it("componente de un kit: nunca se elimina; se archiva solo si todos sus kits están archivados", () => {
    const vigente = calcularMotivos({ ...SIN_USO, kitsDueños: [{ archivado: true }, { archivado: false }] });
    expect(vigente.motivosEliminar).toEqual(["componente_kit"]);
    expect(vigente.motivosArchivar).toEqual(["componente_kit_vigente"]);
    const archivados = calcularMotivos({ ...SIN_USO, kitsDueños: [{ archivado: true }] });
    expect(archivados.motivosEliminar).toEqual(["componente_kit"]);
    expect(archivados.motivosArchivar).toEqual([]);
  });

  it("textos de los motivos para la pantalla", () => {
    expect(textoMotivoEliminar("kardex")).toBe("tiene movimientos en Trazabilidad");
    expect(textoMotivoEliminar("compras")).toBe("aparece en una orden de compra, recepción o devolución");
    expect(textoMotivoArchivar("stock")).toBe("Tiene stock: ajústalo a 0 en Inventario antes de archivarlo");
    expect(resumenMotivosEliminar(["ventas"])).toBe("No se puede eliminar: tiene ventas. Puedes archivarlo: sale de las listas y su historial se conserva.");
    expect(resumenMotivosEliminar(["stock", "kardex", "ventas"])).toBe(
      "No se puede eliminar: tiene stock en bodega, tiene movimientos en Trazabilidad y tiene ventas. Puedes archivarlo: sale de las listas y su historial se conserva."
    );
    expect(resumenMotivosEliminar([])).toBe("");
    expect(resumenMotivosArchivar(["stock"])).toBe("Tiene stock: ajústalo a 0 en Inventario antes de archivarlo.");
  });

  it("filtro ?archivados: solo «1» abre la vista de archivados", () => {
    expect(parsearFiltroArchivados("1")).toBe(true);
    expect(parsearFiltroArchivados(undefined)).toBe(false);
    expect(parsearFiltroArchivados("")).toBe(false);
    expect(parsearFiltroArchivados("true")).toBe(false);
    expect(parsearFiltroArchivados("0")).toBe(false);
  });

  it("confirmación con el código: sin distinguir mayúsculas ni espacios de los bordes", () => {
    expect(codigoConfirmado("FULLIN0001", "FULLIN0001")).toBe(true);
    expect(codigoConfirmado(" fullin0001 ", "FULLIN0001")).toBe(true);
    expect(codigoConfirmado("FULLIN0002", "FULLIN0001")).toBe(false);
    expect(codigoConfirmado("", "FULLIN0001")).toBe(false);
    expect(codigoConfirmado(null, "FULLIN0001")).toBe(false);
  });
});
