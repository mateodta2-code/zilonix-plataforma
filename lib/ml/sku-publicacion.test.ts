import { afterEach, describe, expect, it, vi } from "vitest";

// Solo la lectura de ML y el parser: la persistencia se prueba contra
// Postgres real en db/rls-publicaciones-variaciones.test.ts.
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));

import { filaItemsBulkMl, LimiteMercadoLibreError, leerItemsBulkMl } from "./cliente";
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

  it("pide /items/bulk con campos body.* e include_attributes=all y lee las variaciones", async () => {
    const fetchMock = vi.fn(async (_url: string) => respuesta(200, [{ status_code: 200, id: "MCO1", body: { id: "MCO1", variations: [{ id: 5, attributes: [sellerSku("V1")] }] } }]));
    vi.stubGlobal("fetch", fetchMock);
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/items/bulk?ids=MCO1");
    expect(url).not.toContain("/items?ids=");
    expect(url).toContain("include_attributes=all");
    expect(url).toContain("attributes=id,status_code,body.id,body.title,body.price,body.available_quantity,body.seller_custom_field,body.attributes,body.variations");
    expect(r.items.get("MCO1")?.skuMl).toBe("V1");
  });

  it("400 en el lote: repite sin include_attributes y pide solo el ítem con variaciones sin SKU", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes("/items/bulk") && url.includes("include_attributes")) return respuesta(400, { message: "bad" });
        if (url.includes("/items/bulk")) return respuesta(200, [{ code: 200, body: { id: "MCO1", variations: [{ id: 5 }] } }, { code: 200, body: { id: "MCO2", attributes: [sellerSku("S2")] } }]);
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
        if (url.includes("/items/bulk")) return respuesta(403, { code: "forbidden" });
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

  it("bulk 200 con varias filas: lee todas; acepta `code` del formato viejo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respuesta(200, [
          { status_code: 200, id: "MCO1", body: { id: "MCO1", seller_custom_field: "a1" } },
          { code: 200, body: { id: "MCO2", attributes: [sellerSku("B2")] } },
        ])
      )
    );
    const r = await leerSkusPublicacionesMl("tok", ["MCO1", "MCO2"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.skuMl).toBe("A1");
    expect(r.items.get("MCO2")?.skuMl).toBe("B2");
    expect(r.errores.size).toBe(0);
  });

  it("fila con status_code 404: queda con mp_404 y no frena a las demás", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respuesta(200, [
          { status_code: 404, id: "MCO1", body: { message: "Item not found" } },
          { status_code: 200, id: "MCO2", body: { id: "MCO2", seller_custom_field: "S2" } },
        ])
      )
    );
    const r = await leerSkusPublicacionesMl("tok", ["MCO1", "MCO2"], { esperar: sinEspera });
    expect(r.errores.get("MCO1")).toBe("mp_404");
    expect(r.items.get("MCO2")?.skuMl).toBe("S2");
  });

  it("bulk 403 y cada ítem suelto en 404: mp_404, con log de status sin token ni cuerpo", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/items/bulk")) return respuesta(403, { code: "forbidden", message: "secreto-del-cuerpo" });
        return respuesta(404, { code: "item.not_found", message: "detalle largo con datos", access_token: "APP_USR-filtrado" });
      })
    );
    const r = await leerSkusPublicacionesMl("tok-secreto", ["MCO1"], { esperar: sinEspera });
    expect(r.errores.get("MCO1")).toBe("mp_404");
    const logs = warn.mock.calls.map((c) => c.join(" ")).join(" | ");
    expect(logs).toContain("404 item.not_found");
    expect(logs).not.toContain("tok-secreto");
    expect(logs).not.toContain("APP_USR");
    expect(logs).not.toContain("detalle largo");
    expect(logs).not.toContain("secreto-del-cuerpo");
    warn.mockRestore();
  });

  it("ítem con variaciones de SKU distinto: sku_ml null y filas guardadas", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respuesta(200, [{ status_code: 200, id: "MCO1", body: { id: "MCO1", variations: [{ id: 1, attributes: [sellerSku("ROJO")] }, { id: 2, attributes: [sellerSku("AZUL")] }] } }])
      )
    );
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.skuMl).toBeNull();
    expect(r.items.get("MCO1")?.variaciones.map((v) => v.sku)).toEqual(["ROJO", "AZUL"]);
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
    expect(mensajeActualizarSku({ revisadas: 500, actualizadas: 498, conError: 2, cortada: null, pendientes: 1200, errores: { mp_404: 2 } })).toEqual({
      clave: "ok",
      texto: "SKU leído en 498 de 500; 2 con error (Mercado Libre no encontró la publicación (404)). Quedan 1200: vuelve a pulsar para seguir.",
    });
    expect(mensajeActualizarSku({ revisadas: 3, actualizadas: 1, conError: 2, cortada: "401", pendientes: 2 }).texto).toContain("reconectarse");
    expect(mensajeActualizarSku({ revisadas: 3, actualizadas: 1, conError: 2, cortada: "429", pendientes: 2 }).clave).toBe("error");
    expect(mensajeActualizarSku({ revisadas: 3, actualizadas: 1, conError: 2, cortada: null, pendientes: 0 })).toMatchObject({ clave: "error", texto: expect.stringContaining("2 con error") });
    expect(mensajeActualizarSku({ revisadas: 0, actualizadas: 0, conError: 0, cortada: null, pendientes: 0 }).texto).toContain("No hay publicaciones");
  });
});

describe("mensajeActualizarSku — todo falló (issue #828)", () => {
  it("0 actualizadas con error: rojo y con el motivo dominante, aunque queden pendientes", () => {
    const m = mensajeActualizarSku({ revisadas: 500, actualizadas: 0, conError: 500, cortada: null, pendientes: 1298, errores: { mp_403: 480, mp_404: 20 } });
    expect(m.clave).toBe("error");
    expect(m.texto).toContain("Mercado Libre negó el acceso (403)");
    expect(m.texto).toContain("500 con error");
    expect(m.texto).not.toContain("vuelve a pulsar");
  });
});

describe("leerItemsBulkMl (issue #828)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("un id inválido o más de 20 ids nunca llegan a ML", async () => {
    const fetchMock = vi.fn(async () => respuesta(200, []));
    vi.stubGlobal("fetch", fetchMock);
    await expect(leerItemsBulkMl(["MCO1", "../x"], "tok", ["id"])).rejects.toThrow("no se llamó");
    await expect(leerItemsBulkMl(Array.from({ length: 21 }, (_, i) => `MCO${i}`), "tok", ["id"])).rejects.toThrow("no se llamó");
    await expect(leerItemsBulkMl(["MCO1"], "tok", ["id,otro"])).rejects.toThrow("no se llamó");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// Issue #828 — en JCR /items/bulk contestó 2xx y las 254 filas quedaron
// «sin_status» → mp_http. Formatos que ahora se aceptan, y respaldo uno a uno.
describe("leerSkusPublicacionesMl — formatos de /items/bulk (issue #828)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const sinEspera = async () => {};
  const soloBulk = (data: unknown) => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/items/bulk")) return respuesta(200, data);
      throw new Error("no debía pedir ítem suelto");
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("pide los campos del sobre sin prefijo y nunca body.status_code", async () => {
    const fetchMock = soloBulk([{ status_code: 200, id: "MCO1", body: { id: "MCO1", seller_custom_field: "a" } }]);
    await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toMatch(/attributes=id,status_code,body\.id,/);
    expect(url).not.toContain("body.status_code");
  });

  it("fila con id + body sin status_code: se lee el SKU", async () => {
    soloBulk([{ id: "MCO1", body: { id: "MCO1", attributes: [sellerSku("x1")] } }]);
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.skuMl).toBe("X1");
    expect(r.errores.size).toBe(0);
  });

  it("ítem crudo en la raíz (status «active» no es HTTP): se lee", async () => {
    soloBulk([{ id: "MCO1", title: "T", price: 10, status: "active", attributes: [sellerSku("crudo")] }]);
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.skuMl).toBe("CRUDO");
    expect(r.items.get("MCO1")?.precio).toBe(10);
  });

  it("envoltorio {results:[…]} o {items:[…]}", async () => {
    soloBulk({ results: [{ status_code: 200, id: "MCO1", body: { id: "MCO1", seller_custom_field: "r1" } }] });
    expect((await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera })).items.get("MCO1")?.skuMl).toBe("R1");
    soloBulk({ items: [{ status_code: 200, id: "MCO2", body: { id: "MCO2", seller_custom_field: "i2" } }] });
    expect((await leerSkusPublicacionesMl("tok", ["MCO2"], { esperar: sinEspera })).items.get("MCO2")?.skuMl).toBe("I2");
  });

  it("status_code «200 OK» cuenta como 200", async () => {
    soloBulk([{ status_code: "200 OK", id: "MCO1", body: { id: "MCO1", seller_custom_field: "ok" } }]);
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.skuMl).toBe("OK");
  });

  it("fila 404 sigue en mp_404 y no pisa un 200 del mismo id", async () => {
    soloBulk([
      { status_code: 200, id: "MCO1", body: { id: "MCO1", seller_custom_field: "bien" } },
      { status_code: 404, id: "MCO1", body: { message: "Item not found" } },
      { status_code: "404 Not Found", id: "MCO2", body: { message: "Item not found" } },
    ]);
    const r = await leerSkusPublicacionesMl("tok", ["MCO1", "MCO2"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.skuMl).toBe("BIEN");
    expect(r.errores.has("MCO1")).toBe(false);
    expect(r.errores.get("MCO2")).toBe("mp_404");
  });

  it("lote 200 sin body usable: se pide GET /items/{id} y ese 200 cuenta", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes("/items/bulk")) return respuesta(200, [{ id: "MCO1" }]);
        if (url.includes("/items/MCO1")) return respuesta(200, { id: "MCO1", attributes: [sellerSku("suelto")] });
        throw new Error(`fetch no esperado: ${url}`);
      })
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    expect(r.items.get("MCO1")?.skuMl).toBe("SUELTO");
    expect(r.errores.size).toBe(0);
    expect(urls.find((u) => u.includes("/items/MCO1"))).toContain("include_attributes=all");
  });

  it.each([
    ["sin status_code", { id: "MCO1", body: { id: "MCO1" } }],
    ["con status_code 200 (el sobre no basta)", { status_code: 200, id: "MCO1", body: { id: "MCO1" } }],
  ])("body con solo id, %s: va a GET /items/MCO1 y guarda el SKU de ese 200", async (_caso, fila) => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes("/items/bulk")) return respuesta(200, [fila]);
        if (url.includes("/items/MCO1")) return respuesta(200, { id: "MCO1", attributes: [sellerSku("respaldo")] });
        throw new Error(`fetch no esperado: ${url}`);
      })
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    expect(urls.some((u) => u.includes("/items/MCO1"))).toBe(true);
    expect(r.items.get("MCO1")?.skuMl).toBe("RESPALDO");
    expect(r.errores.size).toBe(0);
  });

  it("body con solo id y respaldo fallido: mp_http, nunca leído con SKU vacío", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.includes("/items/bulk") ? respuesta(200, [{ status_code: 200, id: "MCO1", body: { id: "MCO1" } }]) : respuesta(200, { message: "x" })))
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await leerSkusPublicacionesMl("tok", ["MCO1"], { esperar: sinEspera });
    expect(r.items.has("MCO1")).toBe(false);
    expect(r.errores.get("MCO1")).toBe("mp_http");
  });

  it("todo falla: mp_http y aviso rojo con el motivo; el log solo trae status y claves", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/items/bulk")) return respuesta(200, [{ id: "MCO1", raro: "valor-secreto", access_token: "APP_USR-x", MCO999: 1 }]);
        return respuesta(200, { message: "cuerpo-raro-sin-id" });
      })
    );
    const r = await leerSkusPublicacionesMl("tok-secreto", ["MCO1"], { esperar: sinEspera });
    expect(r.errores.get("MCO1")).toBe("mp_http");
    const m = mensajeActualizarSku({ revisadas: 1, actualizadas: 0, conError: 1, cortada: null, pendientes: 1, errores: { mp_http: 1 } });
    expect(m.clave).toBe("error");
    expect(m.texto).toContain("respuesta inesperada");
    const logs = warn.mock.calls.map((c) => c.join(" ")).join(" | ");
    expect(logs).toContain("sin_status claves=access_token,id,raro");
    for (const prohibido of ["tok-secreto", "APP_USR", "valor-secreto", "MCO1", "MCO999", "cuerpo-raro"]) expect(logs).not.toContain(prohibido);
  });

  it("filaItemsBulkMl: formato clásico intacto y error sin forma de ítem sin status", () => {
    expect(filaItemsBulkMl({ status_code: 200, id: "MCO1", body: { id: "MCO1" } })).toMatchObject({ id: "MCO1", status: 200 });
    expect(filaItemsBulkMl({ id: "MCO1", body: { message: "x" } })).toMatchObject({ id: "MCO1", status: null });
    expect(filaItemsBulkMl({ id: "MCO1", body: { id: "MCO1" } }).status).toBeNull();
    expect(filaItemsBulkMl({ id: "MCO1", body: { id: "MCO1", seller_custom_field: "a" } }).status).toBe(200);
    expect(filaItemsBulkMl({ id: "MCO1", status: "active" }).status).toBeNull();
  });
});
