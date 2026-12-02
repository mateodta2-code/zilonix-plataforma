import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/trabajador-stock-context", () => ({ dbTrabajadorStock: { selectDistinct: vi.fn() } }));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));
vi.mock("@/lib/ml/cuentas", () => ({ empresaEstaSuspendida: vi.fn(), obtenerAccessTokenVigente: vi.fn() }));

import { ESPERA_MS, esperaReintentoMs } from "./sincronizarStockMl";
import { sincronizarStockMlProgramado } from "./sincronizarStockMlProgramada";

const OK = { estado: "ok" as const, skus: 1, enviadas: 2, omitidas: 0, fallidas: 0 };

describe("espera entre reintentos", () => {
  it("crece al doble y tiene tope de 6 h", () => {
    expect(esperaReintentoMs(1)).toBe(60_000);
    expect(esperaReintentoMs(2)).toBe(120_000);
    expect(esperaReintentoMs(3)).toBe(240_000);
    expect(esperaReintentoMs(30)).toBe(6 * 60 * 60_000);
    expect(esperaReintentoMs(0)).toBe(60_000);
  });
  it("el debounce sigue siendo el de siempre", () => expect(ESPERA_MS).toBe(60_000));
});

describe("cron de stock a ML", () => {
  it("recorre cada empresa pendiente, salta las suspendidas y suma lo enviado", async () => {
    const sincronizar = vi.fn(async () => OK);
    const r = await sincronizarStockMlProgramado(new Date(), {
      listar: async () => ["a", "b", "c"],
      suspendida: async (id) => id === "b",
      sincronizar,
    });
    expect(sincronizar).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ empresas: 3, omitidas: 1, enviadas: 4, errores: 0 });
  });

  it("una empresa que falla (ML caído) no corta a las demás y se cuenta como error", async () => {
    const sincronizar = vi.fn(async (id: string) => {
      if (id === "a") throw new Error("ML 503");
      return OK;
    });
    const r = await sincronizarStockMlProgramado(new Date(), { listar: async () => ["a", "b"], suspendida: async () => false, sincronizar });
    expect(sincronizar).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ empresas: 2, errores: 1, enviadas: 2 });
  });

  it("el corte por límite de ML se informa sin romper", async () => {
    const r = await sincronizarStockMlProgramado(new Date(), {
      listar: async () => ["a"],
      suspendida: async () => false,
      sincronizar: async () => ({ ...OK, estado: "cortado_por_limite" as const }),
    });
    expect(r.cortadas).toBe(1);
  });
});
