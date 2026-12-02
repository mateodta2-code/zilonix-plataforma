import { beforeEach, describe, expect, it, vi } from "vitest";

// Sin base ni Falabella: se simulan las credenciales, el cliente y la base.
const llamadas = vi.hoisted(() => [] as Record<string, unknown>[]);
const paginas = vi.hoisted(() => ({ respuestas: [] as unknown[] }));
const escrituras = vi.hoisted(() => ({ inserts: 0, updates: 0 }));

vi.mock("@/lib/falabella/cliente", () => ({
  llamarFalabella: async (op: Record<string, unknown>) => {
    llamadas.push(op);
    return paginas.respuestas.shift() ?? { Products: {} };
  },
}));
vi.mock("@/lib/falabella/cuentas", () => ({
  obtenerCredenciales: async () => ({ userId: "u", apiKey: "k", sellerId: "SC1" }),
}));
vi.mock("@/db/empresa-context", () => ({
  dbComoEmpresa: async (_e: string, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      insert: () => ({
        values: () => ({
          onConflictDoUpdate: async () => {
            escrituras.inserts += 1;
          },
        }),
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => {
              escrituras.updates += 1;
              return [];
            },
          }),
        }),
      }),
    }),
}));

import { importarListados, leerListados, LIMITE_POR_PAGINA, TOPE_PAGINAS } from "./listados";

const producto = (extra: Record<string, unknown> = {}) => ({
  SellerSku: "FULKit6027fulfy",
  Name: "Pistola láser",
  QCStatus: "approved",
  Url: "https://www.falabella.com.co/p/1",
  MainImage: "https://img.falabella.com/1.jpg",
  BusinessUnits: { BusinessUnit: { OperatorCode: "faco", Status: "active", IsPublished: 1, Stock: "4", Price: "120000", SalePrice: "99000" } },
  ...extra,
});

describe("leerListados", () => {
  it("acepta Product como objeto suelto o como lista", () => {
    const suelto = leerListados({ Products: { Product: producto() } });
    const lista = leerListados({ Products: { Product: [producto(), producto({ SellerSku: "OTRO" })] } });
    expect(suelto).toHaveLength(1);
    expect(suelto[0]).toMatchObject({ skuVendedor: "FULKit6027fulfy", estadoVenta: "active", publicado: true, stock: 4, precio: 120000, precioOferta: 99000 });
    expect(lista.map((l) => l.skuVendedor)).toEqual(["FULKit6027fulfy", "OTRO"]);
  });

  it("sin BusinessUnits deja stock, precio y estado en null/desconocido", () => {
    const [l] = leerListados({ Products: { Product: producto({ BusinessUnits: undefined }) } });
    expect(l).toMatchObject({ stock: null, precio: null, publicado: null, estadoVenta: "desconocido" });
  });

  it("toma la unidad faco aunque no sea la primera; si no hay faco, la primera", () => {
    const unidades = [
      { OperatorCode: "facl", Status: "inactive", Stock: 9 },
      { OperatorCode: "FACO", Status: "active", Stock: 2 },
    ];
    const [conFaco] = leerListados({ Products: { Product: producto({ BusinessUnits: { BusinessUnit: unidades } }) } });
    expect(conFaco).toMatchObject({ stock: 2, estadoVenta: "active" });
    const [sinFaco] = leerListados({ Products: { Product: producto({ BusinessUnits: { BusinessUnit: [unidades[0]] } }) } });
    expect(sinFaco).toMatchObject({ stock: 9, estadoVenta: "inactive" });
  });

  it("respeta el SKU con mayúsculas y minúsculas tal cual", () => {
    const [l] = leerListados({ Products: { Product: producto({ SellerSku: "  FULKit6027fulfy " }) } });
    expect(l.skuVendedor).toBe("FULKit6027fulfy");
  });

  it("descarta imagen y url que no son https", () => {
    const [l] = leerListados({ Products: { Product: producto({ MainImage: "http://img/1.jpg", Url: "javascript:alert(1)" }) } });
    expect(l.imagenUrl).toBeNull();
    expect(l.url).toBeNull();
  });

  it("una forma inesperada devuelve lista vacía", () => {
    expect(leerListados(null)).toEqual([]);
    expect(leerListados("texto")).toEqual([]);
    expect(leerListados({ Products: "x" })).toEqual([]);
    expect(leerListados({ Products: { Product: [1, "a", null, { Name: "sin sku" }] } })).toEqual([]);
  });
});

describe("importarListados", () => {
  beforeEach(() => {
    llamadas.length = 0;
    paginas.respuestas = [];
    escrituras.inserts = 0;
    escrituras.updates = 0;
  });

  const paginaLlena = (n: number) => ({ Products: { Product: Array.from({ length: LIMITE_POR_PAGINA }, (_, i) => producto({ SellerSku: `P${n}-${i}` })) } });

  it("solo llama GetProducts, con GET (sin cuerpoXml), y pagina con Offset", async () => {
    paginas.respuestas = [paginaLlena(0), { Products: { Product: [producto()] } }];
    const r = await importarListados("empresa-1", "cuenta-1");
    expect(llamadas.map((l) => l.action)).toEqual(["GetProducts", "GetProducts"]);
    for (const l of llamadas) {
      expect(l.cuerpoXml).toBeUndefined();
      expect(l.version).toBe("1.0");
      expect(["ProductUpdate", "UpdateStock", "ProductCreate", "ProductRemove", "Image", "FeedCancel"]).not.toContain(l.action);
    }
    expect(llamadas.map((l) => (l.parametros as Record<string, string>).Offset)).toEqual(["0", String(LIMITE_POR_PAGINA)]);
    expect((llamadas[0].parametros as Record<string, string>).Filter).toBe("all");
    expect(r).toMatchObject({ vistos: LIMITE_POR_PAGINA + 1, paginas: 2, truncada: false });
    // Corrida completa: sí marca no vigentes.
    expect(escrituras.updates).toBe(1);
  });

  it("al llegar al tope de páginas queda truncada y no desactiva a nadie", async () => {
    paginas.respuestas = Array.from({ length: TOPE_PAGINAS + 5 }, (_, i) => paginaLlena(i));
    const r = await importarListados("empresa-1", "cuenta-1");
    expect(r.truncada).toBe(true);
    expect(r.paginas).toBe(TOPE_PAGINAS);
    expect(escrituras.updates).toBe(0);
  });
});
