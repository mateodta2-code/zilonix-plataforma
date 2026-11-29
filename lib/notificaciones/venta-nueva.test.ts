import { describe, expect, it } from "vitest";
import { armarAvisoVenta, esVentaReciente } from "./venta-nueva";

describe("aviso de venta nueva (28-nov)", () => {
  const ahora = new Date("2026-11-28T15:00:00Z");

  it("solo avisa ventas de las últimas 3 horas (no las de «Traer ventas de este mes»)", () => {
    expect(esVentaReciente(new Date("2026-11-28T14:59:00Z"), ahora)).toBe(true);
    expect(esVentaReciente(new Date("2026-11-28T12:01:00Z"), ahora)).toBe(true);
    expect(esVentaReciente(new Date("2026-11-28T11:59:00Z"), ahora)).toBe(false);
    expect(esVentaReciente(new Date("2026-11-01T10:00:00Z"), ahora)).toBe(false);
  });

  it("título por marketplace, tienda y monto; nada del comprador; tag por venta", () => {
    const aviso = armarAvisoVenta({ marketplace: "ml", tienda: "STOREKINGSAS", pedido: "2000019742066046", total: "119000.00", moneda: "COP" });
    expect(aviso.titulo).toBe("Nueva venta en Mercado Libre");
    expect(aviso.cuerpo).toContain("STOREKINGSAS");
    expect(aviso.cuerpo).toMatch(/119/);
    expect(aviso.url).toBe("/panel/pedidos");
    expect(aviso.tag).toBe("venta-ml-2000019742066046");
    expect(armarAvisoVenta({ marketplace: "falabella", tienda: null, pedido: "1", total: null, moneda: null }).cuerpo).toBe("Entró una venta nueva");
  });
});
