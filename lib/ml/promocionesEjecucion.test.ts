import { afterEach, describe, expect, it, vi } from "vitest";

// HIGH 2 (review de Pablo) — este módulo toca Postgres (dbComoEmpresa,
// para releer candidato/reglas/piso FRESCOS) y Mercado Libre
// (obtenerAccessTokenVigente, participar/modificarPromocionMl) —
// ninguno existe en este sandbox. Mismo patrón de mock que
// lib/trabajos/buscarPromocionesMultiCuenta.test.ts: una "tx" mínima
// que devuelve lo programado por tabla y registra cada update.
const { filasPorTabla, updatesRegistrados } = vi.hoisted(() => ({
  filasPorTabla: new Map<unknown, unknown[]>(),
  updatesRegistrados: [] as Record<string, unknown>[],
}));

vi.mock("@/db/empresa-context", () => ({
  dbComoEmpresa: async (_empresaId: string, fn: (tx: unknown) => unknown) => {
    const tx = {
      select: () => ({
        from: (tabla: unknown) => ({
          where: async () => filasPorTabla.get(tabla) ?? [],
        }),
      }),
      update: () => ({
        set: (valores: Record<string, unknown>) => ({
          where: async () => {
            updatesRegistrados.push(valores);
            return [];
          },
        }),
      }),
    };
    return fn(tx);
  },
}));

const { obtenerAccessTokenVigenteMock } = vi.hoisted(() => ({
  obtenerAccessTokenVigenteMock: vi.fn(async (_empresaId: string, _cuentaId: string) => "token-falso"),
}));
vi.mock("@/lib/ml/cuentas", () => ({ obtenerAccessTokenVigente: obtenerAccessTokenVigenteMock }));

const { participarPromocionMlMock, modificarPromocionMlMock } = vi.hoisted(() => ({
  participarPromocionMlMock: vi.fn(async (_itemId: string, _token: string, _body: { deal_price: number }) => ({ ok: true, status: 200, textoCrudo: "{}" })),
  modificarPromocionMlMock: vi.fn(async (_itemId: string, _token: string, _body: { deal_price: number }) => ({ ok: true, status: 200, textoCrudo: "{}" })),
}));
vi.mock("@/lib/ml/cliente", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ml/cliente")>();
  return { ...real, participarPromocionMl: participarPromocionMlMock, modificarPromocionMl: modificarPromocionMlMock };
});

import { costosSku, promocionesAcciones, promocionesCandidatos, promocionesReglas } from "@/db/schema";
import { calcularCandidatosItem, type ReglasCuentaPromocion } from "./promociones";
import { ejecutarLoteDeAcciones, precioCambioDemasiado, validarCalculado, validarCandidatoParaEscritura } from "./promocionesEjecucion";

type CandidatoFila = typeof promocionesCandidatos.$inferSelect;
type AccionFila = typeof promocionesAcciones.$inferSelect;

function candidato(overrides: Partial<CandidatoFila> = {}): CandidatoFila {
  return {
    id: "candidato-1",
    empresaId: "empresa-1",
    cuentaMlId: "cuenta-1",
    itemId: "MCO1",
    skuCodigo: "SKU-1",
    tituloProducto: "Producto",
    thumbnail: null,
    tieneVariantes: false,
    tipoPromocion: "DEAL",
    promotionIdMl: "promo-1",
    estadoMl: "candidate",
    esCompartida: false,
    soloEnMl: false,
    precioOriginal: "100000",
    precioActual: "100000",
    precioMinimo: "90000",
    precioSugerido: "90000",
    maxDiscountedPrice: null,
    gananciaEstimada: "40000",
    cumpleReglas: true,
    motivoRevisarManual: null,
    creadoTs: new Date(),
    actualizadoTs: new Date(),
    ...overrides,
  } as CandidatoFila;
}

function accion(overrides: Partial<AccionFila> = {}): AccionFila {
  return {
    id: "accion-1",
    empresaId: "empresa-1",
    cuentaMlId: "cuenta-1",
    itemId: "MCO1",
    tituloProducto: "Producto",
    tipoPromocion: "DEAL",
    promotionIdMl: "promo-1",
    accion: "participar",
    precioAntes: "100000",
    precioDespues: "90000",
    estado: "aceptada",
    aprobadoPor: "usuario-1",
    aprobadoTs: new Date(),
    ejecutadoPor: null,
    ejecutadoTs: null,
    modoSimulacion: false,
    resultadoMl: null,
    error: null,
    creadoTs: new Date(),
    ...overrides,
  } as AccionFila;
}

function reglasPorDefecto(overrides: Record<string, unknown> = {}) {
  return [{ descuentoMaximoPct: 20, participarCompartidas: false, igualarAlPiso: true, ...overrides }];
}

function costoFila(overrides: Record<string, unknown> = {}) {
  return [{ skuCodigo: "SKU-1", precioMinimoUnidad: "90000", costo: "50000", ...overrides }];
}

function limpiar() {
  filasPorTabla.clear();
  updatesRegistrados.length = 0;
  vi.clearAllMocks();
  obtenerAccessTokenVigenteMock.mockResolvedValue("token-falso");
  participarPromocionMlMock.mockResolvedValue({ ok: true, status: 200, textoCrudo: "{}" });
  modificarPromocionMlMock.mockResolvedValue({ ok: true, status: 200, textoCrudo: "{}" });
}

describe("validarCandidatoParaEscritura — HIGH 2 (review de Pablo): nunca confiar en el snapshot, todo se recalcula fresco", () => {
  afterEach(limpiar);

  it("candidato normal dentro de las reglas: ok, deal = piso fresco", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar");
    expect(resultado).toEqual({ ok: true, deal: 90000 });
  });

  it("producto con variantes: rechazado, sin importar que el snapshot diga cumpleReglas=true", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ tieneVariantes: true }), "participar");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("variantes");
  });

  it("tipo sin escritura por API (SMART): rechazado, nunca se intenta", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ tipoPromocion: "SMART" }), "participar");
    expect(resultado.ok).toBe(false);
  });

  // Tarea "Promociones-Ajustes-1" — bug real confirmado en staging:
  // PRICE_DISCOUNT SÍ se puede escribir por API (ver TIPOS_SIN_ESCRITURA_API,
  // lib/ml/promociones.ts) — antes se rechazaba acá por error.
  it("PRICE_DISCOUNT dentro del rango 5%-80% de descuento: SÍ se acepta", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila()); // piso 90000 sobre original 100000 = 10% de descuento
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ tipoPromocion: "PRICE_DISCOUNT" }), "participar");
    expect(resultado.ok).toBe(true);
    if (resultado.ok) expect(resultado.deal).toBe(90000);
  });

  it("PRICE_DISCOUNT fuera del rango 5%-80% (piso implica 85% de descuento): rechazado, con motivo claro", async () => {
    // Tope de cuenta relajado a 90% a propósito, para que el motivo
    // real de este rechazo sea el límite PROPIO de PRICE_DISCOUNT
    // (80%) y no el tope configurado de la cuenta.
    filasPorTabla.set(promocionesReglas, reglasPorDefecto({ descuentoMaximoPct: 90 }));
    filasPorTabla.set(costosSku, costoFila({ precioMinimoUnidad: "15000" })); // 85% de descuento sobre 100000
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ tipoPromocion: "PRICE_DISCOUNT" }), "participar");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("80%");
  });

  it("el piso cambió a null desde la búsqueda (SKU sin precio mínimo AHORA): rechazado, nunca usa el precioMinimo del snapshot", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, []); // ya no hay fila de costos_sku para este SKU
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("precio mínimo");
  });

  it("las reglas de la cuenta cambiaron (tope de descuento más chico): rechazado con las reglas FRESCAS, nunca las de cuando se buscó", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto({ descuentoMaximoPct: 5 })); // 100000->90000 es 10%, por encima del 5% nuevo
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar");
    expect(resultado.ok).toBe(false);
  });

  it("la acción solicitada ya no corresponde al estado actual (se pide 'participar' pero ya está 'started'): rechazado", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ estadoMl: "started", precioActual: "95000" }), "participar");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("ya no corresponde");
  });

  it("promoción compartida sin participarCompartidas en la cuenta: rechazada", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto({ participarCompartidas: false }));
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ esCompartida: true }), "participar");
    expect(resultado.ok).toBe(false);
  });

  it("LOW 10 — nunca ok con un deal <= 0, incluso si el motor lo deja pasar (piso en 0 + tope de descuento al máximo permitido)", async () => {
    // Con el piso en 0 y el tope de descuento de la cuenta en el
    // máximo (100%), calcularCandidatosItem NO bloquea (100% no es
    // "mayor que" 100%) y deja pasar precioSugerido=0 — el guard final
    // explícito de validarCandidatoParaEscritura es la última red que
    // nunca deja salir un deal_price inválido hacia Mercado Libre.
    filasPorTabla.set(promocionesReglas, reglasPorDefecto({ descuentoMaximoPct: 100 }));
    filasPorTabla.set(costosSku, costoFila({ precioMinimoUnidad: "0" }));
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ precioOriginal: "100000" }), "participar");
    expect(resultado.ok).toBe(false);
  });
});

// Rama feat-promociones-editar-precio, punto 1 — precio elegido a mano
// por un humano para ESTE producto puntual. El piso de Finanzas y el
// techo real de ML siguen sin negociarse; el tope de descuento de la
// cuenta (pensado para el flujo automático) SÍ se puede superar acá.
describe("validarCandidatoParaEscritura — precioElegido (rama feat-promociones-editar-precio)", () => {
  afterEach(limpiar);

  it("precio elegido dentro del rango (piso<=precio<=techo): ok, usa EXACTAMENTE ese precio, nunca el sugerido del motor", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila()); // piso 90000
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar", 95000);
    expect(resultado).toEqual({ ok: true, deal: 95000 });
  });

  it("precio elegido por debajo del piso: rechazado, el piso nunca se negocia", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila()); // piso 90000
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar", 85000);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("piso");
  });

  it("precio elegido por encima del techo real de ML (maxDiscountedPrice): rechazado", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ maxDiscountedPrice: "92000" }), "participar", 95000);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("máximo");
  });

  it("precio elegido por encima del precio original (sin maxDiscountedPrice): rechazado — nunca un 'descuento' más caro que hoy", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ precioOriginal: "100000", maxDiscountedPrice: null }), "participar", 150000);
    expect(resultado.ok).toBe(false);
  });

  // Review de Pablo (PR #307) — maxDiscountedPrice puede venir MÁS ALTO
  // que el precio de hoy (promoción vieja, precio subido después): el
  // techo real tiene que ser el más chico entre los dos, igual que la
  // UI (rangoEdicion, calculosFila.ts) — no maxDiscountedPrice ?? precioOriginal.
  it("maxDiscountedPrice mayor que el precio de hoy: el techo real es el precio de hoy (el más chico de los dos), rechazado por encima de ese", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura(
      "empresa-1",
      candidato({ precioOriginal: "100000", maxDiscountedPrice: "120000" }),
      "participar",
      110000
    );
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("máximo");
  });

  // Review de Pablo (PR #307) — un precio elegido con decimales (ej. un
  // input de texto mal parseado) nunca se redondea en silencio antes de
  // mandarlo a Mercado Libre.
  it("precio elegido con decimales (no es un entero): rechazado, nunca se redondea en silencio", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar", 95000.5);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("pesos enteros");
  });

  it("supera el tope de descuento de la cuenta: OK de todos modos — ese tope es para el flujo automático, no para una decisión humana explícita", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto({ descuentoMaximoPct: 1 })); // 100000->91000 es 9%, muy por encima del 1%
    filasPorTabla.set(costosSku, costoFila()); // piso 90000
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar", 91000);
    expect(resultado).toEqual({ ok: true, deal: 91000 });
  });

  it("sin precio mínimo (SKU sin costo cargado): rechazado igual, un precio elegido nunca inventa un piso", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, []);
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar", 95000);
    expect(resultado.ok).toBe(false);
  });

  it("promoción compartida sin participarCompartidas: rechazado igual, un precio elegido no sortea el gate de participación", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto({ participarCompartidas: false }));
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ esCompartida: true }), "participar", 95000);
    expect(resultado.ok).toBe(false);
  });

  it("producto con variantes: rechazado igual, sin importar el precio elegido", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ tieneVariantes: true }), "participar", 95000);
    expect(resultado.ok).toBe(false);
  });

  it("tipo sin escritura por API: rechazado igual, sin importar el precio elegido", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ tipoPromocion: "UNHEALTHY_STOCK" }), "participar", 95000);
    expect(resultado.ok).toBe(false);
  });

  it("precio elegido no finito (NaN): rechazado", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato(), "participar", NaN);
    expect(resultado.ok).toBe(false);
  });

  it("la acción ya no corresponde al estado actual: rechazado igual con precio elegido", async () => {
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    const resultado = await validarCandidatoParaEscritura("empresa-1", candidato({ estadoMl: "started" }), "participar", 95000);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toContain("ya no corresponde");
  });
});

describe("precioCambioDemasiado — MED 6 (review de Pablo): criterio documentado de deriva de precio", () => {
  it("sin dato de comparación (null de cualquier lado): nunca bloquea por sí solo", () => {
    expect(precioCambioDemasiado(null, 90000)).toBe(false);
    expect(precioCambioDemasiado(90000, null)).toBe(false);
  });

  it("diferencia chica (menos del 2%): no se considera demasiado", () => {
    expect(precioCambioDemasiado(100000, 101000)).toBe(false);
  });

  it("diferencia grande (más del 2%): se considera demasiado", () => {
    expect(precioCambioDemasiado(100000, 110000)).toBe(true);
  });

  it("precioAntes=0: cualquier cambio a distinto de 0 es demasiado", () => {
    expect(precioCambioDemasiado(0, 100)).toBe(true);
    expect(precioCambioDemasiado(0, 0)).toBe(false);
  });
});

describe("ejecutarLoteDeAcciones — HIGH 2 / MED 6 / LOW 11 (review de Pablo)", () => {
  afterEach(limpiar);

  it("caso feliz — participar: llama a Mercado Libre con EXACTAMENTE el precio aprobado (fila.precioDespues), revalidado fresco, y marca 'ejecutada'", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());

    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ precioDespues: "90000" })]);

    expect(participarPromocionMlMock).toHaveBeenCalledTimes(1);
    const [, , body] = participarPromocionMlMock.mock.calls[0]!;
    expect(body.deal_price).toBe(90000);
    expect(updatesRegistrados).toHaveLength(1);
    expect(updatesRegistrados[0]!.estado).toBe("ejecutada");
  });

  // Rama feat-promociones-editar-precio — lo que se lanza es el precio
  // QUE DE VERDAD SE APROBÓ (editado a mano o no), nunca uno distinto
  // recalculado de cero al momento de ejecutar — mientras siga siendo
  // válido contra el piso/techo frescos.
  it("precio aprobado editado a mano (distinto del que el motor recalcularía): se manda EXACTAMENTE ese, no el recalculado", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]); // el motor recalcularía 90000 (el piso)
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());

    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ precioDespues: "95000" })]); // aprobado a mano, distinto del piso

    expect(participarPromocionMlMock).toHaveBeenCalledTimes(1);
    const [, , body] = participarPromocionMlMock.mock.calls[0]!;
    expect(body.deal_price).toBe(95000);
  });

  it("precio aprobado que YA NO es válido (quedó por encima del techo real tras revalidar fresco): 'fallida', nunca llama a Mercado Libre", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato({ precioOriginal: "100000", maxDiscountedPrice: null })]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());

    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ precioDespues: "999999" })]);

    expect(participarPromocionMlMock).not.toHaveBeenCalled();
    expect(updatesRegistrados[0]!.estado).toBe("fallida");
  });

  // Punto 3 (rama fix-promociones-aprobar-no-ejecuta) — tope de
  // concurrencia real de 4 CUENTAS a la vez, nunca todas sin límite.
  it("nunca más de 4 cuentas ejecutando a la vez, con tope de concurrencia real (no secuencial)", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());

    let enVuelo = 0;
    let maximoEnVuelo = 0;
    participarPromocionMlMock.mockImplementation(async () => {
      enVuelo++;
      maximoEnVuelo = Math.max(maximoEnVuelo, enVuelo);
      await new Promise((r) => setTimeout(r, 5));
      enVuelo--;
      return { ok: true, status: 200, textoCrudo: "{}" };
    });

    const filas = Array.from({ length: 10 }, (_, i) => accion({ cuentaMlId: `cuenta-${i}`, precioDespues: "90000" }));
    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", filas);

    expect(participarPromocionMlMock).toHaveBeenCalledTimes(10);
    expect(maximoEnVuelo).toBeLessThanOrEqual(4);
    expect(maximoEnVuelo).toBeGreaterThan(1); // de verdad corrió en paralelo, no una cuenta por vez
  });

  // Punto 4 (rama fix-promociones-aprobar-no-ejecuta) — bug real
  // diagnosticado con el 400 de VITALCLOROFULL: el motivo real de
  // Mercado Libre (cause/message del cuerpo) tiene que quedar en
  // `error`, nunca el genérico "Mercado Libre respondió 400."
  it("cuando ML rechaza con un 400, `error` guarda el motivo real del cuerpo (cause/message), nunca el genérico", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    participarPromocionMlMock.mockResolvedValue({
      ok: false,
      status: 400,
      textoCrudo: JSON.stringify({ message: "Bad request", cause: [{ code: "deal_price.invalid", message: "deal_price must be between 50000 and 95000" }] }),
    });

    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ precioDespues: "90000" })]);

    expect(updatesRegistrados[0]!.estado).toBe("fallida");
    expect(updatesRegistrados[0]!.error).toBe("deal_price must be between 50000 and 95000");
  });

  it("cuando ML rechaza sin ningún cuerpo útil (no-JSON o sin cause/message): cae al genérico, nunca deja `error` vacío", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    participarPromocionMlMock.mockResolvedValue({ ok: false, status: 503, textoCrudo: "" });

    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ precioDespues: "90000" })]);

    expect(updatesRegistrados[0]!.estado).toBe("fallida");
    expect(updatesRegistrados[0]!.error).toBe("Mercado Libre respondió 503.");
  });

  it("'salir': nunca llama a Mercado Libre, queda 'fallida' con el motivo documentado (MED 4 / LOW 11)", async () => {
    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ accion: "salir" })]);
    expect(participarPromocionMlMock).not.toHaveBeenCalled();
    expect(modificarPromocionMlMock).not.toHaveBeenCalled();
    expect(updatesRegistrados[0]!.estado).toBe("fallida");
    expect(String(updatesRegistrados[0]!.error)).toContain("confirmado");
  });

  it("el candidato ya no existe (se cerró o cambió desde la búsqueda): 'fallida', nunca llama a Mercado Libre", async () => {
    filasPorTabla.set(promocionesCandidatos, []); // ya no hay fila para esta cuenta+item+tipo
    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion()]);
    expect(participarPromocionMlMock).not.toHaveBeenCalled();
    expect(updatesRegistrados[0]!.estado).toBe("fallida");
  });

  it("MED 6 — el precio fresco se movió más del umbral desde que se aprobó: 'fallida', nunca llama a Mercado Libre", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato({ precioActual: "130000" })]); // 100000 -> 130000, 30% de salto
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ precioAntes: "100000" })]);
    expect(participarPromocionMlMock).not.toHaveBeenCalled();
    expect(updatesRegistrados[0]!.estado).toBe("fallida");
    expect(String(updatesRegistrados[0]!.error)).toContain("cambió");
  });

  it("ya no cumple las reglas frescas al momento de ejecutar: 'fallida', nunca llama a Mercado Libre", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, []); // el piso desapareció justo antes de ejecutar
    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion()]);
    expect(participarPromocionMlMock).not.toHaveBeenCalled();
    expect(updatesRegistrados[0]!.estado).toBe("fallida");
  });

  it("Mercado Libre responde error: 'fallida' con el status real, nunca se pierde el motivo", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    participarPromocionMlMock.mockResolvedValue({ ok: false, status: 400, textoCrudo: "Invalid promotion type" });
    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion()]);
    expect(updatesRegistrados[0]!.estado).toBe("fallida");
    expect(String(updatesRegistrados[0]!.error)).toContain("400");
  });

  it("punto 5 — no se pudo obtener el token de la cuenta: TODAS las filas de esa cuenta quedan 'fallida', nunca se intenta llamar a ML", async () => {
    obtenerAccessTokenVigenteMock.mockRejectedValue(new Error("Token vencido, sin refresh válido."));
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ id: "accion-1" }), accion({ id: "accion-2", itemId: "MCO2" })]);
    expect(participarPromocionMlMock).not.toHaveBeenCalled();
    expect(updatesRegistrados).toHaveLength(2);
    expect(updatesRegistrados.every((u) => u.estado === "fallida")).toBe(true);
  });

  it("punto 5 — una cuenta falla, la OTRA cuenta sigue y se ejecuta bien (el corte es por cuenta, nunca global)", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    obtenerAccessTokenVigenteMock.mockImplementation(async (_empresaId: string, cuentaMlId: string) => {
      if (cuentaMlId === "cuenta-rota") throw new Error("Sin token.");
      return "token-falso";
    });

    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ cuentaMlId: "cuenta-rota" }), accion({ id: "accion-2", cuentaMlId: "cuenta-1" })]);

    expect(updatesRegistrados).toHaveLength(2);
    expect(updatesRegistrados.some((u) => u.estado === "ejecutada")).toBe(true);
    expect(updatesRegistrados.some((u) => u.estado === "fallida")).toBe(true);
  });

  it("dentro de la MISMA cuenta, una falla corta las siguientes acciones de esa cuenta (break), nunca sigue a ciegas", async () => {
    filasPorTabla.set(promocionesCandidatos, [candidato()]);
    filasPorTabla.set(promocionesReglas, reglasPorDefecto());
    filasPorTabla.set(costosSku, costoFila());
    participarPromocionMlMock.mockResolvedValueOnce({ ok: false, status: 500, textoCrudo: "error real" });

    await ejecutarLoteDeAcciones("empresa-1", "usuario-1", [accion({ id: "accion-1" }), accion({ id: "accion-2", itemId: "MCO2" })]);

    // Se detuvo después de la primera falla — nunca se llamó una segunda vez para esta misma cuenta.
    expect(participarPromocionMlMock).toHaveBeenCalledTimes(1);
    expect(updatesRegistrados).toHaveLength(1);
    expect(updatesRegistrados[0]!.estado).toBe("fallida");
  });
});

describe("validarCalculado — modo sin piso (fix-promociones-todas-sin-piso)", () => {
  const reglas: ReglasCuentaPromocion = { descuentoMaximoPct: 20, participarCompartidas: false, igualarAlPiso: true };
  const calcular = (promo: Record<string, unknown>, piso: number | null = 90000, aplicarPiso = true) =>
    calcularCandidatosItem(
      { itemId: "MCO1", cuentaMlId: "c1", nickname: "", tituloProducto: "P", thumbnail: null, skuCodigo: "SKU-1", tieneVariantes: false, skuVariantesDistintas: false, promociones: [{ type: "DEAL", status: "candidate", id: "p1", original_price: 100000, ...promo }] },
      reglas,
      piso,
      50000,
      aplicarPiso
    )[0];

  it("sin piso: acepta un precio bajo el costo/piso (ML sugiere 40.000, piso 90.000)", () => {
    const c = calcular({ suggested_discounted_price: 40000 }, 90000, false);
    expect(validarCalculado(c, 90000, reglas, "participar", undefined, false)).toEqual({ ok: true, deal: 40000 });
    expect(validarCalculado(c, null, reglas, "participar", undefined, false)).toEqual({ ok: true, deal: 40000 });
  });

  it("con piso: rechaza un precio por debajo del piso (igual que antes)", () => {
    const c = { ...calcular({ suggested_discounted_price: 40000 }, 90000, false) };
    const resultado = validarCalculado(c, 90000, reglas, "participar");
    expect(resultado.ok).toBe(false);
  });

  it("sin piso: el resto de frenos siguen — variantes, tipo sin escritura, no cumple reglas, acción vieja", () => {
    const base = calcular({ suggested_discounted_price: 70000 }, null, false);
    expect(validarCalculado({ ...base, tieneVariantes: true }, null, reglas, "participar", undefined, false).ok).toBe(false);
    expect(validarCalculado({ ...base, soloEnMl: true }, null, reglas, "participar", undefined, false).ok).toBe(false);
    expect(validarCalculado({ ...base, cumpleReglas: false, motivoRevisarManual: "x" }, null, reglas, "participar", undefined, false)).toEqual({ ok: false, motivo: "x" });
    expect(validarCalculado(base, null, reglas, "modificar", undefined, false).ok).toBe(false);
  });

  it("sin piso: un precio no válido (NaN / 0) nunca sale hacia Mercado Libre", () => {
    const base = calcular({ suggested_discounted_price: 70000 }, null, false);
    expect(validarCalculado({ ...base, precioSugerido: 0 }, null, reglas, "participar", undefined, false).ok).toBe(false);
    expect(validarCalculado({ ...base, precioSugerido: Number.NaN }, null, reglas, "participar", undefined, false).ok).toBe(false);
    expect(validarCalculado({ ...base, precioSugerido: null }, null, reglas, "participar", undefined, false).ok).toBe(false);
  });

  it("sin piso: PRICE_DISCOUNT fuera de 5–80% sigue frenado en la validación final", () => {
    const base = calcular({ type: "PRICE_DISCOUNT", suggested_discounted_price: 70000 }, null, false);
    // El motor ya lo dio por válido (30%); si el precio llegara a 99.000 (1%), la validación manual lo frena.
    const resultado = validarCalculado(base, null, reglas, "participar", 99000, false);
    expect(resultado.ok).toBe(false);
  });

  it("sin piso con precio elegido a mano: respeta el techo de la promoción pero no el piso", () => {
    const base = calcular({ suggested_discounted_price: 70000, max_discounted_price: 95000 }, null, false);
    expect(validarCalculado(base, null, reglas, "participar", 40000, false)).toEqual({ ok: true, deal: 40000 });
    expect(validarCalculado(base, null, reglas, "participar", 96000, false).ok).toBe(false);
  });
});

describe("tolerancia en compartidas bajo el piso (Promo-Tolerancia) — única excepción al piso", () => {
  const reglas: ReglasCuentaPromocion = { descuentoMaximoPct: 40, participarCompartidas: true, igualarAlPiso: true };
  // Piso 87.000, techo (max_discounted_price) 83.932, compartida.
  const calcular = (tolerancia: number | null, promo: Record<string, unknown> = {}, reglasCuenta = reglas) =>
    calcularCandidatosItem(
      { itemId: "MCO1", cuentaMlId: "c1", nickname: "", tituloProducto: "P", thumbnail: null, skuCodigo: "SKU-1", tieneVariantes: false, skuVariantesDistintas: false, promociones: [{ type: "DEAL", status: "candidate", id: "p1", original_price: 120000, meli_percentage: 5, max_discounted_price: 83932, ...promo }] },
      reglasCuenta,
      87000,
      50000,
      true,
      tolerancia
    )[0];

  it("(a) compartida, piso 87.000, techo 83.932, tolerancia 5.000: participa a 83.932 y validarCalculado lo acepta", () => {
    const c = calcular(5000);
    expect(c).toMatchObject({ cumpleReglas: true, accionSugerida: "participar", precioSugerido: 83932 });
    expect(validarCalculado(c, 87000, reglas, "participar", undefined, true, 5000)).toEqual({ ok: true, deal: 83932 });
    // También con el precio ya aprobado a mano (revalidación antes de escribir).
    expect(validarCalculado(c, 87000, reglas, "participar", 83932, true, 5000)).toEqual({ ok: true, deal: 83932 });
  });

  it("(b) tolerancia 3.000: no participa y el motivo dice que no cumple la tolerancia (alerta)", () => {
    const c = calcular(3000);
    expect(c.cumpleReglas).toBe(false);
    expect(c.motivoRevisarManual).toContain("No cumple tu regla de tolerancia");
    expect(c.noCumpleTolerancia).toBe(true);
    expect(validarCalculado(c, 87000, reglas, "participar", undefined, true, 3000).ok).toBe(false);
  });

  it("(c) no compartida, aunque esté dentro de la tolerancia: no participa", () => {
    const c = calcular(5000, { meli_percentage: 0 });
    expect(c.cumpleReglas).toBe(false);
    expect(validarCalculado(c, 87000, reglas, "participar", undefined, true, 5000).ok).toBe(false);
  });

  it("(d) sin regla: igual que hoy", () => {
    const c = calcular(null);
    expect(c.cumpleReglas).toBe(false);
    expect(c.motivoRevisarManual).toContain("no hay forma de participar sin quedar por debajo del piso");
  });

  // 4-dic-2026 (caso SOZSTORE, A CONFIRMAR con Mateo): la regla de
  // tolerancia guardada ya habilita las compartidas — el interruptor viejo
  // solo existe en la pantalla vieja. Sin tolerancia, sigue mandando el
  // interruptor.
  it("con participarCompartidas apagado, la tolerancia guardada habilita la compartida (acotada)", () => {
    const apagadas = { ...reglas, participarCompartidas: false };
    expect(calcular(5000, {}, apagadas).cumpleReglas).toBe(true);
    expect(calcular(3000, {}, apagadas).cumpleReglas).toBe(false);
    expect(calcular(null, {}, apagadas).cumpleReglas).toBe(false);
  });

  it("(e) validarCalculado rechaza un precio bajo el piso que no cumple todas las condiciones", () => {
    const c = calcular(5000);
    // Otro precio bajo el piso (no es el techo), aunque dentro de la tolerancia.
    expect(validarCalculado({ ...c, precioSugerido: 84500 }, 87000, reglas, "participar", undefined, true, 5000).ok).toBe(false);
    expect(validarCalculado(c, 87000, reglas, "participar", 84500, true, 5000).ok).toBe(false);
    // Sin tolerancia guardada.
    expect(validarCalculado(c, 87000, reglas, "participar", undefined, true, null).ok).toBe(false);
    expect(validarCalculado(c, 87000, reglas, "participar", 83932, true, null).ok).toBe(false);
    // Tolerancia menor que la diferencia.
    expect(validarCalculado(c, 87000, reglas, "participar", undefined, true, 3000).ok).toBe(false);
    // No compartida.
    expect(validarCalculado({ ...c, esCompartida: false }, 87000, reglas, "participar", undefined, true, 5000).ok).toBe(false);
    // Cuenta sin participarCompartidas y sin tolerancia guardada.
    expect(validarCalculado(c, 87000, { ...reglas, participarCompartidas: false }, "participar", undefined, true, null).ok).toBe(false);
  });

  it("validarCandidatoParaEscritura lee la tolerancia FRESCA de la cuenta (nunca del navegador) y la acepta", async () => {
    limpiar();
    filasPorTabla.set(promocionesReglas, [
      {
        cuentaMlId: "cuenta-1",
        descuentoMaximoPct: 40,
        participarCompartidas: true,
        igualarAlPiso: true,
        reglasAdicionalesJson: { version: 1, exclusiones: [], maximoDescuentoPct: null, maximoPorSku: [], ventanasFecha: [], toleranciaCompartidaBajoPiso: { monto: 5000 }, noEntendido: [] },
      },
    ]);
    filasPorTabla.set(costosSku, costoFila({ precioMinimoUnidad: "87000" }));
    const r = await validarCandidatoParaEscritura("empresa-1", candidato({ cuentaMlId: "cuenta-1", esCompartida: true, precioOriginal: "120000", precioActual: "120000", maxDiscountedPrice: "83932", estadoMl: "candidate" } as never), "participar");
    expect(r).toEqual({ ok: true, deal: 83932 });
  });
});

// 4-dic-2026 — caso FULMar5893: la tolerancia y el tope de % se miden con lo
// que RECIBE el vendedor (precio + aporte de ML), no con el precio final.
describe("compartidas: neto del vendedor (caso FULMar5893)", () => {
  const ORIGINAL = 109900;
  const pct = (pesos: number) => (pesos / ORIGINAL) * 100;
  const reglas: ReglasCuentaPromocion = { descuentoMaximoPct: 20, participarCompartidas: false, igualarAlPiso: true };
  const calcular = (tolerancia: number | null, promo: Record<string, unknown>) =>
    calcularCandidatosItem(
      { itemId: "MCO1", cuentaMlId: "c1", nickname: "", tituloProducto: "P", thumbnail: null, skuCodigo: "FULMar5893", tieneVariantes: false, skuVariantesDistintas: false, promociones: [{ type: "DEAL", status: "candidate", id: "p1", original_price: ORIGINAL, max_discounted_price: 87203, ...promo }] },
      reglas,
      89900,
      50000,
      true,
      tolerancia
    )[0];
  const propuesta1 = { meli_percentage: pct(2616), seller_percentage: pct(20081) };

  it("aporte ML 2.616: recibe 89.819 (81 bajo el piso), 18,3 % a cargo del vendedor → participa a 87.203", () => {
    const c = calcular(5000, propuesta1);
    expect(c.aporteMeli).toBe(2616);
    expect(c).toMatchObject({ cumpleReglas: true, accionSugerida: "participar", precioSugerido: 87203 });
    expect(validarCalculado(c, 89900, reglas, "participar", undefined, true, 5000)).toEqual({ ok: true, deal: 87203 });
  });

  it("tolerancia de 50 (menor que los 81 que faltan): no entra; validarCalculado tampoco deja escribir 87.203", () => {
    const c = calcular(50, propuesta1);
    expect(c.cumpleReglas).toBe(false);
    expect(validarCalculado({ ...calcular(5000, propuesta1) }, 89900, reglas, "participar", undefined, true, 50).ok).toBe(false);
  });

  it("aporte ML 3.924: recibe 91.127 (cubre el piso) → participa", () => {
    expect(calcular(5000, { meli_percentage: pct(3924), seller_percentage: pct(18773) })).toMatchObject({ cumpleReglas: true, precioSugerido: 87203 });
  });

  it("sin seller_percentage el aporte no se supone: 20,65 % supera el tope de 20 % → se revisa a mano", () => {
    const c = calcular(5000, { meli_percentage: pct(2616) });
    expect(c.aporteMeli).toBeNull();
    expect(c.cumpleReglas).toBe(false);
    expect(c.motivoRevisarManual).toContain("20%");
  });

  it("sin tolerancia guardada y sin el interruptor viejo: la compartida no entra", () => {
    expect(calcular(null, propuesta1).cumpleReglas).toBe(false);
  });
});

// 5-dic-2026 — SMART («Precio inteligente») entra si respeta el piso o la
// tolerancia: se acepta la propuesta de ML tal cual, nunca otro precio.
describe("SMART: aceptar la propuesta de Mercado Libre", () => {
  const ORIGINAL = 109900;
  const pct = (pesos: number) => (pesos / ORIGINAL) * 100;
  const reglas: ReglasCuentaPromocion = { descuentoMaximoPct: 20, participarCompartidas: false, igualarAlPiso: true };
  const calcular = (tolerancia: number | null, promo: Record<string, unknown> = {}) =>
    calcularCandidatosItem(
      {
        itemId: "MCO1", cuentaMlId: "c1", nickname: "", tituloProducto: "P", thumbnail: null, skuCodigo: "FULMar5893", tieneVariantes: false, skuVariantesDistintas: false,
        promociones: [{ type: "SMART", status: "candidate", id: "P-MCO1", offer_id: "CANDIDATE-MCO1-1", price: 87203, original_price: ORIGINAL, meli_percentage: pct(2616), seller_percentage: pct(20081), ...promo }],
      },
      reglas,
      89900,
      50000,
      true,
      tolerancia
    )[0];

  it("dentro de la tolerancia: participar al precio de ML, y validarCalculado lo deja pasar", () => {
    const c = calcular(5000);
    expect(c).toMatchObject({ soloEnMl: false, cumpleReglas: true, accionSugerida: "participar", precioSugerido: 87203, offerIdMl: "CANDIDATE-MCO1-1" });
    expect(validarCalculado(c, 89900, reglas, "participar", undefined, true, 5000)).toEqual({ ok: true, deal: 87203 });
  });

  it("validarCalculado nunca acepta otro precio, «modificar» ni sin offer_id", () => {
    const c = calcular(5000);
    expect(validarCalculado(c, 89900, reglas, "participar", 90000, true, 5000).ok).toBe(false);
    expect(validarCalculado({ ...c, precioSugerido: 90000 }, 89900, reglas, "participar", undefined, true, 5000).ok).toBe(false);
    expect(validarCalculado({ ...c, offerIdMl: null }, 89900, reglas, "participar", undefined, true, 5000).ok).toBe(false);
    expect(validarCalculado({ ...c, estadoMl: "started", accionSugerida: "modificar" }, 89900, reglas, "modificar", undefined, true, 5000).ok).toBe(false);
  });

  it("fuera de la tolerancia: no entra y queda marcada para la alerta", () => {
    const c = calcular(50);
    expect(c.cumpleReglas).toBe(false);
    expect(c.noCumpleTolerancia).toBe(true);
    expect(c.motivoRevisarManual).toContain("No cumple tu regla de tolerancia");
  });

  it("sin tolerancia ni interruptor: la compartida no entra; con precio ≥ piso y el interruptor, sí", () => {
    expect(calcular(null).cumpleReglas).toBe(false);
    const c = calcularCandidatosItem(
      { itemId: "MCO1", cuentaMlId: "c1", nickname: "", tituloProducto: "P", thumbnail: null, skuCodigo: "S", tieneVariantes: false, skuVariantesDistintas: false, promociones: [{ type: "SMART", status: "candidate", id: "P", offer_id: "CANDIDATE-1", price: 95000, original_price: ORIGINAL, meli_percentage: 2, seller_percentage: 5.6 }] },
      { ...reglas, participarCompartidas: true },
      89900,
      50000
    )[0];
    expect(c).toMatchObject({ cumpleReglas: true, accionSugerida: "participar", precioSugerido: 95000 });
  });

  it("sin offer_id: se omite con motivo claro", () => {
    expect(calcular(5000, { offer_id: undefined }).motivoRevisarManual).toContain("no mandó el id de la oferta");
  });
});
