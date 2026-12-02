import { describe, expect, it } from "vitest";
import { construirMaestraCruce, cruzarSku, estadoStock, MINIMO_ALERTA_POR_DEFECTO, stockDeCombo } from "./cruce";

const maestra = construirMaestraCruce([
  { skuCodigo: "PISTOLA-LASER", skuFalabella: "FULKIT6027FULFY" },
  { skuCodigo: "AGUJA", skuFalabella: null },
  // Este alias choca con el código exacto de AGUJA: nunca debe ganarle.
  { skuCodigo: "OTRO", skuFalabella: "AGUJA" },
]);
const inventario = new Set(["SOLO-INVENTARIO", "BASEINV"]);

describe("cruzarSku", () => {
  it("cruza por código exacto de la maestra", () => {
    expect(cruzarSku("AGUJA", maestra, inventario)).toEqual({ via: "exacto", codigo: "AGUJA", multiplicador: 1 });
  });

  it("cruza por alias sku_falabella", () => {
    expect(cruzarSku("FULKIT6027FULFY", maestra, inventario)).toEqual({ via: "alias", codigo: "PISTOLA-LASER", multiplicador: 1 });
  });

  it("un alias nunca tapa el código exacto de otro SKU", () => {
    expect(cruzarSku("AGUJA", maestra, inventario).codigo).toBe("AGUJA");
  });

  it("combo X2/X3 sobre su base (maestra o inventario)", () => {
    expect(cruzarSku("AGUJAX2", maestra, inventario)).toEqual({ via: "combo", codigo: "AGUJA", multiplicador: 2 });
    expect(cruzarSku("BASEINVX3", maestra, inventario)).toEqual({ via: "combo", codigo: "BASEINV", multiplicador: 3 });
  });

  it("el stock de un combo es floor(base / multiplicador)", () => {
    expect(stockDeCombo(5, 2)).toBe(2);
    expect(stockDeCombo(2, 3)).toBe(0);
    expect(stockDeCombo(-1, 2)).toBe(0);
  });

  it("de respaldo, cruza por código del inventario", () => {
    expect(cruzarSku("SOLO-INVENTARIO", maestra, inventario)).toEqual({ via: "inventario", codigo: "SOLO-INVENTARIO", multiplicador: 1 });
  });

  it("si nada cruza, sin_cruce", () => {
    expect(cruzarSku("NADA", maestra, inventario)).toEqual({ via: "sin_cruce", codigo: null, multiplicador: 1 });
    expect(cruzarSku("NADAX2", maestra, inventario).via).toBe("sin_cruce");
  });
});

describe("estadoStock", () => {
  const activo = (stockFalabella: number | null) => ({ estadoVenta: "active", stockFalabella });

  it("sin_cruce, sin_stock, bajo, desfase y ok", () => {
    expect(estadoStock(activo(3), null)).toBe("sin_cruce");
    expect(estadoStock(activo(3), 0)).toBe("sin_stock");
    expect(estadoStock(activo(3), -2)).toBe("sin_stock");
    expect(estadoStock(activo(1), MINIMO_ALERTA_POR_DEFECTO - 1)).toBe("bajo");
    expect(estadoStock(activo(10), 5)).toBe("desfase");
    expect(estadoStock(activo(5), 5)).toBe("ok");
    expect(estadoStock(activo(null), 5)).toBe("ok");
  });

  it("inactivos y eliminados quedan «inactivo» aunque no tengan stock", () => {
    expect(estadoStock({ estadoVenta: "inactive", stockFalabella: 3 }, 0)).toBe("inactivo");
    expect(estadoStock({ estadoVenta: "deleted", stockFalabella: 3 }, null)).toBe("inactivo");
  });

  it("el mínimo se puede pasar", () => {
    expect(estadoStock(activo(1), 4, 5)).toBe("bajo");
  });
});
