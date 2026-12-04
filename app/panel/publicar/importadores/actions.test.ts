import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectError extends Error {
  constructor(public url: string) {
    super("NEXT_REDIRECT");
  }
}
const redirect = vi.fn((url: string) => {
  throw new RedirectError(url);
});
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u) }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/empresas", () => ({ listarEmpresasDeUsuario: async () => [{ id: "emp1" }] }));
vi.mock("@/lib/usuarios", () => ({ obtenerOCrearUsuarioActual: async () => ({ id: "u1" }) }));
vi.mock("@/lib/permisos", () => ({ requierePermiso: async () => undefined }));
vi.mock("@/lib/ml/cuentas", () => {
  class CuentaDesconectadaError extends Error {}
  class CandadoDeRenovacionError extends Error {}
  class RenovacionTokenFallidaError extends Error {}
  return {
    CuentaDesconectadaError,
    CandadoDeRenovacionError,
    RenovacionTokenFallidaError,
    listarCuentasConectadas: async () => [
      { id: "c1", nickname: "UNO", cuentaIdExterna: "1", desconectadaTs: null },
      { id: "c2", nickname: "DOS", cuentaIdExterna: "2", desconectadaTs: null },
    ],
  };
});
vi.mock("@/lib/ml/cliente", () => {
  class MlNoAutorizadoError extends Error {}
  class MlSinPermisoAppError extends Error {}
  class LimiteMercadoLibreError extends Error {}
  return { MlNoAutorizadoError, MlSinPermisoAppError, LimiteMercadoLibreError };
});
const buscar = vi.fn();
vi.mock("@/lib/ml/buscar-item-por-sku", () => ({ buscarItemPorSku: (...a: unknown[]) => buscar(...a) }));

import { MlSinPermisoAppError } from "@/lib/ml/cliente";
import { buscarImportacionPorSkuAction, type EstadoImportarSku } from "./actions";

const inicial: EstadoImportarSku = { tipo: "inicial" };
function form(cuentas: string[], sku: string) {
  const f = new FormData();
  cuentas.forEach((c) => f.append("cuentaId", c));
  f.set("sku", sku);
  return f;
}

describe("buscarImportacionPorSkuAction", () => {
  beforeEach(() => {
    buscar.mockReset();
    redirect.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("éxito → redirect con el ítem", async () => {
    buscar.mockResolvedValue({ itemId: "MCO1", titulo: "x", thumbnail: null });
    await expect(buscarImportacionPorSkuAction(inicial, form(["c1"], "ABC"))).rejects.toThrow(RedirectError);
    expect(redirect.mock.calls[0][0]).toContain("importarItemId=MCO1");
  });

  it("no encontrado → estado, sin redirect", async () => {
    buscar.mockResolvedValue(null);
    const r = await buscarImportacionPorSkuAction(inicial, form(["c1"], "ABC"));
    expect(r).toEqual({ tipo: "no_encontrado", sku: "ABC" });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("una cuenta da 403 y otra encuentra → éxito", async () => {
    buscar.mockRejectedValueOnce(new MlSinPermisoAppError("x")).mockResolvedValueOnce({ itemId: "MCO2", titulo: "x", thumbnail: null });
    await expect(buscarImportacionPorSkuAction(inicial, form(["c1", "c2"], "ABC"))).rejects.toThrow(RedirectError);
    expect(redirect.mock.calls[0][0]).toContain("importarCuentaId=c2");
  });

  it("todas fallan → estado error en español, sin texto crudo", async () => {
    buscar.mockRejectedValue(new MlSinPermisoAppError("token=SECRETO"));
    const r = await buscarImportacionPorSkuAction(inicial, form(["c1", "c2"], "ABC"));
    expect(r.tipo).toBe("error");
    if (r.tipo === "error") {
      expect(r.mensaje).toMatch(/no deja a la aplicación buscar por SKU en UNO/);
      expect(r.mensaje).not.toContain("SECRETO");
      expect(r.sku).toBe("ABC");
    }
    expect(redirect).not.toHaveBeenCalled();
  });

  it("error desconocido → mensaje genérico", async () => {
    buscar.mockRejectedValue(new Error("boom"));
    const r = await buscarImportacionPorSkuAction(inicial, form(["c1"], "ABC"));
    expect(r).toMatchObject({ tipo: "error", mensaje: expect.stringMatching(/no respondió/) });
  });

  it("sin cuenta o sin SKU → estado error", async () => {
    expect((await buscarImportacionPorSkuAction(inicial, form([], "ABC"))).tipo).toBe("error");
    expect((await buscarImportacionPorSkuAction(inicial, form(["c1"], "  "))).tipo).toBe("error");
    expect(buscar).not.toHaveBeenCalled();
  });
});
