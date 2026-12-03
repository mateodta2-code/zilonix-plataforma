import { describe, expect, it } from "vitest";
import { codigosComboDeBase, parsearComboEntero } from "@/lib/sku/combo";
import { clasificarCombo, parsearComboMulti } from "./sku-combo";

// Issue #128 — formatos reales de combo en sku_ml (captura de Sharel).
describe("parsearComboMulti", () => {
  it("un producto con X2/X3", () => {
    expect(parsearComboMulti("FULANT5514X2")).toEqual([{ codigoBase: "FULANT5514", cantidad: 2 }]);
    expect(parsearComboMulti("BASEX3")).toEqual([{ codigoBase: "BASE", cantidad: 3 }]);
  });

  it("varios productos unidos con guion, cada uno con su cantidad", () => {
    expect(parsearComboMulti("FULANT5514X3-FULCHAS512X3")).toEqual([
      { codigoBase: "FULANT5514", cantidad: 3 },
      { codigoBase: "FULCHAS512", cantidad: 3 },
    ]);
    expect(parsearComboMulti("FULREP5517X2-FULRES5498X2")).toEqual([
      { codigoBase: "FULREP5517", cantidad: 2 },
      { codigoBase: "FULRES5498", cantidad: 2 },
    ]);
  });

  it("parte sin sufijo = cantidad 1; acepta X2 a X9", () => {
    expect(parsearComboMulti("AAA-BBBX9")).toEqual([
      { codigoBase: "AAA", cantidad: 1 },
      { codigoBase: "BBB", cantidad: 9 },
    ]);
    expect(parsearComboMulti("AAA-BBB")).toEqual([
      { codigoBase: "AAA", cantidad: 1 },
      { codigoBase: "BBB", cantidad: 1 },
    ]);
  });

  it("no es combo: una sola parte sin X≥2", () => {
    for (const sku of ["BASE", "BASEX1", "BASEX01", "BASEX09", "BASEX100", "AGUJA2", "X25"]) expect(parsearComboMulti(sku), sku).toBeNull();
  });

  it("X10 a X99 (Sharel, 3-dic-2026): FULBEN5952X25 y BASEX12", () => {
    expect(parsearComboMulti("FULBEN5952X25")).toEqual([{ codigoBase: "FULBEN5952", cantidad: 25 }]);
    expect(parsearComboMulti("BASEX12")).toEqual([{ codigoBase: "BASE", cantidad: 12 }]);
    expect(parsearComboMulti("BASEX10")).toEqual([{ codigoBase: "BASE", cantidad: 10 }]);
    expect(parsearComboMulti("BASEX99")).toEqual([{ codigoBase: "BASE", cantidad: 99 }]);
  });

  it("PX2 da base P; X2 sola no tiene base", () => {
    expect(parsearComboMulti("PX2")).toEqual([{ codigoBase: "P", cantidad: 2 }]);
    expect(parsearComboMulti("X2")).toBeNull();
  });

  it("casos de Sharel (Refs #128): VITABISGLICINATOX2, X25 dentro de un combo, INV-1", () => {
    expect(parsearComboMulti("VITABISGLICINATOX2")).toEqual([{ codigoBase: "VITABISGLICINATO", cantidad: 2 }]);
    expect(parsearComboMulti("FOOX25-BARX2")).toEqual([
      { codigoBase: "FOO", cantidad: 25 },
      { codigoBase: "BAR", cantidad: 2 },
    ]);
    expect(parsearComboMulti("INV-1")).toEqual([
      { codigoBase: "INV", cantidad: 1 },
      { codigoBase: "1", cantidad: 1 },
    ]);
  });

  it("guiones dobles, al inicio o al final, y vacíos: null", () => {
    for (const sku of ["AX2--BX2", "-AX2", "AX2-", "-", "", "   ", null, undefined]) expect(parsearComboMulti(sku), String(sku)).toBeNull();
  });

  it("normaliza espacios y mayúsculas, y suma bases repetidas", () => {
    expect(parsearComboMulti(" basex2 ")).toEqual([{ codigoBase: "BASE", cantidad: 2 }]);
    expect(parsearComboMulti("AX2-A")).toEqual([{ codigoBase: "A", cantidad: 3 }]);
  });
});

describe("clasificarCombo", () => {
  const sku = (id: string, codigo: string, extra: { esKit?: boolean; archivado?: boolean } = {}) =>
    [codigo, { id, codigo, esKit: extra.esKit ?? false, archivadoEn: extra.archivado ? new Date() : null }] as const;

  it("listo: todos los componentes existen como SKU simple", () => {
    const m = new Map([sku("1", "A"), sku("2", "B")]);
    expect(clasificarCombo("AX2-BX3", m)).toEqual({
      estado: "listo",
      componentes: [
        { codigoBase: "A", cantidad: 2, skuId: "1" },
        { codigoBase: "B", cantidad: 3, skuId: "2" },
      ],
    });
  });

  it("ya existe: hay un SKU con el código completo (aunque falten bases)", () => {
    const m = new Map([sku("9", "AX2")]);
    expect(clasificarCombo("AX2", m)).toMatchObject({ estado: "ya_existe", skuId: "9" });
  });

  it("falta base: lista los códigos que faltan, archivados o kits", () => {
    const m = new Map([sku("1", "A"), sku("2", "B", { esKit: true }), sku("3", "C", { archivado: true })]);
    const c = clasificarCombo("AX2-BX2-CX2-DX2", m);
    expect(c.estado).toBe("falta_base");
    expect(c.estado === "falta_base" && c.faltantes).toEqual(["B (es kit, no SKU simple)", "C (archivado)", "D"]);
  });

  it("el código completo archivado no se enlaza", () => {
    const m = new Map([sku("9", "AX2", { archivado: true }), sku("1", "A")]);
    expect(clasificarCombo("AX2", m).estado).toBe("falta_base");
  });

  it("falta en inventario: las bases que no están en skus sí están en la maestra", () => {
    const m = new Map([sku("1", "A")]);
    expect(clasificarCombo("AX3-BX3", m, new Set(["A", "B"]))).toEqual({
      estado: "falta_inventario",
      componentes: [
        { codigoBase: "A", cantidad: 3, skuId: "1" },
        { codigoBase: "B", cantidad: 3, skuId: null },
      ],
      aCrear: ["B"],
    });
    // Ninguna en skus, todas en la maestra (tienda sin inventario de esas bases).
    expect(clasificarCombo("INV-1", new Map(), new Set(["INV", "1"]))).toMatchObject({ estado: "falta_inventario", aCrear: ["INV", "1"] });
  });

  it("falta base: alguna base no está en la maestra (aunque otras sí)", () => {
    const c = clasificarCombo("AX2-BX2", new Map(), new Set(["A"]));
    expect(c).toMatchObject({ estado: "falta_base", faltantes: ["B"] });
  });

  it("un código con guion sin sufijo y sin ninguna base conocida no es combo", () => {
    expect(clasificarCombo("INV-1", new Map()).estado).toBe("no_es_combo");
    expect(clasificarCombo("PX2", new Map()).estado).toBe("falta_base");
  });
});

describe("codigosComboDeBase", () => {
  it("BASEX2 … BASEX99, y cada uno vuelve a BASE × n con parsearComboMulti", () => {
    const codigos = codigosComboDeBase("FULBEN5952");
    expect(codigos).toHaveLength(98);
    expect(codigos[0]).toBe("FULBEN5952X2");
    expect(codigos).toContain("FULBEN5952X25");
    expect(codigos.at(-1)).toBe("FULBEN5952X99");
    for (const [i, c] of codigos.entries()) expect(parsearComboMulti(c), c).toEqual([{ codigoBase: "FULBEN5952", cantidad: i + 2 }]);
  });
});

describe("parsearComboEntero", () => {
  it("lee el SKU entero sin partir por guion: BASE-9X2 y BASE-9X25 son BASE-9 × N", () => {
    expect(parsearComboEntero("BASE-9X2")).toEqual({ codigoBase: "BASE-9", cantidad: 2 });
    expect(parsearComboEntero("BASE-9X25")).toEqual({ codigoBase: "BASE-9", cantidad: 25 });
    expect(parsearComboEntero("FULBEN5952X25")).toEqual({ codigoBase: "FULBEN5952", cantidad: 25 });
    for (const sku of ["BASE-9", "BASEX1", "BASEX01", "BASEX100", "X25", "AGUJA2"]) expect(parsearComboEntero(sku), sku).toBeNull();
  });
});
