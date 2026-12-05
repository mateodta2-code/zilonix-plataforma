import { describe, expect, it } from "vitest";
import { clasificarCargoMl, clasificarCargosMl } from "./cargos-ml-no-contados";
import { normalizarDetalleMl, type CargoMl } from "@/lib/ml/facturacion";

// Filas armadas con la forma de los ejemplos de la doc de ML
// (developers.mercadolibre.com.co/es_co/provisiones).
function filaFull(tipo: string, monto: number, detailId: number) {
  return {
    charge_info: {
      creation_date_time: "2026-12-02T10:00:00",
      detail_id: detailId,
      detail_amount: monto,
      transaction_detail: `Cargo Full ${tipo}`,
      detail_type: "CHARGE",
      detail_sub_type: "CFCB",
      concept_type: "FULFILLMENT",
    },
    fulfillment_info: { type: tipo, amount: monto, item_id: "MCO1", quantity: 1 },
    document_info: { document_id: 1 },
  };
}

function filaMl(subtipo: string, detalle: string, monto: number, detailId: number, conOrden = false) {
  return {
    charge_info: {
      creation_date_time: "2026-12-03T09:00:00",
      detail_id: detailId,
      transaction_detail: detalle,
      detail_amount: monto,
      detail_type: "CHARGE",
      detail_sub_type: subtipo,
    },
    sales_info: conOrden ? [{ order_id: 2000009839350282, operation_id: 1 }] : [],
    shipping_info: null,
    currency_info: { currency_id: "COP" },
  };
}

const cargo = (fila: unknown, origen: "full" | "ml" = "ml", documento: "BILL" | "CREDIT_NOTE" = "BILL") =>
  normalizarDetalleMl(fila, origen, documento) as CargoMl;

describe("clasificarCargoMl", () => {
  it.each(["WAREHOUSING", "AGING", "INBOUND_COLLECT", "INBOUND_PENALTY", "WITHDRAWAL", "OVERAGE", "SPACE_PURCHASE", "SPACE_CANCELLATION"])(
    "Full %s se registraría",
    (tipo) => {
      expect(clasificarCargoMl(cargo(filaFull(tipo, 1000, 1), "full")).grupo).toBe("registrar");
    }
  );

  it.each([
    ["CV", "Cargo por venta"],
    ["CXD", "Cargo por Mercado Envíos"],
    ["PADS", "Campañas de publicidad - Product Ads"],
  ])("%s ya está contado en la utilidad", (subtipo, detalle) => {
    expect(clasificarCargoMl(cargo(filaMl(subtipo, detalle, 5000, 2))).grupo).toBe("yaContado");
  });

  it("un cargo atado a una orden queda como ya contado aunque el subtipo no se conozca", () => {
    const c = cargo(filaMl("CFONPN", "Tarifa de financiación", 2.75, 3, true));
    expect(clasificarCargoMl(c)).toEqual({ grupo: "yaContado", motivo: "atado_a_orden" });
  });

  it("costo de publicación y cargo fijo o suscripción se registrarían", () => {
    expect(clasificarCargoMl(cargo(filaMl("XPUB", "Costo por publicación", 9000, 4))).grupo).toBe("registrar");
    expect(clasificarCargoMl(cargo(filaMl("XSUB", "Cargo de suscripción mensual", 30000, 5))).grupo).toBe("registrar");
    expect(clasificarCargoMl(cargo(filaMl("XFIJ", "Cargo fijo de la cuenta", 1000, 6))).grupo).toBe("registrar");
  });

  it("un cargo fijo atado a una venta no se registra (ya cuenta en la venta)", () => {
    expect(clasificarCargoMl(cargo(filaMl("XFIJ", "Costo fijo por unidad vendida", 900, 7, true))).grupo).toBe("yaContado");
  });

  it("lo desconocido va a revisar, ni incluido ni descartado", () => {
    expect(clasificarCargoMl(cargo(filaMl("ZZZ", "Cargo misterioso", 100, 8)))).toEqual({ grupo: "porRevisar", motivo: "desconocido" });
  });
});

describe("clasificarCargosMl", () => {
  it("la nota de crédito resta del total y nunca se mezclan monedas", () => {
    const cargos = [
      cargo(filaFull("SPACE_PURCHASE", 50000, 10), "full"),
      cargo(filaFull("SPACE_CANCELLATION", 20000, 11), "full"),
      cargo(filaFull("WAREHOUSING", 3000, 12), "full", "CREDIT_NOTE"),
      cargo(filaMl("CV", "Cargo por venta", 7000, 13)),
      cargo(filaMl("ZZZ", "Otro", 100, 14)),
    ];
    const r = clasificarCargosMl([{ cuentaId: "c1", monedaPorDefecto: "COP", cargos }]);

    expect(r.registrar.cargos.map((c) => c.monto)).toEqual([50000, -20000, -3000]);
    expect(r.registrar.totales).toEqual([{ moneda: "COP", total: 27000 }]);
    expect(r.yaContado.totales).toEqual([{ moneda: "COP", total: 7000 }]);
    expect(r.porRevisar.cargos).toHaveLength(1);
    expect(r.porRevisar.cargos[0]).toMatchObject({ idCargo: "c1:ml:14", concepto: "ZZZ", detalle: "Otro", moneda: "COP" });
  });

  it("el id del cargo es estable y distingue la cuenta", () => {
    const c = cargo(filaFull("AGING", 10, 99), "full");
    const r = clasificarCargosMl([
      { cuentaId: "a", monedaPorDefecto: "COP", cargos: [c] },
      { cuentaId: "b", monedaPorDefecto: "COP", cargos: [c] },
    ]);
    expect(r.registrar.cargos.map((x) => x.idCargo)).toEqual(["a:full:99", "b:full:99"]);
  });
});
