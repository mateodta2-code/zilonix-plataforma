import { describe, expect, it } from "vitest";
import { skusConCostoEnMaestra, type MaestraSku } from "./combo-sku";

// Recuadro «ventas sin costo» (Sharel, 3-dic-2026): qué SKU ya costea la
// maestra aunque la venta siga sin costo congelado. Pura, sin base.
function fila(costo: string | null): MaestraSku {
  return { costo, empaque: null, empaqueProveedor: null, envioAgencia: null };
}

describe("skusConCostoEnMaestra", () => {
  it("FULBEN5952X25 cuenta si FULBEN5952 tiene costo; sin base o sin costo no", () => {
    const skus = ["FULBEN5952X25", "OTROX25", "SINCOSTOX2", "EXACTO", "AGUJA2"];
    const maestra = new Map([
      ["FULBEN5952", fila("1000.00")],
      ["SINCOSTO", fila(null)],
      ["EXACTO", fila("5.00")],
      ["AGUJA", fila("5.00")],
    ]);
    expect([...skusConCostoEnMaestra(skus, maestra)]).toEqual(["FULBEN5952X25", "EXACTO"]);
  });
});
