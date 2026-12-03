import { describe, expect, it } from "vitest";
import { codigosParaMaestra, describirCombo, parsearComboSku, resolverCostoSku, type MaestraSku } from "./combo-sku";

// Issue #130 (maestra de #127) — regla de costo de los SKU combo X2/X3
// (Sharel, 29-oct-2026). Puras, sin base.

function fila(costo: string | null, extra: Partial<MaestraSku> = {}): MaestraSku {
  return { costo, empaque: null, empaqueProveedor: null, envioAgencia: null, ...extra };
}

describe("parsearComboSku", () => {
  it("solo X2 y X3 al final, con base no vacía", () => {
    expect(parsearComboSku("BASEX2")).toEqual({ base: "BASE", multiplicador: 2 });
    expect(parsearComboSku("BASEX3")).toEqual({ base: "BASE", multiplicador: 3 });
    expect(parsearComboSku("BASEXX2")).toEqual({ base: "BASEX", multiplicador: 2 });
    expect(parsearComboSku("BASE-X2")).toEqual({ base: "BASE-", multiplicador: 2 });
    for (const sku of ["X2", "X3", "BASEX1", "BASEX4", "BASEX5", "BASEX12", "BASEX22", "AGUJA2", "BASE"]) {
      expect(parsearComboSku(sku)).toBeNull();
    }
  });
});

describe("resolverCostoSku", () => {
  it("la fila exacta con costo gana aunque la base tenga otro costo", () => {
    const exacta = fila("25000.00", { empaque: "800.00" });
    const r = resolverCostoSku("BASEX2", new Map([["BASEX2", exacta], ["BASE", fila("10000.00")]]));
    expect(r).toEqual({ costoUnitario: "25000.00", origen: "exacto", filaCargos: exacta });
  });

  it("exacta sin costo y base con costo: base × N, cargos de la exacta", () => {
    const exacta = fila(null, { empaque: "700.00", envioAgencia: "3000.00" });
    const r = resolverCostoSku("BASEX3", new Map([["BASEX3", exacta], ["BASE", fila("10000.00", { empaque: "1000.00" })]]));
    expect(r).toEqual({ costoUnitario: "30000.00", origen: "combo_base", filaCargos: exacta });
  });

  it("sin fila exacta: cargos de la base", () => {
    const base = fila("10000.00", { empaque: "1000.00", envioAgencia: "5000.00" });
    expect(resolverCostoSku("BASEX2", new Map([["BASE", base]]))).toEqual({ costoUnitario: "20000.00", origen: "combo_base", filaCargos: base });
  });

  it("base sin costo o sin fila: sin costo", () => {
    const base = fila(null);
    expect(resolverCostoSku("BASEX2", new Map([["BASE", base]]))).toEqual({ costoUnitario: null, origen: null, filaCargos: base });
    expect(resolverCostoSku("BASEX2", new Map())).toEqual({ costoUnitario: null, origen: null, filaCargos: undefined });
  });

  it("base 0.00 es válido y centavos exactos", () => {
    expect(resolverCostoSku("BASEX2", new Map([["BASE", fila("0.00")]]))).toMatchObject({ costoUnitario: "0.00", origen: "combo_base" });
    expect(resolverCostoSku("BASEX3", new Map([["BASE", fila("12345.67")]]))).toMatchObject({ costoUnitario: "37037.01", origen: "combo_base" });
  });

  it("no combos: AGUJA2, BASEX4 y null quedan sin costo", () => {
    expect(resolverCostoSku("AGUJA2", new Map([["AGUJA", fila("5000.00")]]))).toMatchObject({ costoUnitario: null, origen: null, filaCargos: undefined });
    expect(resolverCostoSku(null, new Map([["BASE", fila("5000.00")]]))).toEqual({ costoUnitario: null, origen: null, filaCargos: undefined });
  });
});

describe("codigosParaMaestra", () => {
  it("agrega la base de los combos sin duplicar", () => {
    expect(codigosParaMaestra(["BASEX2", "BASEX3", "BASE", "AGUJA2", "OTROX4"])).toEqual(["BASEX2", "BASE", "BASEX3", "AGUJA2", "OTROX4", "OTRO"]);
  });

  it("agrega las bases de cada parte de un combo con guion (Refs #128)", () => {
    expect(codigosParaMaestra(["FULANT5514X3-FULCHAS512X3", "A-BX2"])).toEqual([
      "FULANT5514X3-FULCHAS512X3",
      // La regla X2/X3 de siempre también lee una base (inofensiva).
      "FULANT5514X3-FULCHAS512",
      "FULANT5514",
      "FULCHAS512",
      "A-BX2",
      "A-B",
      "A",
      "B",
    ]);
  });
});

// Refs #128 — combos de varias partes y X4-X9 (decisión de Sharel,
// 3-dic-2026): costo = suma de costo × cantidad; empaque y envío UNA vez,
// el mayor entre las partes.
describe("resolverCostoSku: combos por partes", () => {
  const A = fila("10000.00", { empaque: "500.00", envioAgencia: "8000.00" });
  const B = fila("2500.50", { empaque: null, empaqueProveedor: "900.00", envioAgencia: "6000.00" });

  it("FULANT5514X3-FULCHAS512X3: 3 × A + 3 × B, empaque y envío el mayor", () => {
    const r = resolverCostoSku("FULANT5514X3-FULCHAS512X3", new Map([["FULANT5514", A], ["FULCHAS512", B]]));
    expect(r).toEqual({
      costoUnitario: "37501.50",
      origen: "combo_base",
      filaCargos: { costo: "37501.50", empaque: "900.00", empaqueProveedor: null, envioAgencia: "8000.00" },
    });
  });

  it("FULREP5517X2-FULRES5498X2 y parte sin sufijo = 1", () => {
    expect(resolverCostoSku("FULREP5517X2-FULRES5498X2", new Map([["FULREP5517", A], ["FULRES5498", B]]))).toMatchObject({ costoUnitario: "25001.00" });
    expect(resolverCostoSku("A-BX2", new Map([["A", A], ["B", B]]))).toMatchObject({ costoUnitario: "15001.00", origen: "combo_base" });
  });

  it("X4 a X9 de una sola base", () => {
    expect(resolverCostoSku("BASEX4", new Map([["BASE", fila("5000.00")]]))).toMatchObject({ costoUnitario: "20000.00", origen: "combo_base" });
    expect(resolverCostoSku("BASEX9", new Map([["BASE", fila("5000.00")]]))).toMatchObject({ costoUnitario: "45000.00", origen: "combo_base" });
  });

  // Sharel, 3-dic-2026: X10 a X99. Caso real: orden #2000019937416708,
  // cuenta ANTONICO, FULBEN5952X25 salía «FALTA COSTO».
  it("X10, X25 y X99 de una sola base: costo × N, empaque y envío una vez", () => {
    const base = fila("1234.56", { empaque: "600.00", envioAgencia: "4000.00" });
    const m = new Map([["FULBEN5952", base]]);
    expect(resolverCostoSku("FULBEN5952X25", m)).toEqual({ costoUnitario: "30864.00", origen: "combo_base", filaCargos: base });
    expect(resolverCostoSku("FULBEN5952X10", m)).toMatchObject({ costoUnitario: "12345.60", origen: "combo_base" });
    expect(resolverCostoSku("FULBEN5952X99", m)).toMatchObject({ costoUnitario: "122221.44", origen: "combo_base" });
  });

  it("X25 sin base o base sin costo: sin costo; la fila exacta con costo gana", () => {
    expect(resolverCostoSku("FULBEN5952X25", new Map())).toMatchObject({ costoUnitario: null, origen: null });
    expect(resolverCostoSku("FULBEN5952X25", new Map([["FULBEN5952", fila(null)]]))).toMatchObject({ costoUnitario: null, origen: null });
    const exacta = fila("99.00");
    expect(resolverCostoSku("FULBEN5952X25", new Map([["FULBEN5952X25", exacta], ["FULBEN5952", fila("1.00")]]))).toEqual({
      costoUnitario: "99.00",
      origen: "exacto",
      filaCargos: exacta,
    });
  });

  it("no son combo: X1, X01, X100, AGUJA2 y X25 sola", () => {
    const m = new Map([["BASE", fila("1000.00")], ["AGUJA", fila("1000.00")], ["", fila("1000.00")]]);
    for (const sku of ["BASEX1", "BASEX01", "BASEX100", "AGUJA2", "X25"]) {
      expect(resolverCostoSku(sku, m), sku).toMatchObject({ costoUnitario: null, origen: null });
    }
  });

  // Base con guion: el SKU entero se lee primero (BASE-9 × N); solo si
  // BASE-9 no tiene costo se prueba por partes.
  it("BASE-9X2 y BASE-9X25: base con guion × N; sin BASE-9, por partes", () => {
    const base9 = fila("100.00", { empaque: "50.00" });
    const m = new Map([["BASE-9", base9], ["BASE", fila("1.00")], ["9", fila("1.00")]]);
    expect(resolverCostoSku("BASE-9X2", m)).toEqual({ costoUnitario: "200.00", origen: "combo_base", filaCargos: base9 });
    expect(resolverCostoSku("BASE-9X25", m)).toEqual({ costoUnitario: "2500.00", origen: "combo_base", filaCargos: base9 });
    // Sin BASE-9: BASE × 1 + 9 × 25 (combo de varias partes, igual que antes).
    expect(resolverCostoSku("BASE-9X25", new Map([["BASE", fila("1.00")], ["9", fila("1.00")]]))).toMatchObject({ costoUnitario: "26.00" });
  });

  it("FOOX25-BARX2: 25 × FOO + 2 × BAR", () => {
    expect(resolverCostoSku("FOOX25-BARX2", new Map([["FOO", fila("100.00")], ["BAR", fila("1000.00")]]))).toMatchObject({ costoUnitario: "4500.00" });
  });

  it("si falta alguna base o no tiene costo, sin costo", () => {
    expect(resolverCostoSku("AX2-NOX2", new Map([["A", A]]))).toMatchObject({ costoUnitario: null, origen: null });
    expect(resolverCostoSku("AX2-BX2", new Map([["A", A], ["B", fila(null)]]))).toMatchObject({ costoUnitario: null, origen: null });
  });

  it("la fila exacta gana sobre las partes; sin costo exacto, cargos de la exacta", () => {
    const exacta = fila("1.00", { empaque: "1.00" });
    expect(resolverCostoSku("AX2-BX2", new Map([["AX2-BX2", exacta], ["A", A], ["B", B]]))).toEqual({ costoUnitario: "1.00", origen: "exacto", filaCargos: exacta });
    const sinCosto = fila(null, { empaque: "1.00" });
    expect(resolverCostoSku("AX2-BX2", new Map([["AX2-BX2", sinCosto], ["A", A], ["B", B]]))).toEqual({ costoUnitario: "25001.00", origen: "combo_base", filaCargos: sinCosto });
  });

  it("regresión X2/X3 de una sola base: igual que antes", () => {
    const base = fila("10000.00", { empaque: "700.00", envioAgencia: "5000.00" });
    expect(resolverCostoSku("BASEX2", new Map([["BASE", base]]))).toEqual({ costoUnitario: "20000.00", origen: "combo_base", filaCargos: base });
    expect(resolverCostoSku("BASEX3", new Map([["BASE", base]]))).toEqual({ costoUnitario: "30000.00", origen: "combo_base", filaCargos: base });
    expect(resolverCostoSku("BASEX2", new Map([["BASE", fila(null)]]))).toEqual({ costoUnitario: null, origen: null, filaCargos: fila(null) });
    expect(resolverCostoSku("BASEX2", new Map())).toEqual({ costoUnitario: null, origen: null, filaCargos: undefined });
    // «BASE-X2»: la regla de siempre toma «BASE-» como base.
    expect(resolverCostoSku("BASE-X2", new Map([["BASE-", base]]))).toEqual({ costoUnitario: "20000.00", origen: "combo_base", filaCargos: base });
  });

  it("describirCombo", () => {
    expect(describirCombo("BASEX2")).toBe("BASE × 2");
    expect(describirCombo("FULANT5514X3-FULCHAS512X3")).toBe("FULANT5514 × 3 + FULCHAS512 × 3");
    expect(describirCombo("BASE")).toBeNull();
  });
});
