import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./conexion", () => ({
  obtenerConexionIAConClavePorId: vi.fn(async () => ({ id: "c1", proveedor: "openai", modelo: "gpt-5-mini", baseUrl: null, apiKey: "clave-secreta" })),
}));

import { ERRORES_PROBAR_IA, probarConexionIA } from "./probarConexion";

const respuesta = (status: number, data: unknown = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("probarConexionIA", () => {
  it("un 400 del proveedor dice que revise el modelo (antes caía en «No se pudo probar la conexión»)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(400, { error: { message: "Unsupported parameter: clave-secreta" } })));
    const r = await probarConexionIA("empresa", "c1");
    expect(r).toEqual({ ok: false, error: ERRORES_PROBAR_IA.solicitud });
    expect(JSON.stringify(r)).not.toContain("clave-secreta");
  });

  it("gpt-5-mini responde bien: «Conexión correcta» y la llamada usa max_completion_tokens", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => respuesta(200, { choices: [{ message: { content: "ok" } }] }));
    vi.stubGlobal("fetch", f);
    expect(await probarConexionIA("empresa", "c1")).toEqual({ ok: true });
    const cuerpo = JSON.parse(f.mock.calls[0]![1]!.body as string);
    expect(cuerpo).not.toHaveProperty("max_tokens");
    expect(cuerpo.max_completion_tokens).toBeGreaterThan(16);
  });

  it("401 → llave, 404 → modelo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(401)));
    expect(await probarConexionIA("empresa", "c1")).toEqual({ ok: false, error: ERRORES_PROBAR_IA.llave });
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(404)));
    expect(await probarConexionIA("empresa", "c1")).toEqual({ ok: false, error: ERRORES_PROBAR_IA.modelo });
  });

  it("429 y 402 dicen que falta cuota o saldo (Gemini 3.8 de Mateo, 30-nov, caía en el genérico)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(429, { error: { status: "RESOURCE_EXHAUSTED" } })));
    expect(await probarConexionIA("empresa", "c1")).toEqual({ ok: false, error: ERRORES_PROBAR_IA.cuota });
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(402)));
    expect(await probarConexionIA("empresa", "c1")).toEqual({ ok: false, error: ERRORES_PROBAR_IA.cuota });
  });

  it("5xx dice que el proveedor está saturado", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(503)));
    expect(await probarConexionIA("empresa", "c1")).toEqual({ ok: false, error: ERRORES_PROBAR_IA.saturado });
  });

  it("el log guarda proveedor, modelo y estado, nunca la llave", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(429)));
    await probarConexionIA("empresa", "c1");
    const linea = aviso.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(linea).toContain("proveedor=openai");
    expect(linea).toContain("modelo=gpt-5-mini");
    expect(linea).toContain("estado=429");
    expect(linea).not.toContain("clave-secreta");
    aviso.mockRestore();
  });
});
