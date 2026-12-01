import { describe, expect, it } from "vitest";
import { leerImagenesProductos, leerProducto } from "./producto";

describe("leerProducto", () => {
  it("lee url, QC, publicado y precios", () => {
    const p = leerProducto(
      { Products: { Product: { SellerSku: "A1", Url: "https://www.falabella.com.co/x", MainImage: "https://img.example/a.jpg", QCStatus: "approved", BusinessUnits: { BusinessUnit: { OperatorCode: "faco", IsPublished: "1", Status: "active", Stock: "5", Price: "60000.00", SalePrice: "37900" } } } } },
      "A1"
    );
    expect(p).toEqual({ url: "https://www.falabella.com.co/x", imagenUrl: "https://img.example/a.jpg", qcStatus: "approved", publicado: true, estadoVenta: "active", stock: 5, precio: 60000, precioOferta: 37900 });
  });
  it("sin productos devuelve null", () => {
    expect(leerProducto({ Products: "" }, "A1")).toBeNull();
    expect(leerProducto(null, "A1")).toBeNull();
  });
  it("MainImage solo https (defensivo)", () => {
    const base = { SellerSku: "A1", BusinessUnits: { BusinessUnit: {} } };
    expect(leerProducto({ Products: { Product: { ...base, MainImage: "http://x/a.jpg" } } }, "A1")?.imagenUrl).toBeNull();
    expect(leerProducto({ Products: { Product: { ...base, MainImage: 5 } } }, "A1")?.imagenUrl).toBeNull();
    expect(leerProducto({ Products: { Product: base } }, "A1")?.imagenUrl).toBeNull();
  });
});

describe("leerImagenesProductos", () => {
  it("mapa SellerSku → MainImage https; ignora los demás", () => {
    const m = leerImagenesProductos({ Products: { Product: [{ SellerSku: "A", MainImage: "https://i/a.jpg" }, { SellerSku: "B", MainImage: "http://i/b.jpg" }, { SellerSku: "C" }] } });
    expect([...m]).toEqual([["A", "https://i/a.jpg"]]);
  });
});
