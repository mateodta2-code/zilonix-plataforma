import { afterEach, describe, expect, it, vi } from "vitest";

// Sin base: estas pruebas solo leen de ML (fetch simulado).
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));
vi.mock("@/db", () => ({ db: {} }));

import { describirErrorImportacion, resumirCuerpoErrorMl, traerPublicacionesReales } from "./importacion";

const ok = (data: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => data }) as Response;
const fallo = (status: number, cuerpo: unknown) =>
  ({ ok: false, status, headers: new Headers(), json: async () => cuerpo, text: async () => JSON.stringify(cuerpo) }) as Response;
const item = (id: string) => ({ id, title: `T ${id}`, price: 1, available_quantity: 1 });

// Issue #561 — fetch simulado, sin base de datos.
describe("publicaciones: errores de ML (issue #561)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const listar = (url: string) => (url.includes("/items/search") ? ok({ results: ["MCO1", "MCO2"] }) : null);

  it("lote 200: lee todo sin omitidas", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => listar(url) ?? ok([{ code: 200, body: item("MCO1") }, { code: 200, body: item("MCO2") }])));
    const r = await traerPublicacionesReales("tok", "1");
    expect(r.publicaciones).toHaveLength(2);
    expect(r.omitidas).toBe(0);
  });

  it("lote 403: reintenta ítem por ítem y sigue", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/items/search")) return listar(url)!;
        if (url.includes("/items?ids=")) return fallo(403, { code: "forbidden", message: "sin acceso", cause: [] });
        if (url.includes("/items/MCO1")) return ok(item("MCO1"));
        return fallo(403, { error: "forbidden", message: "bloqueado" });
      })
    );
    const r = await traerPublicacionesReales("tok", "1");
    expect(r.publicaciones.map((p) => p.id)).toEqual(["MCO1"]);
    expect(r.omitidas).toBe(1);
    // Issue #128 — la lectura va por lib/ml/cliente.ts: el motivo es el
    // código corto del 403, nunca el cuerpo de ML.
    expect(r.motivos[0]).toContain("status=403");
  });

  it("todos 403: no lanza, todas omitidas", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => listar(url) ?? fallo(403, { message: "no" })));
    const r = await traerPublicacionesReales("tok", "1");
    expect(r.publicaciones).toHaveLength(0);
    expect(r.omitidas).toBe(2);
    // Por el 403 real, no por «id inválido».
    expect(r.motivos).toEqual(["status=403 (sin permiso para leer la publicación) (x2)"]);
  });

  it("429 agotado en el multiget: no tumba la importación, las restantes quedan omitidas", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => listar(url) ?? fallo(429, {})));
    const r = await traerPublicacionesReales("tok", "1", { esperar: async () => {} });
    expect(r.publicaciones).toHaveLength(0);
    expect(r.omitidas).toBe(2);
    expect(r.motivos[0]).toContain("status=429");
  });

  it("401 en el multiget: las restantes quedan omitidas con status=401", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => listar(url) ?? fallo(401, {})));
    const r = await traerPublicacionesReales("tok", "1");
    expect(r.omitidas).toBe(2);
    expect(r.motivos[0]).toContain("status=401");
  });

  it("filas con code distinto de 200 en el multiget se cuentan", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => listar(url) ?? ok([{ code: 200, body: item("MCO1") }, { code: 404, body: { message: "no existe" } }])));
    const r = await traerPublicacionesReales("tok", "1");
    expect(r.omitidas).toBe(1);
  });

  it("el resumen del error no incluye tokens", () => {
    const t = resumirCuerpoErrorMl(403, { code: "forbidden", message: "Bearer APP_USR-123-abc rechazado", cause: ["access_token=xyz"] });
    expect(t).not.toMatch(/APP_USR|xyz/);
    expect(t).toContain("status=403");
  });

  it("describe el 403 en español con pista y distingue avisos", () => {
    const d = describirErrorImportacion("Mercado Libre respondió 403 al traer pedidos. [status=403]");
    expect(d.mensaje).toContain("negó el acceso (403)");
    expect(d.pista).toContain("DevCenter");
    expect(describirErrorImportacion("AVISO: 2 publicaciones no se pudieron leer").esAviso).toBe(true);
  });
});
