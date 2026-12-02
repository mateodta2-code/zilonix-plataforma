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

  const pagina = (n: number, filas: number) => ({ Products: { Product: Array.from({ length: filas }, (_, i) => producto({ SellerSku: `P${n}-${i}` })) } });
  const paginaLlena = (n: number) => pagina(n, LIMITE_POR_PAGINA);
  const VACIA = { Products: {} };
  const offsets = () => llamadas.map((l) => (l.parametros as Record<string, string>).Offset);

  it("solo llama GetProducts, con GET (sin cuerpoXml), y pagina con Offset", async () => {
    paginas.respuestas = [paginaLlena(0), { Products: { Product: [producto()] } }, VACIA];
    const r = await importarListados("empresa-1", "cuenta-1");
    expect(llamadas.map((l) => l.action)).toEqual(["GetProducts", "GetProducts", "GetProducts"]);
    for (const l of llamadas) {
      expect(l.cuerpoXml).toBeUndefined();
      expect(l.version).toBe("1.0");
      expect(["ProductUpdate", "UpdateStock", "ProductCreate", "ProductRemove", "Image", "FeedCancel"]).not.toContain(l.action);
    }
    expect(offsets()).toEqual(["0", String(LIMITE_POR_PAGINA), String(LIMITE_POR_PAGINA + 1)]);
    expect((llamadas[0].parametros as Record<string, string>).Filter).toBe("all");
    expect(r).toMatchObject({ vistos: LIMITE_POR_PAGINA + 1, paginas: 3, truncada: false });
    // Corrida completa: sí marca no vigentes.
    expect(escrituras.updates).toBe(1);
  });

  it("página parcial seguida de página vacía: corrida completa y desactiva", async () => {
    paginas.respuestas = [pagina(0, 30), VACIA];
    const r = await importarListados("empresa-1", "cuenta-1");
    expect(offsets()).toEqual(["0", "30"]);
    expect(r).toMatchObject({ vistos: 30, paginas: 2, truncada: false });
    expect(escrituras.updates).toBe(1);
  });

  it("página parcial seguida de otra con filas: sigue paginando (Falabella limita la página)", async () => {
    paginas.respuestas = [pagina(0, 50), pagina(1, 50), pagina(2, 10), VACIA];
    const r = await importarListados("empresa-1", "cuenta-1");
    expect(offsets()).toEqual(["0", "50", "100", "110"]);
    expect(r).toMatchObject({ vistos: 110, paginas: 4, truncada: false });
    expect(escrituras.inserts).toBe(3);
    expect(escrituras.updates).toBe(1);
  });

  it("página repetida (Falabella ignora Offset): queda truncada y no desactiva a nadie", async () => {
    paginas.respuestas = [paginaLlena(0), paginaLlena(0), paginaLlena(0)];
    const r = await importarListados("empresa-1", "cuenta-1");
    expect(r).toMatchObject({ vistos: LIMITE_POR_PAGINA, paginas: 2, truncada: true, desactivados: 0 });
    expect(escrituras.inserts).toBe(1);
    expect(escrituras.updates).toBe(0);
  });

  it("al llegar al tope de páginas queda truncada y no desactiva a nadie", async () => {
    paginas.respuestas = Array.from({ length: TOPE_PAGINAS + 5 }, (_, i) => paginaLlena(i));
    const r = await importarListados("empresa-1", "cuenta-1");
    expect(r.truncada).toBe(true);
    expect(r.paginas).toBe(TOPE_PAGINAS);
    expect(escrituras.updates).toBe(0);
  });
});
