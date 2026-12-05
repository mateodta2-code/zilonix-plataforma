import { afterEach, describe, expect, it, vi } from "vitest";

// MED 8 / HIGH 2 (review de Pablo) — listarTodosLosItemsActivos toca
// Mercado Libre (lib/ml/cliente) y las 2 lecturas "frescas" tocan
// Postgres (dbComoEmpresa) — ninguno existe en este sandbox. Mismo
// patrón de mock que lib/trabajos/buscarPromocionesMultiCuenta.test.ts:
// una tabla "tx" mínima que devuelve lo programado por tabla.
const { listarItemsActivosMlMock } = vi.hoisted(() => ({ listarItemsActivosMlMock: vi.fn() }));
vi.mock("@/lib/ml/cliente", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ml/cliente")>();
  return { ...real, listarItemsActivosMl: listarItemsActivosMlMock };
});

const { filasPorTabla } = vi.hoisted(() => ({ filasPorTabla: new Map<unknown, unknown[]>() }));
vi.mock("@/db/empresa-context", () => ({
  dbComoEmpresa: async (_empresaId: string, fn: (tx: unknown) => unknown) => {
    const tx = {
      select: () => ({
        from: (tabla: unknown) => ({
          where: async () => filasPorTabla.get(tabla) ?? [],
        }),
      }),
    };
    return fn(tx);
  },
}));

import { costosSku, promocionesReglas } from "@/db/schema";
import {
  calcularCandidatosItem,
  descuentoFueraDeRangoPriceDiscount,
  fechasParaParticipar,
  leerPisoYCostoFresco,
  leerPisosYCostosFrescos,
  leerReglasFrescasCuenta,
  listarTodosLosItemsActivos,
  puedeSalirPorApi,
  REGLAS_POR_DEFECTO,
  TIPOS_SIN_ESCRITURA_API,
  type ItemConPromociones,
  type ReglasCuentaPromocion,
} from "./promociones";

const REGLAS_DEFECTO: ReglasCuentaPromocion = { descuentoMaximoPct: 20, participarCompartidas: false, igualarAlPiso: true };

function item(overrides: Partial<ItemConPromociones> = {}): ItemConPromociones {
  return {
    itemId: "MCO111",
    cuentaMlId: "cuenta-1",
    nickname: "Cuenta 1",
    tituloProducto: "Producto de prueba",
    thumbnail: "https://x/thumb.jpg",
    skuCodigo: "SKU-1",
    tieneVariantes: false,
    skuVariantesDistintas: false,
    promociones: [],
    ...overrides,
  };
}

// Rama feat-promociones — mismos 7 bugs reales ya resueltos en
// zilonix-os-web (docs/investigacion/promociones-mercado-libre.md,
// §7 de ese documento), portados como casos de prueba acá para no
// volver a pisarlos.
describe("calcularCandidatosItem — nombre y fechas de ML", () => {
  it("pasa name/start_date/finish_date solo si son texto no vacío; si no, null", () => {
    const [deal, pd] = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", id: "C1", status: "started", price: 90, original_price: 100, name: "11/11 Black Friday", start_date: "2026-11-05T00:00:00", finish_date: "2026-12-02T23:59:59" }, { type: "PRICE_DISCOUNT", status: "pending", price: 90, original_price: 100, name: "  ", start_date: "", finish_date: 5 }] }),
      REGLAS_DEFECTO, 50, 40
    );
    expect(deal).toMatchObject({ nombreMl: "11/11 Black Friday", fechaInicioMl: "2026-11-05T00:00:00", fechaFinMl: "2026-12-02T23:59:59" });
    expect(pd).toMatchObject({ nombreMl: null, fechaInicioMl: null, fechaFinMl: null });
  });
});

describe("calcularCandidatosItem — motor de reglas (rama feat-promociones)", () => {
  it("bug 1 — producto con variantes: SIEMPRE a mano, sin importar tipo/estado/piso", () => {
    const resultado = calcularCandidatosItem(
      item({ tieneVariantes: true, promociones: [{ type: "DEAL", status: "candidate", original_price: 100000, max_discounted_price: 90000 }] }),
      REGLAS_DEFECTO,
      80000,
      50000
    );
    expect(resultado[0].cumpleReglas).toBe(false);
    expect(resultado[0].accionSugerida).toBeNull();
    expect(resultado[0].motivoRevisarManual).toContain("variantes");
  });

  // Review de Pablo (PR #304) — motivo específico cuando las
  // variaciones tienen SKU distinto entre sí: distingue la causa real
  // (ambigüedad de SKU, nunca un único piso que calcular) del motivo
  // genérico de "tiene variantes".
  it("variantes con SKU distinto entre sí: motivo específico, sigue sin cumplir reglas igual que cualquier ítem con variantes", () => {
    const resultado = calcularCandidatosItem(
      item({ tieneVariantes: true, skuVariantesDistintas: true, skuCodigo: null, promociones: [{ type: "DEAL", status: "candidate", original_price: 100000 }] }),
      REGLAS_DEFECTO,
      null, // sin SKU único, nunca hay piso que buscar
      null
    );
    expect(resultado[0].cumpleReglas).toBe(false);
    expect(resultado[0].accionSugerida).toBeNull();
    expect(resultado[0].motivoRevisarManual).toContain("SKU distinto");
    expect(resultado[0].precioMinimo).toBeNull(); // el chip de precio mínimo queda oculto solo, nunca inventa un piso
  });

  it("variantes con el MISMO SKU (skuVariantesDistintas=false): motivo genérico de siempre, no el de SKU distinto", () => {
    const resultado = calcularCandidatosItem(
      item({ tieneVariantes: true, skuVariantesDistintas: false, promociones: [{ type: "DEAL", status: "candidate", original_price: 100000 }] }),
      REGLAS_DEFECTO,
      80000,
      50000
    );
    expect(resultado[0].motivoRevisarManual).not.toContain("SKU distinto");
    expect(resultado[0].motivoRevisarManual).toContain("variantes");
  });

  it("bug 5 — PRICE_DISCOUNT/LIGHTNING/SMART/UNHEALTHY_STOCK: solo_en_ml, nunca se intenta escribir", () => {
    for (const tipo of TIPOS_SIN_ESCRITURA_API) {
      const resultado = calcularCandidatosItem(
        item({ promociones: [{ type: tipo, status: "candidate", original_price: 100000 }] }),
        REGLAS_DEFECTO,
        80000,
        50000
      );
      expect(resultado[0].soloEnMl).toBe(true);
      expect(resultado[0].accionSugerida).toBeNull();
      expect(resultado[0].motivoRevisarManual).toContain(tipo);
    }
  });

  it("bug 7 (regla nueva de Mateo) — sin precio mínimo en costos_sku: bloqueado, nunca inventa un piso con el sugerido de ML", () => {
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "candidate", original_price: 100000, suggested_discounted_price: 85000 }] }),
      REGLAS_DEFECTO,
      null, // sin precio mínimo
      50000
    );
    expect(resultado[0].cumpleReglas).toBe(false);
    expect(resultado[0].accionSugerida).toBeNull();
    expect(resultado[0].precioSugerido).toBeNull();
    expect(resultado[0].motivoRevisarManual).toContain("precio mínimo");
  });

  it("bug 6 — el piso supera max_discounted_price de esa promoción puntual: revisar manual, nunca participa por debajo del piso", () => {
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "candidate", original_price: 100000, max_discounted_price: 70000 }] }),
      REGLAS_DEFECTO,
      80000, // piso por encima del máximo de 70000
      50000
    );
    expect(resultado[0].cumpleReglas).toBe(false);
    expect(resultado[0].accionSugerida).toBeNull();
    expect(resultado[0].motivoRevisarManual).toContain("máximo");
  });

  it("bug 4 — promoción compartida (+Meli): bloqueada por defecto (participarCompartidas=false)", () => {
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "candidate", original_price: 100000, meli_percentage: 10 }] }),
      REGLAS_DEFECTO,
      90000,
      50000
    );
    expect(resultado[0].esCompartida).toBe(true);
    expect(resultado[0].cumpleReglas).toBe(false);
    expect(resultado[0].motivoRevisarManual).toContain("compartida");
  });

  it("compartida con participarCompartidas=true en la cuenta: sí se calcula participar", () => {
    const reglas: ReglasCuentaPromocion = { ...REGLAS_DEFECTO, participarCompartidas: true };
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "candidate", original_price: 100000, meli_percentage: 10 }] }),
      reglas,
      90000,
      50000
    );
    expect(resultado[0].cumpleReglas).toBe(true);
    expect(resultado[0].accionSugerida).toBe("participar");
    expect(resultado[0].precioSugerido).toBe(90000);
  });

  it("tope de descuento — igualar al piso implica más del tope configurado: revisar manual", () => {
    const reglas: ReglasCuentaPromocion = { ...REGLAS_DEFECTO, descuentoMaximoPct: 15 };
    // Piso de 70000 sobre un original de 100000 = 30% de descuento, por encima del 15% configurado.
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "candidate", original_price: 100000 }] }),
      reglas,
      70000,
      40000
    );
    expect(resultado[0].cumpleReglas).toBe(false);
    expect(resultado[0].motivoRevisarManual).toContain("15%");
  });

  it("dentro del tope de descuento: participa, con ganancia estimada real contra el costo", () => {
    // Piso de 90000 sobre 100000 = 10%, dentro del tope de 20%.
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "candidate", original_price: 100000 }] }),
      REGLAS_DEFECTO,
      90000,
      50000
    );
    expect(resultado[0].cumpleReglas).toBe(true);
    expect(resultado[0].accionSugerida).toBe("participar");
    expect(resultado[0].precioSugerido).toBe(90000);
    expect(resultado[0].gananciaEstimada).toBe(40000);
  });

  it("igualar — una promoción ya confirmada por encima del piso se baja a igualarlo (tipo 'modificar')", () => {
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "started", price: 95000, original_price: 100000 }] }),
      REGLAS_DEFECTO,
      80000,
      50000
    );
    expect(resultado[0].cumpleReglas).toBe(true);
    expect(resultado[0].accionSugerida).toBe("modificar");
    expect(resultado[0].precioSugerido).toBe(80000);
  });

  it("igualarAlPiso=false en la cuenta: una promoción confirmada por encima del piso NO se toca", () => {
    const reglas: ReglasCuentaPromocion = { ...REGLAS_DEFECTO, igualarAlPiso: false };
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "started", price: 95000, original_price: 100000 }] }),
      reglas,
      80000,
      50000
    );
    expect(resultado[0].cumpleReglas).toBe(true);
    expect(resultado[0].accionSugerida).toBeNull();
    expect(resultado[0].precioSugerido).toBe(95000);
  });

  it("una promoción confirmada ya igual o por debajo del piso: cumple, sin acción", () => {
    const resultado = calcularCandidatosItem(
      item({ promociones: [{ type: "DEAL", status: "started", price: 75000, original_price: 100000 }] }),
      REGLAS_DEFECTO,
      80000,
      50000
    );
    expect(resultado[0].cumpleReglas).toBe(true);
    expect(resultado[0].accionSugerida).toBeNull();
  });

  it("varias promociones del mismo item: cada una se calcula de forma independiente", () => {
    const resultado = calcularCandidatosItem(
      item({
        promociones: [
          { type: "DEAL", status: "candidate", original_price: 100000 },
          { type: "LIGHTNING", status: "candidate", original_price: 100000 },
        ],
      }),
      REGLAS_DEFECTO,
      90000,
      50000
    );
    expect(resultado).toHaveLength(2);
    expect(resultado[0].accionSugerida).toBe("participar");
    expect(resultado[1].soloEnMl).toBe(true);
  });
});

describe("fechasParaParticipar — bug 3 (formato local Colombia, sin zona horaria)", () => {
  it("usa las fechas reales de la promoción cuando vienen, recortadas a 19 caracteres sin zona", () => {
    const resultado = fechasParaParticipar({ start_date: "2026-11-01T00:00:00-05:00", finish_date: "2026-11-30T23:59:59-05:00" });
    expect(resultado.fechaInicio).toBe("2026-11-01T00:00:00");
    expect(resultado.fechaFin).toBe("2026-11-30T23:59:59");
    expect(resultado.fechaInicio).not.toContain("-05:00");
  });

  it("sin fechas reales: hoy y fin de mes, en el mismo formato sin zona", () => {
    const resultado = fechasParaParticipar({});
    expect(resultado.fechaInicio).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00$/);
    expect(resultado.fechaFin).toMatch(/^\d{4}-\d{2}-\d{2}T23:59:59$/);
  });

  // Tarea "Promociones-Ajustes-1" — PRICE_DISCOUNT tiene vigencia
  // máxima de 14 días (doc oficial): "fin de mes" por defecto podía
  // superar eso fácil si se participa a principio de mes.
  it("PRICE_DISCOUNT sin fechas reales: nunca más de 14 días desde hoy, nunca fin de mes", () => {
    const resultado = fechasParaParticipar({ type: "PRICE_DISCOUNT" });
    const inicio = new Date(resultado.fechaInicio + "Z");
    const fin = new Date(resultado.fechaFin + "Z");
    const dias = Math.round((fin.getTime() - inicio.getTime()) / (24 * 60 * 60 * 1000));
    expect(dias).toBe(14); // hoy 00:00 hasta el día 14 a las 23:59:59 — 14 días de vigencia completos
  });

  it("PRICE_DISCOUNT con fechas reales de Mercado Libre: se respetan tal cual, nunca se recortan a 14 días", () => {
    const resultado = fechasParaParticipar({ type: "PRICE_DISCOUNT", start_date: "2026-11-01T00:00:00-05:00", finish_date: "2026-11-30T23:59:59-05:00" });
    expect(resultado.fechaFin).toBe("2026-11-30T23:59:59");
  });
});

describe("descuentoFueraDeRangoPriceDiscount — PRICE_DISCOUNT exige 5%-80% de descuento real", () => {
  it("tipos distintos de PRICE_DISCOUNT: nunca se frena (el rango 5-80% es propio de este tipo)", () => {
    expect(descuentoFueraDeRangoPriceDiscount("DEAL", 100000, 50000)).toBeNull();
  });

  it("dentro de rango (10%): null, nunca se frena", () => {
    expect(descuentoFueraDeRangoPriceDiscount("PRICE_DISCOUNT", 100000, 90000)).toBeNull();
  });

  it("por debajo del mínimo (2%): motivo claro, menciona el 5%", () => {
    const motivo = descuentoFueraDeRangoPriceDiscount("PRICE_DISCOUNT", 100000, 98000);
    expect(motivo).toContain("5%");
  });

  it("por encima del máximo (90%): motivo claro, menciona el 80%", () => {
    const motivo = descuentoFueraDeRangoPriceDiscount("PRICE_DISCOUNT", 100000, 10000);
    expect(motivo).toContain("80%");
  });

  it("sin precio original real: null, nunca inventa un porcentaje", () => {
    expect(descuentoFueraDeRangoPriceDiscount("PRICE_DISCOUNT", null, 90000)).toBeNull();
  });
});

// Rama fix-promociones-aprobadas-participando, punto 3 — investigado
// contra la doc oficial de ML (ver el comentario completo junto a
// TIPOS_SALIR_API en promociones.ts).
describe("puedeSalirPorApi — qué tipos permiten DELETE real (investigado contra la doc de ML)", () => {
  it("tipos confirmados con DELETE a nivel de ítem: true", () => {
    expect(puedeSalirPorApi("PRICE_DISCOUNT")).toBe(true);
    expect(puedeSalirPorApi("UNHEALTHY_STOCK")).toBe(true);
    expect(puedeSalirPorApi("PRE_NEGOTIATED")).toBe(true);
    expect(puedeSalirPorApi("SMART")).toBe(true);
    expect(puedeSalirPorApi("PRICE_MATCHING")).toBe(true);
    expect(puedeSalirPorApi("VOLUME")).toBe(true);
    expect(puedeSalirPorApi("MARKETPLACE_CAMPAIGN")).toBe(true);
    expect(puedeSalirPorApi("SELLER_COUPON_CAMPAIGN")).toBe(true);
  });

  // Tarea "Promociones-Ajustes-1" — bug real confirmado en staging:
  // DEAL es la "Campaña tradicional" (su página SÍ muestra un DELETE
  // real), no la Oferta del día real (que es DOD) — antes se
  // confundían los dos y se bloqueaba la salida de DEAL por error.
  it("DEAL (Campaña tradicional): true — su página de doc SÍ muestra un DELETE real", () => {
    expect(puedeSalirPorApi("DEAL")).toBe(true);
  });

  it("DOD (Oferta del día real) y LIGHTNING: false — una vez activa, la doc de ML dice que no se puede borrar, solo pausar", () => {
    expect(puedeSalirPorApi("DOD")).toBe(false);
    expect(puedeSalirPorApi("LIGHTNING")).toBe(false);
  });

  it("SELLER_CAMPAIGN: false — su DELETE real borra la campaña entera, no un ítem puntual", () => {
    expect(puedeSalirPorApi("SELLER_CAMPAIGN")).toBe(false);
  });

  it("un tipo no investigado/desconocido: false por default, nunca se asume que sí", () => {
    expect(puedeSalirPorApi("ALGO_NUEVO_QUE_ML_INVENTE")).toBe(false);
  });
});

describe("listarTodosLosItemsActivos — paginación sin tope fijo (MED 8, review de Pablo)", () => {
  afterEach(() => vi.clearAllMocks());

  it("una sola página, menos de 50 ids: termina ahí, catalogoIncompleto=false", async () => {
    listarItemsActivosMlMock.mockResolvedValue({ ids: ["MCO1", "MCO2"], totalCatalogo: 2 });
    const resultado = await listarTodosLosItemsActivos("111", "token");
    expect(resultado).toEqual({ ids: ["MCO1", "MCO2"], catalogoIncompleto: false });
  });

  it("varias páginas llenas hasta agotar el catálogo real: junta todas, catalogoIncompleto=false", async () => {
    const pagina1 = Array.from({ length: 50 }, (_, i) => `MCO${i}`);
    const pagina2 = Array.from({ length: 10 }, (_, i) => `MCO${50 + i}`);
    listarItemsActivosMlMock
      .mockResolvedValueOnce({ ids: pagina1, totalCatalogo: 60 })
      .mockResolvedValueOnce({ ids: pagina2, totalCatalogo: 60 });
    const resultado = await listarTodosLosItemsActivos("111", "token");
    expect(resultado.ids).toHaveLength(60);
    expect(resultado.catalogoIncompleto).toBe(false);
    expect(listarItemsActivosMlMock).toHaveBeenCalledTimes(2);
  });

  it("una página falla DESPUÉS de haber leído al menos una con éxito: corta ahí, catalogoIncompleto=true (nunca tira abajo toda la cuenta)", async () => {
    const pagina1 = Array.from({ length: 50 }, (_, i) => `MCO${i}`);
    listarItemsActivosMlMock.mockResolvedValueOnce({ ids: pagina1, totalCatalogo: 1000 }).mockRejectedValueOnce(new Error("ML no respondió"));
    const resultado = await listarTodosLosItemsActivos("111", "token");
    expect(resultado).toEqual({ ids: pagina1, catalogoIncompleto: true });
  });

  it("la primera página falla sin haber leído nada antes: el error se propaga (nunca se esconde)", async () => {
    listarItemsActivosMlMock.mockRejectedValueOnce(new Error("ML no respondió"));
    await expect(listarTodosLosItemsActivos("111", "token")).rejects.toThrow("ML no respondió");
  });
});

describe("leerReglasFrescasCuenta / leerPisosYCostosFrescos / leerPisoYCostoFresco — HIGH 2, review de Pablo (releer fresco, nunca el snapshot)", () => {
  afterEach(() => filasPorTabla.clear());

  it("leerReglasFrescasCuenta — sin fila en promociones_reglas: REGLAS_POR_DEFECTO", async () => {
    filasPorTabla.set(promocionesReglas, []);
    const reglas = await leerReglasFrescasCuenta("empresa-1", "cuenta-1");
    expect(reglas).toEqual(REGLAS_POR_DEFECTO);
  });

  it("leerReglasFrescasCuenta — con fila real: exactamente lo guardado, nunca el default", async () => {
    filasPorTabla.set(promocionesReglas, [{ descuentoMaximoPct: 10, participarCompartidas: true, igualarAlPiso: false }]);
    const reglas = await leerReglasFrescasCuenta("empresa-1", "cuenta-1");
    expect(reglas).toEqual({ descuentoMaximoPct: 10, participarCompartidas: true, igualarAlPiso: false });
  });

  it("leerPisosYCostosFrescos — batcheada, convierte los numeric de Postgres a number", async () => {
    filasPorTabla.set(costosSku, [
      { skuCodigo: "SKU-1", precioMinimoUnidad: "90000.00", costo: "50000.00" },
      { skuCodigo: "SKU-2", precioMinimoUnidad: null, costo: null },
    ]);
    const mapa = await leerPisosYCostosFrescos("empresa-1", ["SKU-1", "SKU-2", "SKU-3"]);
    expect(mapa.get("SKU-1")).toEqual({ precioMinimo: 90000, costo: 50000 });
    expect(mapa.get("SKU-2")).toEqual({ precioMinimo: null, costo: null });
    expect(mapa.has("SKU-3")).toBe(false); // sin costos_sku para ese SKU — nunca se inventa una fila
  });

  const base = { skuCodigo: "VITALAIRI", precioMinimoUnidad: "79900", precioMinimoComboX2: "119850", precioMinimoComboX3: "159800", costo: "15260" };

  it("SKU combo: VITALAIRIX3 usa el mínimo x3 y el costo × 3 de la base VITALAIRI", async () => {
    filasPorTabla.set(costosSku, [base]);
    const mapa = await leerPisosYCostosFrescos("empresa-1", ["VITALAIRIX3"]);
    expect(mapa.get("VITALAIRIX3")).toEqual({ precioMinimo: 159800, costo: 45780 });
  });

  it("SKU combo en minúsculas se normaliza: vitalairix2 → 119850, y el mapa responde por el SKU original", async () => {
    filasPorTabla.set(costosSku, [base]);
    const mapa = await leerPisosYCostosFrescos("empresa-1", ["vitalairix2"]);
    expect(mapa.get("vitalairix2")).toEqual({ precioMinimo: 119850, costo: 30520 });
  });

  it("la fila exacta gana sobre la base", async () => {
    filasPorTabla.set(costosSku, [base, { skuCodigo: "VITALAIRIX3", precioMinimoUnidad: "150000", precioMinimoComboX2: null, precioMinimoComboX3: null, costo: "40000" }]);
    const mapa = await leerPisosYCostosFrescos("empresa-1", ["VITALAIRIX3"]);
    expect(mapa.get("VITALAIRIX3")).toEqual({ precioMinimo: 150000, costo: 40000 });
  });

  it("base sin mínimo combo: sin piso (no se inventa), pero el costo sí sale de la base", async () => {
    filasPorTabla.set(costosSku, [{ ...base, precioMinimoComboX3: null }]);
    const mapa = await leerPisosYCostosFrescos("empresa-1", ["VITALAIRIX3"]);
    expect(mapa.get("VITALAIRIX3")).toEqual({ precioMinimo: null, costo: 45780 });
  });

  it("X1 y SKU sin X no son combo: no usan la base", async () => {
    filasPorTabla.set(costosSku, [base]);
    const mapa = await leerPisosYCostosFrescos("empresa-1", ["VITALAIRIX1", "VITALAIRIX01", "VITALAIRI2"]);
    expect(mapa.size).toBe(0);
  });

  // 3-dic-2026: X4 … X99 toman el costo de la base (misma regla que
  // Finanzas), pero NUNCA un piso inventado: la maestra solo trae mínimo
  // combo para X2/X3.
  it("X4, X25 y X99: costo base × N, sin precio mínimo", async () => {
    filasPorTabla.set(costosSku, [base]);
    const mapa = await leerPisosYCostosFrescos("empresa-1", ["VITALAIRIX4", "VITALAIRIX25", "VITALAIRIX99"]);
    expect(mapa.get("VITALAIRIX4")).toEqual({ precioMinimo: null, costo: 61040 });
    expect(mapa.get("VITALAIRIX25")).toEqual({ precioMinimo: null, costo: 381500 });
    expect(mapa.get("VITALAIRIX99")).toEqual({ precioMinimo: null, costo: 1510740 });
  });

  it("X25 con base sin costo: sin fila (no se inventa nada)", async () => {
    filasPorTabla.set(costosSku, [{ ...base, costo: null }]);
    const mapa = await leerPisosYCostosFrescos("empresa-1", ["VITALAIRIX25"]);
    expect(mapa.has("VITALAIRIX25")).toBe(false);
  });

  it("leerPisosYCostosFrescos — lista vacía: mapa vacío, nunca consulta la base", async () => {
    const mapa = await leerPisosYCostosFrescos("empresa-1", []);
    expect(mapa.size).toBe(0);
  });

  it("leerPisoYCostoFresco — sin skuCodigo: null/null sin consultar la base", async () => {
    const resultado = await leerPisoYCostoFresco("empresa-1", null);
    expect(resultado).toEqual({ precioMinimo: null, costo: null });
  });

  it("leerPisoYCostoFresco — con skuCodigo real: el piso/costo de ese SKU puntual", async () => {
    filasPorTabla.set(costosSku, [{ skuCodigo: "SKU-1", precioMinimoUnidad: "90000", costo: "50000" }]);
    const resultado = await leerPisoYCostoFresco("empresa-1", "SKU-1");
    expect(resultado).toEqual({ precioMinimo: 90000, costo: 50000 });
  });
});

describe("calcularCandidatosItem — modo sin piso (regla «Participar en todas», fix-promociones-todas-sin-piso)", () => {
  const candidata = (extra: Record<string, unknown> = {}) => item({ promociones: [{ type: "DEAL", status: "candidate", id: "promo-1", original_price: 100000, ...extra }] });

  it("sin piso y sin precio mínimo: candidato válido con el precio SUGERIDO por ML (no el piso)", () => {
    const [c] = calcularCandidatosItem(candidata({ suggested_discounted_price: 70000 }), REGLAS_DEFECTO, null, null, false);
    expect(c.cumpleReglas).toBe(true);
    expect(c.accionSugerida).toBe("participar");
    expect(c.precioSugerido).toBe(70000);
  });

  it("sin piso: no exige SKU — un ítem sin skuCodigo igual participa", () => {
    const [c] = calcularCandidatosItem({ ...candidata({ suggested_discounted_price: 70000 }), skuCodigo: null }, REGLAS_DEFECTO, null, null, false);
    expect(c.accionSugerida).toBe("participar");
  });

  it("sin piso y ML no da ningún precio sugerido: se omite con motivo claro, NUNCA se inventa un precio", () => {
    const [c] = calcularCandidatosItem(candidata(), REGLAS_DEFECTO, null, null, false);
    expect(c.cumpleReglas).toBe(false);
    expect(c.accionSugerida).toBeNull();
    expect(c.precioSugerido).toBeNull();
    expect(c.motivoRevisarManual).toContain("no sugiere un precio");
  });

  it("sin piso: el precio puede quedar bajo el costo (es el riesgo aceptado de «todas»)", () => {
    const [c] = calcularCandidatosItem(candidata({ suggested_discounted_price: 40000 }), REGLAS_DEFECTO, null, 50000, false);
    expect(c.accionSugerida).toBe("participar");
    expect(c.gananciaEstimada).toBe(-10000);
  });

  it("sin piso: no aplica el tope de % de la cuenta (descuento 60% con tope 20%)", () => {
    const [c] = calcularCandidatosItem(candidata({ suggested_discounted_price: 40000 }), REGLAS_DEFECTO, null, null, false);
    expect(c.cumpleReglas).toBe(true);
  });

  it("sin piso: el gate de «compartida» SÍ se respeta", () => {
    const [bloqueada] = calcularCandidatosItem(candidata({ suggested_discounted_price: 70000, meli_percentage: 10 }), REGLAS_DEFECTO, null, null, false);
    expect(bloqueada.cumpleReglas).toBe(false);
    expect(bloqueada.motivoRevisarManual).toContain("compartida");
    const [habilitada] = calcularCandidatosItem(candidata({ suggested_discounted_price: 70000, meli_percentage: 10 }), { ...REGLAS_DEFECTO, participarCompartidas: true }, null, null, false);
    expect(habilitada.accionSugerida).toBe("participar");
  });

  it("sin piso: se conservan variantes, tipos sin escritura y el máximo de la promoción", () => {
    const [variantes] = calcularCandidatosItem({ ...candidata({ suggested_discounted_price: 70000 }), tieneVariantes: true }, REGLAS_DEFECTO, null, null, false);
    expect(variantes.cumpleReglas).toBe(false);
    const [soloEnMl] = calcularCandidatosItem(item({ promociones: [{ type: "LIGHTNING", status: "candidate", original_price: 100000, suggested_discounted_price: 70000 }] }), REGLAS_DEFECTO, null, null, false);
    expect(soloEnMl.soloEnMl).toBe(true);
    expect(soloEnMl.cumpleReglas).toBe(false);
    const [sobreMaximo] = calcularCandidatosItem(candidata({ suggested_discounted_price: 95000, max_discounted_price: 90000 }), REGLAS_DEFECTO, null, null, false);
    expect(sobreMaximo.cumpleReglas).toBe(false);
    expect(sobreMaximo.motivoRevisarManual).toContain("máximo");
  });

  it("sin piso: PRICE_DISCOUNT fuera de 5–80% se frena, con el motivo del precio sugerido (no del piso de Finanzas)", () => {
    const [c] = calcularCandidatosItem(item({ promociones: [{ type: "PRICE_DISCOUNT", status: "candidate", original_price: 100000, suggested_discounted_price: 99000 }] }), REGLAS_DEFECTO, null, null, false);
    expect(c.cumpleReglas).toBe(false);
    expect(c.motivoRevisarManual).toContain("precio sugerido por Mercado Libre");
    expect(c.motivoRevisarManual).not.toContain("Finanzas");
  });

  it("sin piso: una promoción ya activa se deja como está (sin 'modificar')", () => {
    const [c] = calcularCandidatosItem(item({ promociones: [{ type: "DEAL", status: "started", price: 90000, original_price: 100000 }] }), REGLAS_DEFECTO, null, null, false);
    expect(c.cumpleReglas).toBe(true);
    expect(c.accionSugerida).toBeNull();
  });

  it("con piso (por defecto) todo sigue igual que antes: sin precio mínimo, bloquea; con piso, manda el piso", () => {
    const [sinPiso] = calcularCandidatosItem(candidata({ suggested_discounted_price: 70000 }), REGLAS_DEFECTO, null, null);
    expect(sinPiso.cumpleReglas).toBe(false);
    expect(sinPiso.motivoRevisarManual).toContain("Falta precio mínimo");
    const [conPiso] = calcularCandidatosItem(candidata({ suggested_discounted_price: 70000 }), REGLAS_DEFECTO, 90000, 50000, true);
    expect(conPiso.precioSugerido).toBe(90000);
  });
});

describe("Promo-D — caso del bug: piso (54000) por encima de max_discounted_price (46550), precio original 49000", () => {
  const caso = () =>
    item({ promociones: [{ type: "PRICE_DISCOUNT", status: "candidate", id: "p1", original_price: 49000, suggested_discounted_price: 46550, max_discounted_price: 46550 }] });

  it("«todas» (sin piso): marcable, con el precio sugerido por Mercado Libre y sin motivo del piso", () => {
    const [c] = calcularCandidatosItem(caso(), REGLAS_DEFECTO, 54000, 30000, false);
    expect(c.cumpleReglas).toBe(true);
    expect(c.accionSugerida).toBe("participar");
    expect(c.precioSugerido).toBe(46550);
    expect(c.motivoRevisarManual).toBeNull();
  });

  it("«tabla-maestra» (con piso): sigue bloqueado por el piso", () => {
    const [c] = calcularCandidatosItem(caso(), REGLAS_DEFECTO, 54000, 30000, true);
    expect(c.cumpleReglas).toBe(false);
    expect(c.motivoRevisarManual).toContain("54000");
  });
});
