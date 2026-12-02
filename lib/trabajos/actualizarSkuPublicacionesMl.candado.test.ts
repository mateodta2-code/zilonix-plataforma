import { describe, expect, it, vi } from "vitest";

// Issue #828 — el candado en memoria por empresa, sin Postgres: la primera
// corrida queda colgada en la consulta de cuentas y la segunda se rechaza.
let soltar: (() => void) | null = null;
vi.mock("@/db/empresa-context", () => ({
  dbComoEmpresa: vi.fn(
    () =>
      new Promise((resolve) => {
        soltar = () => resolve([]);
      })
  ),
}));
vi.mock("@/lib/ml/cuentas", () => ({ obtenerAccessTokenVigente: vi.fn() }));
vi.mock("@/lib/ml/sku-publicacion", async (original) => ({
  ...(await original<typeof import("@/lib/ml/sku-publicacion")>()),
  contarSkuSinLeer: vi.fn(async () => 0),
}));

import { actualizarSkuPublicacionesEmpresa, CorridaSkuEnCursoError } from "./actualizarSkuPublicacionesMl";

describe("actualizarSkuPublicacionesEmpresa — candado por empresa", () => {
  it("rechaza una segunda corrida simultánea de la misma empresa y la libera al terminar", async () => {
    const primera = actualizarSkuPublicacionesEmpresa("empresa-a");
    await expect(actualizarSkuPublicacionesEmpresa("empresa-a")).rejects.toBeInstanceOf(CorridaSkuEnCursoError);
    soltar!();
    await expect(primera).resolves.toMatchObject({ revisadas: 0, errores: {} });
    // Liberado: otra corrida ya no choca con el candado.
    const segunda = actualizarSkuPublicacionesEmpresa("empresa-a");
    soltar!();
    await expect(segunda).resolves.toMatchObject({ revisadas: 0 });
  });
});
