import { describe, expect, it } from "vitest";
import { leerListado, leerListadoDesdeJson, precioDeProducto } from "./falabella.js";

// Fixture mínimo con la forma de props.pageProps.results (sin datos de personas).
const datos = {
  props: {
    pageProps: {
      results: [
        {
          productId: "1",
          displayName: "Reloj Casio Vintage",
          url: "https://www.falabella.com.co/falabella-co/product/1/reloj",
          brand: "CASIO",
          prices: [{ type: "normalPrice", price: ["399.900"] }, { type: "internetPrice", price: ["299.900"] }],
          totalReviews: 12,
          rating: "4.5",
          sellerName: "Falabella",
          isBestSeller: true,
          isSponsored: false,
          mediaUrls: ["https://media.falabella.com/foto1.jpg"],
        },
        { productId: "2", displayName: "Sin precio", prices: [] },
        { productId: "3", displayName: "Reloj B", prices: [{ price: 150000 }], isSponsored: true, sellerName: "Tienda X", url: "https://x.co/p", rating: 0 },
      ],
    },
  },
};

describe("lector de Falabella", () => {
  it("lee precio más bajo, calificación, vendedor e insignias; nunca inventa vendidos", () => {
    const { productos } = leerListadoDesdeJson(datos);
    expect(productos).toHaveLength(2);
    expect(productos[0]).toMatchObject({ titulo: "Reloj Casio Vintage", precio: 299900, vendidos: null, calificacion: 4.5, numeroOpiniones: 12, foto: "https://media.falabella.com/foto1.jpg" });
    expect(productos[0].vendedor).toBe("Falabella · Más vendido");
    expect(productos[1]).toMatchObject({ precio: 150000, calificacion: null, vendedor: "Tienda X · Patrocinado", esPatrocinado: true });
  });
  it("JSON raro o sin results -> lista vacía", () => {
    expect(leerListadoDesdeJson(null).productos).toEqual([]);
    expect(leerListadoDesdeJson({ props: {} }).productos).toEqual([]);
    expect(precioDeProducto(undefined)).toBeNull();
  });
  it("leerListado lee el script __NEXT_DATA__ del documento", () => {
    const doc = { getElementById: (id: string) => (id === "__NEXT_DATA__" ? { textContent: JSON.stringify(datos) } : null) };
    expect(leerListado(doc).productos).toHaveLength(2);
    expect(leerListado({ getElementById: () => ({ textContent: "{no json" }) }).productos).toEqual([]);
  });
});
