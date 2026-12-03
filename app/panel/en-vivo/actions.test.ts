import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue #842 — sin base: lo que se prueba es que, con la cookie en otra
// empresa, ninguna acción lee ni escribe nada.
const sesion = vi.hoisted(() => ({ empresaId: "B" }));
vi.mock("@/lib/inventario/sesion", async () => {
  const real = await vi.importActual<typeof import("@/lib/inventario/sesion")>("@/lib/inventario/sesion").catch(() => null);
  class EmpresaCambiadaError extends Error {}
  return {
    ...(real ?? {}),
    EmpresaCambiadaError,
    exigirEmpresaEsperada: async (esperada: unknown) => {
      if (esperada !== sesion.empresaId) throw new EmpresaCambiadaError();
      return { usuarioId: "u1", empresaId: sesion.empresaId };
    },
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/en-vivo/datos", () => ({ leerEnVivo: vi.fn() }));
vi.mock("@/lib/en-vivo/constelacion", () => ({ leerConstelacion: vi.fn() }));
vi.mock("@/lib/en-vivo/meta-dia", () => ({ guardarMetaVentasDia: vi.fn(), quitarMetaVentasDia: vi.fn() }));
vi.mock("@/lib/permisos", () => ({
  requierePermiso: vi.fn(),
  requiereDueno: vi.fn(),
  SinPermisoError: class extends Error {},
  SoloDuenoError: class extends Error {},
}));

import { leerEnVivo } from "@/lib/en-vivo/datos";
import { leerConstelacion } from "@/lib/en-vivo/constelacion";
import { guardarMetaVentasDia, quitarMetaVentasDia } from "@/lib/en-vivo/meta-dia";
import { guardarMetaVentasDiaAction, leerConstelacionAction, leerEnVivoAction, quitarMetaVentasDiaAction } from "./actions";

beforeEach(() => vi.clearAllMocks());

describe("acciones de En vivo con la empresa esperada", () => {
  it("con la cookie en B, leer A responde cambioEmpresa y no consulta datos", async () => {
    expect(await leerEnVivoAction("A")).toMatchObject({ ok: false, cambioEmpresa: true });
    expect(await leerConstelacionAction("A")).toMatchObject({ ok: false, cambioEmpresa: true });
    expect(leerEnVivo).not.toHaveBeenCalled();
    expect(leerConstelacion).not.toHaveBeenCalled();
  });

  it("con otra empresa esperada, la meta no se guarda ni se quita", async () => {
    expect(await guardarMetaVentasDiaAction("A", "5000000", "COP")).toMatchObject({ ok: false, cambioEmpresa: true });
    expect(await quitarMetaVentasDiaAction("A", "COP")).toMatchObject({ ok: false, cambioEmpresa: true });
    expect(guardarMetaVentasDia).not.toHaveBeenCalled();
    expect(quitarMetaVentasDia).not.toHaveBeenCalled();
  });

  it("con la empresa correcta sí lee", async () => {
    vi.mocked(leerEnVivo).mockResolvedValue({} as never);
    expect(await leerEnVivoAction("B")).toMatchObject({ ok: true });
    expect(leerEnVivo).toHaveBeenCalledWith("B", "u1", expect.any(Date));
  });

  // «Ayer» (2-dic-2026): se lee como si fuera el último milisegundo de ayer
  // en Bogotá; cualquier otro valor es hoy.
  it("con dia=ayer lee al cierre de ayer (Bogotá); con otro valor, ahora", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T20:00:00Z")); // 3 p. m. en Bogotá
    vi.mocked(leerEnVivo).mockResolvedValue({} as never);
    await leerEnVivoAction("B", "ayer");
    expect(vi.mocked(leerEnVivo).mock.calls[0][2]).toEqual(new Date("2026-12-02T04:59:59.999Z"));
    await leerEnVivoAction("B", "cualquier-cosa");
    expect(vi.mocked(leerEnVivo).mock.calls[1][2]).toEqual(new Date("2026-12-02T20:00:00Z"));
    vi.useRealTimers();
  });
});
