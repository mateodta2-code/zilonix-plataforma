import { describe, expect, it, vi } from "vitest";

// Sin base: db/index.ts exige DATABASE_URL_APP al importarse.
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));

import {
  calcularMotivos,
  codigoConfirmado,
  MAXIMO_LOTE_ARCHIVAR,
  parsearFiltroArchivados,
  parsearIdsLote,
  resumenMotivosArchivar,
  resumenMotivosEliminar,
  rutaListaSku,
  textoAvisoArchivar,
  textoAvisoLote,
  textoMotivoArchivar,
  textoMotivoEliminar,
  type ResultadoLoteSku,
  type UsosSku,
} from "./archivar-sku";

const SIN_USO: UsosSku = { stockTotal: 0, kardex: false, ventas: false, publicacion: false, compras: false, kitsDueños: [], proyeccion: false };

// Refs #280 — Archivar / Eliminar SKU, sin base.
describe("archivar y eliminar SKU", () => {
  it("un SKU sin uso se puede eliminar y archivar", () => {
    expect(calcularMotivos(SIN_USO)).toEqual({ motivosEliminar: [], motivosArchivar: [] });
  });

  it("con historial no se elimina, pero sí se archiva", () => {
    const r = calcularMotivos({ ...SIN_USO, kardex: true, ventas: true, publicacion: true, compras: true, proyeccion: true });
    expect(r.motivosEliminar).toEqual(["kardex", "ventas", "publicacion", "compras", "proyeccion"]);
    expect(r.motivosArchivar).toEqual([]);
  });

  it("con stock no se elimina, pero sí se archiva", () => {
    const r = calcularMotivos({ ...SIN_USO, stockTotal: 3 });
    expect(r.motivosEliminar).toEqual(["stock"]);
    expect(r.motivosArchivar).toEqual([]);
  });

  it("aviso de stock al archivar: nada sin stock, singular y plural", () => {
    expect(textoAvisoArchivar(0)).toBeNull();
    expect(textoAvisoArchivar(1)).toBe("Tiene 1 unidad en stock. Se conservan y vuelven al desarchivar. Mientras esté archivado no aparece en listas ni selectores.");
    expect(textoAvisoArchivar(5)).toBe("Tiene 5 unidades en stock. Se conservan y vuelven al desarchivar. Mientras esté archivado no aparece en listas ni selectores.");
  });

  it("componente de un kit: nunca se elimina; se archiva solo si todos sus kits están archivados", () => {
    const vigente = calcularMotivos({ ...SIN_USO, kitsDueños: [{ archivado: true }, { archivado: false }] });
    expect(vigente.motivosEliminar).toEqual(["componente_kit"]);
    expect(vigente.motivosArchivar).toEqual(["componente_kit_vigente"]);
    const archivados = calcularMotivos({ ...SIN_USO, kitsDueños: [{ archivado: true }] });
    expect(archivados.motivosEliminar).toEqual(["componente_kit"]);
    expect(archivados.motivosArchivar).toEqual([]);
  });

  it("textos de los motivos para la pantalla", () => {
    expect(textoMotivoEliminar("kardex")).toBe("tiene movimientos en Trazabilidad");
    expect(textoMotivoEliminar("compras")).toBe("aparece en una orden de compra, recepción o devolución");
    expect(textoMotivoArchivar("componente_kit_vigente")).toBe("Es componente de un kit vigente: primero quítalo del kit o archiva el kit");
    expect(resumenMotivosEliminar(["ventas"])).toBe("No se puede eliminar: tiene ventas. Puedes archivarlo: sale de las listas y su historial se conserva.");
    expect(resumenMotivosEliminar(["stock", "kardex", "ventas"])).toBe(
      "No se puede eliminar: tiene stock en bodega, tiene movimientos en Trazabilidad y tiene ventas. Puedes archivarlo: sale de las listas y su historial se conserva."
    );
    expect(resumenMotivosEliminar([])).toBe("");
    expect(resumenMotivosArchivar(["componente_kit_vigente"])).toBe("Es componente de un kit vigente: primero quítalo del kit o archiva el kit.");
  });

  it("filtro ?archivados: solo «1» abre la vista de archivados", () => {
    expect(parsearFiltroArchivados("1")).toBe(true);
    expect(parsearFiltroArchivados(undefined)).toBe(false);
    expect(parsearFiltroArchivados("")).toBe(false);
    expect(parsearFiltroArchivados("true")).toBe(false);
    expect(parsearFiltroArchivados("0")).toBe(false);
  });

  it("confirmación con el código: sin distinguir mayúsculas ni espacios de los bordes", () => {
    expect(codigoConfirmado("FULLIN0001", "FULLIN0001")).toBe(true);
    expect(codigoConfirmado(" fullin0001 ", "FULLIN0001")).toBe(true);
    expect(codigoConfirmado("FULLIN0002", "FULLIN0001")).toBe(false);
    expect(codigoConfirmado("", "FULLIN0001")).toBe(false);
    expect(codigoConfirmado(null, "FULLIN0001")).toBe(false);
  });
});

// Refs #280 — archivar / desarchivar varios desde la selección de /panel/sku.
describe("archivar y desarchivar en lote", () => {
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const LOTE_VACIO: ResultadoLoteSku = { accion: "archivar", hechos: [], yaEstaban: [], fallidos: [], excedente: 0 };

  it("ids: únicos (sin distinguir mayúsculas), UUID válidos y sin espacios; lo inválido se ignora", () => {
    const id = uuid(1);
    expect(parsearIdsLote([id, ` ${id.toUpperCase()} `, "no-es-uuid", "", null, 5, uuid(2)])).toEqual({ ids: [id, uuid(2)], excedente: 0 });
    expect(parsearIdsLote([])).toEqual({ ids: [], excedente: 0 });
  });

  it("ids: tope de 25 (la página); el excedente no se procesa y se cuenta", () => {
    expect(MAXIMO_LOTE_ARCHIVAR).toBe(25);
    const r = parsearIdsLote(Array.from({ length: 30 }, (_, i) => uuid(i + 1)));
    expect(r.ids).toHaveLength(25);
    expect(r.ids[24]).toBe(uuid(25));
    expect(r.excedente).toBe(5);
  });

  it("aviso: nada elegido", () => {
    expect(textoAvisoLote(LOTE_VACIO)).toEqual({ clave: "error", mensaje: "No elegiste ningún producto." });
  });

  it("aviso: uno y varios, archivar y desarchivar", () => {
    expect(textoAvisoLote({ ...LOTE_VACIO, hechos: ["A-1"] })).toEqual({ clave: "ok", mensaje: "1 producto archivado. Su stock y su historial se conservan." });
    expect(textoAvisoLote({ ...LOTE_VACIO, hechos: ["A-1", "A-2", "A-3"] }).mensaje).toBe("3 productos archivados. Su stock y su historial se conservan.");
    expect(textoAvisoLote({ ...LOTE_VACIO, accion: "desarchivar", hechos: ["A-1", "A-2"] })).toEqual({ clave: "ok", mensaje: "2 productos desarchivados." });
  });

  it("aviso: mixto con bloqueados y ya archivados (éxito parcial)", () => {
    const r = textoAvisoLote({
      ...LOTE_VACIO,
      hechos: ["A-1", "A-2"],
      yaEstaban: ["A-3"],
      fallidos: [{ codigo: "COMP-1", motivo: "Es componente de un kit vigente: primero quítalo del kit o archiva el kit." }],
    });
    expect(r).toEqual({
      clave: "ok",
      mensaje:
        "2 productos archivados. Su stock y su historial se conservan. 1 ya estaba archivado (A-3). No se pudo archivar: COMP-1 (Es componente de un kit vigente: primero quítalo del kit o archiva el kit).",
    });
  });

  it("aviso: todos bloqueados es error; más de 5 fallidos se resumen; el excedente se avisa", () => {
    const fallidos = Array.from({ length: 7 }, (_, i) => ({ codigo: `K-${i + 1}`, motivo: "Bloqueado" }));
    const r = textoAvisoLote({ ...LOTE_VACIO, fallidos, excedente: 3 });
    expect(r.clave).toBe("error");
    expect(r.mensaje).toBe(
      "No se pudo archivar: K-1 (Bloqueado); K-2 (Bloqueado); K-3 (Bloqueado); K-4 (Bloqueado); K-5 (Bloqueado) y 2 más. Solo se procesan 25 por vez: 3 quedaron sin procesar."
    );
    expect(textoAvisoLote({ ...LOTE_VACIO, yaEstaban: ["A-1", "A-2"] })).toEqual({ clave: "ok", mensaje: "2 ya estaban archivados." });
  });

  it("ruta de vuelta: misma pestaña y filtros, solo parámetros de la lista blanca", () => {
    expect(rutaListaSku({})).toBe("/panel/sku");
    expect(rutaListaSku({ q: " taza ", tipo: "kit", orden: "codigo_asc", pagina: "3", archivados: "1" })).toBe(
      "/panel/sku?q=taza&tipo=kit&orden=codigo_asc&archivados=1&pagina=3"
    );
    expect(rutaListaSku({ pagina: "1", archivados: "0", tipo: "x'; drop", orden: "<script>" })).toBe("/panel/sku");
    expect(rutaListaSku({ q: "a&b=c" })).toBe("/panel/sku?q=a%26b%3Dc");
    expect(rutaListaSku({ q: "x".repeat(150) })).toBe(`/panel/sku?q=${"x".repeat(100)}`);
  });
});
