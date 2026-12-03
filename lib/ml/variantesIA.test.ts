import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConexionIAConClave } from "@/lib/ia/tipos";

const llamarIA = vi.fn();
vi.mock("@/lib/ia/proveedores", () => ({ llamarIA: (...a: unknown[]) => llamarIA(...a) }));
vi.mock("@/lib/publicaciones/freno", () => ({ conCupoDeTexto: (_e: string, t: () => Promise<unknown>) => t() }));

import { generarVariantesIA, generarVariantesPlataforma } from "./variantesIA";

const conexion = { proveedor: "anthropic", apiKey: "llave-de-prueba" } as unknown as ConexionIAConClave;

beforeEach(() => {
  llamarIA.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("variantesIA con la IA de la empresa", () => {
  it("con IA conectada usa esa conexión y devuelve las variantes", async () => {
    llamarIA.mockResolvedValue('["a b","c d","e f","g h"]');
    const r = await generarVariantesIA("camion", "emp-1", conexion);
    expect(llamarIA.mock.calls[0][0]).toBe(conexion);
    expect(r).toEqual({ variantes: ["a b", "c d", "e f", "g h"], iaDisponible: true, sinConexion: false });
  });

  it("sin IA conectada no llama a nadie y lo indica", async () => {
    const r = await generarVariantesIA("camion", "emp-1", null);
    expect(llamarIA).not.toHaveBeenCalled();
    expect(r).toEqual({ variantes: [], iaDisponible: false, sinConexion: true });
    const p = await generarVariantesPlataforma("camion", "amazon", "emp-1", null);
    expect(p).toEqual({ variantes: ["camion"], iaDisponible: false, sinConexion: true });
  });

  it("si la IA falla no lanza y no registra prompt ni llave", async () => {
    llamarIA.mockRejectedValue(new Error("La IA respondió con error (429) llave-de-prueba"));
    const r = await generarVariantesPlataforma("camion", "temu", "emp-1", conexion);
    expect(r).toEqual({ variantes: ["camion"], iaDisponible: false, sinConexion: false });
    const logs = JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls);
    expect(logs).toContain("HTTP 429");
    expect(logs).not.toContain("camion");
  });
});
