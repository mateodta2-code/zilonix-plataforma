import { describe, expect, it, vi } from "vitest";

// Solo la regla pura: sin Postgres (la conexión exige DATABASE_URL_APP al importar).
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));
import { alertaStockConvenio, ETIQUETA_ALERTA_STOCK_CONVENIO, skusSinMaestra } from "./alertas-stock";

// Refs #855 (orden 2000019998006962): SKU que la dueña tiene pero que faltan
// en la maestra de la vendedora → «Agrega este SKU a tu tabla maestra».
describe("skusSinMaestra", () => {
  const linea = (sku: string, titulo: string | null = null) => ({ sku, titulo, cantidad: 1, precioUnitario: null });
  const duena = new Set(["c1:FULFAR6020", "c1:REF-1"]);
  const existe = (c: string, sku: string) => duena.has(`${c}:${sku}`);
  it("solo los que la dueña tiene y no están en la maestra, uno por código con el pedido más reciente", () => {
    const despachos = [
      { convenioId: "c1", numeroPedido: "200-NUEVO", lineas: [linea(" fulfar6020 ", "Faro"), linea("REF-1"), linea("NO-ESTA")] },
      { convenioId: "c1", numeroPedido: "200-VIEJO", lineas: [linea("FULFAR6020", "Faro viejo")] },
    ];
    expect(skusSinMaestra(despachos, new Set(["REF-1"]), existe)).toEqual([{ sku: "FULFAR6020", nombre: "Faro", numeroPedido: "200-NUEVO" }]);
  });
  it("ya en la maestra → nada pendiente", () => {
    expect(skusSinMaestra([{ convenioId: "c1", numeroPedido: "1", lineas: [linea("FULFAR6020")] }], new Set(["FULFAR6020"]), existe)).toEqual([]);
  });
});

const lineas = [{ sku: "ref-1", titulo: null, cantidad: 2, precioUnitario: null }];
const saldo = (m: Record<string, number>) => (sku: string) => m[sku];

describe("alertaStockConvenio (regla de Sharel, 4-dic)", () => {
  it("reservado con disponible negativo → «Sin stock, escalar a la tienda»", () => {
    expect(alertaStockConvenio({ estado: "pendiente", stockReserva: "reservado", lineas }, saldo({ "REF-1": -2 }))).toBe("sin_stock");
    expect(ETIQUETA_ALERTA_STOCK_CONVENIO.sin_stock).toBe("Sin stock, escalar a la tienda");
  });
  it("reservado con disponible 0 o más → sin aviso (una entrada posterior lo apaga)", () => {
    expect(alertaStockConvenio({ estado: "pendiente", stockReserva: "reservado", lineas }, saldo({ "REF-1": 0 }))).toBeNull();
  });
  it("SKU que no existe en la dueña → «SKU no existe en la bodega»", () => {
    expect(alertaStockConvenio({ estado: "pendiente", stockReserva: "sin_reserva", lineas }, saldo({}))).toBe("sku_no_existe");
    expect(ETIQUETA_ALERTA_STOCK_CONVENIO.sku_no_existe).toBe("SKU no existe en la bodega");
  });
  it("sin reserva y disponible que no alcanza → sin stock", () => {
    expect(alertaStockConvenio({ estado: "pendiente", stockReserva: "sin_reserva", lineas }, saldo({ "REF-1": 1 }))).toBe("sin_stock");
    expect(alertaStockConvenio({ estado: "pendiente", stockReserva: "sin_reserva", lineas }, saldo({ "REF-1": 2 }))).toBeNull();
  });
  it("despachado o cancelado → nunca avisa", () => {
    expect(alertaStockConvenio({ estado: "despachado", stockReserva: "confirmado", lineas }, saldo({ "REF-1": -5 }))).toBeNull();
    expect(alertaStockConvenio({ estado: "cancelado", stockReserva: "liberado", lineas }, saldo({}))).toBeNull();
  });
});

// Kits (Refs #855, 5-dic): la línea kit se revisa por sus piezas.
describe("alertaStockConvenio — kits", () => {
  const base = { estado: "pendiente" as const, stockReserva: "reservado" };
  const linea = { sku: "KIT-1", titulo: null, cantidad: 2, precioUnitario: null };
  it("kit con piezas en saldo: sin alerta; una pieza en negativo: «sin_stock»", () => {
    const d = { ...base, lineas: [{ ...linea, piezas: [{ sku: "P-1", nombre: "Pieza", cantidad: 6 }] }] };
    expect(alertaStockConvenio(d, (s) => (s === "P-1" ? 0 : undefined))).toBeNull();
    expect(alertaStockConvenio(d, (s) => (s === "P-1" ? -1 : undefined))).toBe("sin_stock");
  });
  it("kit sin componentes: «Kit sin componentes en la bodega»", () => {
    const d = { ...base, stockReserva: "sin_reserva", lineas: [{ ...linea, kitSinComponentes: true }] };
    expect(alertaStockConvenio(d, () => undefined)).toBe("kit_sin_componentes");
    expect(ETIQUETA_ALERTA_STOCK_CONVENIO.kit_sin_componentes).toBe("Kit sin componentes en la bodega");
  });
});

describe("alertaStockConvenio — kit con otro kit adentro", () => {
  it("avisa «Kit con otro kit adentro»", () => {
    const d = { estado: "pendiente" as const, stockReserva: "sin_reserva", lineas: [{ sku: "K", titulo: null, cantidad: 1, precioUnitario: null, kitAnidado: true }] };
    expect(alertaStockConvenio(d, () => undefined)).toBe("kit_anidado");
    expect(ETIQUETA_ALERTA_STOCK_CONVENIO.kit_anidado).toBe("Kit con otro kit adentro: no se puede despiezar");
  });
});
