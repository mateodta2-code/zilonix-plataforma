import { afterEach, describe, expect, it, vi } from "vitest";

// Solo la lectura de ML y el parser: la persistencia se prueba contra
// Postgres real en db/rls-publicaciones-variaciones.test.ts.
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));

import { LimiteMercadoLibreError } from "./cliente";
import { itemSkuDesdeCuerpoMl, leerSkusPublicacionesMl, mensajeActualizarSku } from "./sku-publicacion";

const sellerSku = (valor: string) => ({ id: "SELLER_SKU", value_name: valor });

describe("itemSkuDesdeCuerpoMl (issue #128)", () => {
  it("SELLER_SKU manda sobre seller_custom_field, normalizado", () => {
    const item = itemSkuDesdeCuerpoMl({ id: "MCO1", title: "T", price: 10, available_quantity: 2, seller_custom_field: "otro", attributes: [sellerSku(" ful-1 ")] });
    expect(item?.skuMl).toBe("FUL-1");
    expect(item?.variaciones).toEqual([]);
  });

  it("sin SELLER_SKU usa seller_custom_field; sin ninguno, null", () => {
    expect(itemSkuDesdeCuerpoMl({ id: "MCO1", seller_custom_field: "abc" })?.skuMl).toBe("ABC");
    expect(itemSkuDesdeCuerpoMl({ id: "MCO1", seller_custom_field: "  " })?.skuMl).toBeNull();
  });

  it("variaciones con el mismo SKU: sku_ml es ese", () => {
    const item = itemSkuDesdeCuerpoMl({
      id: "MCO1",
      attributes: [sellerSku("PADRE")],
      variations: [
        { id: 1, attributes: [sellerSku("rojo")] },
        { id: 2, seller_custom_field: "ROJO" },
      ],
    });
    expect(item?.skuMl).toBe("ROJO");
    expect(item?.variaciones).toEqual([
      { variationIdExterno: "1", sku: "ROJO" },
      { variationIdExterno: "2", sku: "ROJO" },
    ]);
  });

  it("variaciones con SKUs distintos: sku_ml null, pero las filas se guardan", () => {
    const item = itemSkuDesdeCuerpoMl({ id: "MCO1", variations: [{ id: 1, attributes: [sellerSku("ROJO")] }, { id: 2, attributes: [sellerSku("AZUL")] }] });
    expect(item?.skuMl).toBeNull();
    expect(item?.variaciones.map((v) => v.sku)).toEqual(["ROJO", "AZUL"]);
  });

  it("ninguna variación con SKU: cae al del ítem; mezcla con y sin: null", () => {
    expect(itemSkuDesdeCuerpoMl({ id: "MCO1", attributes: [sellerSku("PADRE")], variations: [{ id: 1 }] })?.skuMl).toBe("PADRE");
    expect(itemSkuDesdeCuerpoMl({ id: "MCO1", attributes: [sellerSku("PADRE")], variations: [{ id: 1, seller_custom_field: "A" }, { id: 2 }] })?.skuMl).toBeNull();
  });

  it("sin id no es un ítem; ids de variación repetidos se guardan una vez", () => {
    expect(itemSkuDesdeCuerpoMl({ title: "x" })).toBeNull();
    expect(itemSkuDesdeCuerpoMl({ id: "MCO1", variations: [{ id: 1 }, { id: 1 }] })?.variaciones).toHaveLength(1);
  });
});

const respuesta = (status: number, data: unknown) =>
  ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => data, text: async () => JSON.stringify(data) }) as Response;

describe("leerSkusPublicacionesMl (issue #128)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const sinEspera = async () => {};

  it("pide el multiget con include_attributes=all y lee las variaciones", async () => {
    const fetchMock = vi.fn(async (_url: string) => respuesta(200, [{ code: 200, body: { id: "MCO1", variations: [{ id: 5, attributes: [sellerSku("V1")] }] } }]));
    vi.stubGlobal("fetch", fetchMock);
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    expect(String(fetchMock.mock.calls[0][0])).toContain("include_attributes=all");
    expect(String(fetchMock.mock.calls[0][0])).toContain("attributes=id,title,price,available_quantity,seller_custom_field,attributes,variations");
    expect(r.items.get("MCO1")?.skuMl).toBe("V1");
  });

  it("400 en el lote: repite sin include_attributes y pide solo el ítem con variaciones sin SKU", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes("/items?ids=") && url.includes("include_attributes")) return respuesta(400, { message: "bad" });
        if (url.includes("/items?ids=")) return respuesta(200, [{ code: 200, body: { id: "MCO1", variations: [{ id: 5 }] } }, { code: 200, body: { id: "MCO2", attributes: [sellerSku("S2")] } }]);
        if (url.includes("/items/MCO1")) return respuesta(200, { id: "MCO1", variations: [{ id: 5, attributes: [sellerSku("V5")] }] });
        throw new Error(`fetch no esperado: ${url}`);
      })
    );
    const r = await leerSkusPublicacionesMl("tok", ["MCO1", "MCO2"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.variaciones).toEqual([{ variationIdExterno: "5", sku: "V5" }]);
    expect(r.items.get("MCO2")?.skuMl).toBe("S2");
    expect(urls.filter((u) => u.includes("/items/MCO1"))[0]).toContain("include_attributes=all");
    expect(urls.some((u) => u.includes("/items/MCO2"))).toBe(false);
  });

  it("403 en el lote: uno por uno; el que sigue en 403 queda con mp_403", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/items?ids=")) return respuesta(403, { code: "forbidden" });
        if (url.includes("/items/MCO1")) return respuesta(200, { id: "MCO1", attributes: [sellerSku("A")] });
        return respuesta(403, { code: "forbidden" });
      })
    );
    const r = await leerSkusPublicacionesMl("tok", ["MCO1", "MCO2"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.skuMl).toBe("A");
    expect(r.errores.get("MCO2")).toBe("mp_403");
  });

  it("429 se reintenta y, agotado, se propaga para cortar la corrida", async () => {
    let llamadas = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        llamadas += 1;
        return respuesta(429, {});
      })
    );
    await expect(leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera })).rejects.toBeInstanceOf(LimiteMercadoLibreError);
    expect(llamadas).toBe(5);
  });

  it("ids con formato inválido nunca llegan a ML", async () => {
    const fetchMock = vi.fn(async () => respuesta(200, []));
    vi.stubGlobal("fetch", fetchMock);
    const r = await leerSkusPublicacionesMl("tok", ["../x", "mco1"], { esperar: sinEspera });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.items.size).toBe(0);
  });
});

describe("mensajeActualizarSku", () => {
  it("ok, quedan N, corte por 401/429 y lecturas fallidas", () => {
    expect(mensajeActualizarSku({ revisadas: 3, actualizadas: 3, conError: 0, cortada: null, pendientes: 0 })).toEqual({ clave: "ok", texto: "SKU leído en 3 de 3." });
    expect(mensajeActualizarSku({ revisadas: 500, actualizadas: 498, conError: 2, cortada: null, pendientes: 1200 }).texto).toBe(
      "SKU leído en 498 de 500. Quedan 1200: vuelve a pulsar para seguir."
    );
    expect(mensajeActualizarSku({ revisadas: 3, actualizadas: 1, conError: 2, cortada: "401", pendientes: 2 }).texto).toContain("reconectarse");
    expect(mensajeActualizarSku({ revisadas: 3, actualizadas: 1, conError: 2, cortada: "429", pendientes: 2 }).clave).toBe("error");
    expect(mensajeActualizarSku({ revisadas: 3, actualizadas: 1, conError: 2, cortada: null, pendientes: 0 }).texto).toContain("2 no se pudieron leer");
    expect(mensajeActualizarSku({ revisadas: 0, actualizadas: 0, conError: 0, cortada: null, pendientes: 0 }).texto).toContain("No hay publicaciones");
  });
});
