import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ml/cliente", async (original) => ({
  ...(await original<typeof import("@/lib/ml/cliente")>()),
  pedirLecturaMl: vi.fn(),
}));

import { LimiteMercadoLibreError, MlSinPermisoAppError, pedirLecturaMl } from "@/lib/ml/cliente";
import { FacturacionMlError, leerFacturacionMl, MENSAJE_SIN_PERMISO_FACTURACION, normalizarDetalleMl } from "./facturacion";

const pedir = vi.mocked(pedirLecturaMl);

// Ejemplo de /group/ML/full/details de la doc de ML (Provisiones).
const FILA_FULL = {
  charge_info: {
    legal_document_number: "000AAA00000000",
    creation_date_time: "2021-07-23T16:37:58",
    detail_id: 11111111111,
    detail_amount: 2.54,
    transaction_detail: "Cargo por servicio de recolección Full",
    detail_type: "CHARGE",
    detail_sub_type: "CFCB",
    concept_type: "FULFILLMENT",
  },
  fulfillment_info: { type: "WITHDRAWAL", amount: 2.54, item_id: "MLM788740252", quantity: 1 },
  document_info: { document_id: 333333333 },
};

const vacia = { ok: true as const, status: 200, data: { offset: 0, limit: 1000, total: 0, results: [], errors: [] } };

beforeEach(() => {
  pedir.mockReset();
});

describe("normalizarDetalleMl", () => {
  it("lee el ejemplo Full de la doc", () => {
    expect(normalizarDetalleMl(FILA_FULL, "full", "BILL")).toMatchObject({
      idCargo: "full:11111111111",
      tipoFull: "WITHDRAWAL",
      subtipo: "CFCB",
      detalle: "Cargo por servicio de recolección Full",
      monto: 2.54,
      fecha: "2021-07-23T16:37:58",
      ordenId: null,
    });
  });

  it("nota de crédito y bonificación quedan negativas aunque ML mande el valor positivo", () => {
    expect(normalizarDetalleMl(FILA_FULL, "full", "CREDIT_NOTE")?.monto).toBe(-2.54);
    const bonus = { ...FILA_FULL, charge_info: { ...FILA_FULL.charge_info, detail_type: "BONUS" } };
    expect(normalizarDetalleMl(bonus, "full", "BILL")?.monto).toBe(-2.54);
  });

  it("descarta filas sin detail_id o sin monto", () => {
    expect(normalizarDetalleMl({ charge_info: { detail_amount: 1 } }, "ml", "BILL")).toBeNull();
    expect(normalizarDetalleMl({ charge_info: { detail_id: 1 } }, "ml", "BILL")).toBeNull();
    expect(normalizarDetalleMl(null, "ml", "BILL")).toBeNull();
  });
});

describe("leerFacturacionMl", () => {
  it("rechaza un periodo que no es el primer día de un mes, sin llamar a ML", async () => {
    await expect(leerFacturacionMl("t", "2026-12-05")).rejects.toThrow("Periodo inválido");
    await expect(leerFacturacionMl("t", "2026-12-01/../x")).rejects.toThrow("Periodo inválido");
    expect(pedir).not.toHaveBeenCalled();
  });

  it("lee Full y ML, facturas y notas de crédito, una tras otra y por las rutas de la doc", async () => {
    pedir.mockResolvedValue(vacia);
    await leerFacturacionMl("t", "2026-12-01");
    expect(pedir.mock.calls.map(([ruta, , op]) => `${ruta}${op?.query}`)).toEqual([
      "/billing/integration/periods/key/2026-12-01/group/ML/full/details?document_type=BILL&limit=1000&from_id=0&sort_by=ID&order_by=ASC",
      "/billing/integration/periods/key/2026-12-01/group/ML/full/details?document_type=CREDIT_NOTE&limit=1000&from_id=0&sort_by=ID&order_by=ASC",
      "/billing/integration/periods/key/2026-12-01/group/ML/details?document_type=BILL&limit=1000&from_id=0&sort_by=ID&order_by=ASC",
      "/billing/integration/periods/key/2026-12-01/group/ML/details?document_type=CREDIT_NOTE&limit=1000&from_id=0&sort_by=ID&order_by=ASC",
    ]);
  });

  it("pagina con from_id = last_id mientras la página venga llena", async () => {
    const llena = Array.from({ length: 1000 }, (_, i) => ({ ...FILA_FULL, charge_info: { ...FILA_FULL.charge_info, detail_id: i + 1 } }));
    pedir
      .mockResolvedValueOnce({ ok: true, status: 200, data: { results: llena, last_id: 1000 } })
      .mockResolvedValueOnce({ ok: true, status: 200, data: { results: [FILA_FULL], last_id: 11111111111 } })
      .mockResolvedValue(vacia);
    const r = await leerFacturacionMl("t", "2026-12-01");
    expect(pedir.mock.calls[1][2]?.query).toBe("?document_type=BILL&limit=1000&from_id=1000&sort_by=ID&order_by=ASC");
    expect(r.cargos).toHaveLength(1001);
    expect(r.estado).toBe("completa");
  });

  it("un 206 o errores en la respuesta marcan la lectura como incompleta", async () => {
    pedir.mockResolvedValueOnce({ ok: true, status: 206, data: { results: [FILA_FULL], errors: [] } }).mockResolvedValue(vacia);
    const r = await leerFacturacionMl("t", "2026-12-01");
    expect(r.estado).toBe("incompleta");
    expect(r.avisos[0]).toMatch(/incompleto/);
    expect(r.cargos).toHaveLength(1);
  });

  it("un 404 es un periodo sin detalle, no un error", async () => {
    pedir.mockResolvedValue({ ok: false, status: 404, error: { code: null, message: null } });
    const r = await leerFacturacionMl("t", "2026-12-01");
    expect(r).toEqual({ estado: "completa", avisos: [], cargos: [] });
  });

  it("403 dice que la cuenta no tiene permiso de facturación", async () => {
    pedir.mockImplementation(async () => {
      throw new MlSinPermisoAppError("/billing/integration/periods/key/2026-12-01/group/ML/full/details");
    });
    await expect(leerFacturacionMl("t", "2026-12-01")).rejects.toMatchObject({
      name: "FacturacionMlError",
      motivo: "sin_permiso",
      message: "La cuenta no tiene permiso de facturación; reconéctala en Seller",
    });
    expect(MENSAJE_SIN_PERMISO_FACTURACION).toBe("La cuenta no tiene permiso de facturación; reconéctala en Seller");
    expect(pedir).toHaveBeenCalledTimes(1);
  });

  it("429 corta la lectura con un mensaje claro, sin reintentar", async () => {
    pedir.mockImplementation(async () => {
      throw new LimiteMercadoLibreError(60_000);
    });
    await expect(leerFacturacionMl("t", "2026-12-01")).rejects.toBeInstanceOf(FacturacionMlError);
    expect(pedir).toHaveBeenCalledTimes(1);
  });
});
