import { describe, expect, it } from "vitest";
import { formaEntregaDeLogistica, montoDeJson, publicacionesDesdeItemsMl, imagenDesdeItemMl, imagenMlSegura, ventaDesdeMl, type OrdenMl } from "./venta-ml";

// Issue #130 (Z-FIN-08) — lectura de la respuesta de ML, sin base ni red.

const ORDEN: OrdenMl = {
  id: 2000001,
  date_created: "2026-10-20T10:00:00.000-05:00",
  status: "paid",
  total_amount: 120000,
  currency_id: "COP",
  pack_id: 3000009,
  shipping: { id: 44001 },
  payments: [
    { status: "approved", date_approved: "2026-10-20T12:00:00.000-05:00", transaction_amount: 120000, transaction_amount_refunded: 30000, marketplace_fee: 15600.5 },
    { status: "rejected", date_approved: null, transaction_amount: 120000, marketplace_fee: 999 },
  ],
  order_items: [
    { item: { id: "MCO111", title: "Aspiradora", seller_sku: " ful-inf-01 " }, quantity: 2, unit_price: 40000 },
    { item: { id: "MCO222", title: "Filtro", seller_sku: "" }, quantity: 1, unit_price: 40000 },
  ],
};

describe("ventaDesdeMl (issue #130)", () => {
  it("valor sin restar reembolsos, reembolsos aparte, comisión de pagos aprobados y SKU de respaldo", () => {
    const venta = ventaDesdeMl(
      ORDEN,
      { logistic_type: "cross_docking", status_history: { date_shipped: "2026-10-21T09:00:00.000-05:00", date_delivered: null } },
      { senders: [{ cost: 8900 }, { cost: 100.25 }] },
      new Map([["MCO222", { imagenUrl: "https://http2.mlstatic.com/D_222.jpg", sellerSku: "FIL-9" }]])
    );
    expect(venta).toMatchObject({
      pedidoIdExterno: "2000001",
      formaEntrega: "agencia",
      valorVenta: "120000.00",
      reembolsos: "30000.00",
      comisionMl: "15600.50",
      fleteMl: "9000.25",
      cancelada: false,
      shipmentIdExterno: "44001",
      packIdExterno: "3000009",
      fechaEntrega: null,
    });
    expect(venta.fechaDespacho?.toISOString()).toBe("2026-10-21T14:00:00.000Z");
    expect(venta.fechaPagoAprobado?.toISOString()).toBe("2026-10-20T17:00:00.000Z");
    expect(venta.lineas).toEqual([
      { itemIdExterno: "MCO111", skuCodigo: "ful-inf-01", cantidad: 2, precioUnitario: "40000.00", titulo: "Aspiradora", imagenUrl: null },
      { itemIdExterno: "MCO222", skuCodigo: "FIL-9", cantidad: 1, precioUnitario: "40000.00", titulo: "Filtro", imagenUrl: "https://http2.mlstatic.com/D_222.jpg" },
    ]);
  });

  it("reembolso total marca la venta cancelada; Flex lleva flete ML $0", () => {
    const reembolsada: OrdenMl = { ...ORDEN, payments: [{ status: "refunded", transaction_amount: 120000, transaction_amount_refunded: 120000, marketplace_fee: 0 }] };
    const venta = ventaDesdeMl(reembolsada, { logistic_type: "self_service" }, { senders: [{ cost: 5000 }] }, new Map());
    expect(venta).toMatchObject({ cancelada: true, valorVenta: "120000.00", reembolsos: "120000.00", formaEntrega: "flex", fleteMl: "0.00" });
  });

  it("la forma de entrega sale de la logística de ML, nunca del SKU", () => {
    expect(formaEntregaDeLogistica("fulfillment")).toBe("full_ml");
    expect(formaEntregaDeLogistica("self_service")).toBe("flex");
    expect(["cross_docking", "xd_drop_off", "drop_off"].map(formaEntregaDeLogistica)).toEqual(["agencia", "agencia", "agencia"]);
    expect(formaEntregaDeLogistica("otra_cosa")).toBe("desconocida");
    expect(formaEntregaDeLogistica(null)).toBe("desconocida");
  });

  it("montos de JSON a texto con 2 decimales, sin float", () => {
    expect(montoDeJson(0.1)).toBe("0.10");
    expect(montoDeJson(1234.565)).toBe("1234.57");
    expect(montoDeJson(50000)).toBe("50000.00");
    expect(montoDeJson(null)).toBeNull();
  });

  it("miniatura: secure_thumbnail, si no thumbnail; sin foto queda vacía", () => {
    const mapa = publicacionesDesdeItemsMl([
      { code: 200, body: { id: "MCO1", secure_thumbnail: "https://a/1.jpg", thumbnail: "http://a/1.jpg", attributes: [{ id: "SELLER_SKU", value_name: "A-1" }] } },
      { code: 200, body: { id: "MCO2", thumbnail: "http://a/2.jpg" } },
      { code: 200, body: { id: "MCO3" } },
      { code: 404, body: { id: "MCO4" } },
    ]);
    expect(mapa.get("MCO1")).toEqual({ imagenUrl: "https://a/1.jpg", sellerSku: "A-1" });
    expect(mapa.get("MCO2")).toEqual({ imagenUrl: "http://a/2.jpg", sellerSku: null });
    expect(mapa.get("MCO3")).toEqual({ imagenUrl: null, sellerSku: null });
    expect(mapa.has("MCO4")).toBe(false);
  });

  it("SKU de la variación vendida si la orden no trae seller_sku (issue #128)", () => {
    const publicaciones = publicacionesDesdeItemsMl([
      {
        code: 200,
        body: {
          id: "MCO9",
          attributes: [{ id: "SELLER_SKU", value_name: "ITEM-SKU" }],
          // Forma real de /items con include_attributes=all: las variaciones
          // no traen seller_sku; el SKU va en el atributo SELLER_SKU o en
          // seller_custom_field.
          variations: [
            { id: 111, attributes: [{ id: "COLOR", value_name: "Rojo" }, { id: "SELLER_SKU", value_name: " VAR-ROJO " }] },
            { id: 222, attribute_combinations: [{ id: "COLOR", value_name: "Azul" }], seller_custom_field: "VAR-AZUL" },
            { id: 333, attributes: [{ id: "COLOR", value_name: "Verde" }] },
          ],
        },
      },
    ]);
    const orden = (variationId: number | null, sellerSku: string | null = null): OrdenMl => ({
      id: 1,
      date_created: "2026-10-20T12:00:00.000-05:00",
      status: "paid",
      total_amount: 1000,
      currency_id: "COP",
      order_items: [{ item: { id: "MCO9", title: "Camiseta", seller_sku: sellerSku, variation_id: variationId }, quantity: 1, unit_price: 1000 }],
    });
    const sku = (o: OrdenMl) => ventaDesdeMl(o, null, null, publicaciones).lineas[0].skuCodigo;
    expect(sku(orden(111))).toBe("VAR-ROJO");
    expect(sku(orden(222))).toBe("VAR-AZUL");
    // Variación sin SKU propio: cae al SELLER_SKU del ítem.
    expect(sku(orden(333))).toBe("ITEM-SKU");
    expect(sku(orden(null))).toBe("ITEM-SKU");
    // El seller_sku de la orden siempre manda.
    expect(sku(orden(111, "DE-LA-ORDEN"))).toBe("DE-LA-ORDEN");
  });

  it("http de mlstatic se sube a https; otro host no se reescribe (issue #805)", () => {
    expect(imagenMlSegura("http://http2.mlstatic.com/D_1.jpg")).toBe("https://http2.mlstatic.com/D_1.jpg");
    expect(imagenMlSegura("http://otro.com/a.jpg")).toBe("http://otro.com/a.jpg");
    expect(imagenDesdeItemMl({ id: "MCO1", secure_thumbnail: "https://a/1.jpg" })).toBe("https://a/1.jpg");
    expect(imagenDesdeItemMl({ id: "MCO1", thumbnail: "http://x.mlstatic.com/1.jpg" })).toBe("https://x.mlstatic.com/1.jpg");
    expect(imagenDesdeItemMl([])).toBeNull();
    expect(imagenDesdeItemMl({ id: "MCO1" })).toBeNull();
  });
});

describe("comisión ML (issue #131: el listado de ML la trae vacía)", () => {
  const pago = { status: "approved", date_approved: "2026-10-20T12:00:00.000-05:00", transaction_amount: 120000 };
  const items = [
    { item: { id: "MCO111", title: "Aspiradora", seller_sku: "A-1" }, quantity: 2, unit_price: 40000, sale_fee: 4800.5 },
    { item: { id: "MCO222", title: "Filtro", seller_sku: "F-1" }, quantity: 1, unit_price: 40000, sale_fee: 4800 },
  ];
  const comision = (orden: OrdenMl) => ventaDesdeMl(orden, null, null, new Map()).comisionMl;

  it("sin marketplace_fee usa sale_fee × cantidad de cada línea", () => {
    expect(comision({ ...ORDEN, payments: [pago], order_items: items })).toBe("14401.00");
  });

  it("marketplace_fee en 0 (como en el listado) también cae a sale_fee", () => {
    expect(comision({ ...ORDEN, payments: [{ ...pago, marketplace_fee: 0 }], order_items: items })).toBe("14401.00");
    expect(comision({ ...ORDEN, payments: [{ ...pago, marketplace_fee: null }], order_items: items })).toBe("14401.00");
  });

  it("marketplace_fee > 0 se usa tal cual, aunque haya sale_fee", () => {
    expect(comision({ ...ORDEN, payments: [{ ...pago, marketplace_fee: 15600.5 }], order_items: items })).toBe("15600.50");
  });

  it("sin ninguna de las dos queda null, nunca $0", () => {
    expect(comision({ ...ORDEN, payments: [pago], order_items: items.map(({ sale_fee: _, ...resto }) => resto) })).toBeNull();
    expect(comision({ ...ORDEN, payments: [{ ...pago, marketplace_fee: 0 }], order_items: [] })).toBeNull();
  });

  it("cantidad ausente cuenta como 1", () => {
    expect(comision({ ...ORDEN, payments: [pago], order_items: [{ item: { id: "MCO9" }, sale_fee: 3000 }] })).toBe("3000.00");
  });
});
