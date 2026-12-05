import { describe, expect, it } from "vitest";
import { armarDetalleVentas, type TotalesDetalle } from "./detalle-ventas";
import { aCentavos, calcularUtilidadVenta, desdeCentavos } from "./utilidad-venta";
import {
  armarAlertaVentasSinCosto,
  armarVentaEntrada,
  hrefVentasUtilidad,
  mesActualBogota,
  normalizarBusqueda,
  ventaCoincideBusqueda,
  porcentajeVentasConCosto,
  RANGO_MAXIMO_DIAS,
  RANGO_MAXIMO_DIAS_FINANZAS,
  resolverRangoVentas,
  resumirPorCuenta,
  type CabeceraVentaFila,
  type LineaVentaFila,
} from "./ventas-pantalla";

// Issue #131 (Z-FIN-09, Parte A) — piezas puras de la pantalla de ventas:
// armado de la entrada del motor, resumen por cuenta y rango de fechas.

function cabecera(extra: Partial<CabeceraVentaFila> = {}): CabeceraVentaFila {
  return {
    pedidoId: "p1",
    cuentaMlId: "c1",
    formaEntrega: "agencia",
    fechaCreacion: new Date("2026-10-20T15:00:00Z"),
    fechaPagoAprobado: new Date("2026-10-21T15:00:00Z"),
    valorVenta: "100000.00",
    comisionMl: "12000.00",
    fleteMl: "5000.00",
    empaqueCongelado: "2000.00",
    envioAgenciaCongelado: "3000.00",
    ...extra,
  };
}

function linea(n: number, extra: Partial<LineaVentaFila> = {}): LineaVentaFila {
  return { linea: n, cantidad: 1, valorLinea: "50000.00", costoCongelado: "20000.00", empaqueCongelado: "1000.00", envioCongelado: "1500.00", ...extra };
}

// Una venta ya calculada, lista para armarDetalleVentas. Sin empaque ni
// envío por línea: el motor reparte los del paquete.
function ventaDetalle(c: CabeceraVentaFila, lineas: LineaVentaFila[], nickname: string) {
  const sinPorLinea = lineas.map((l) => ({ ...l, empaqueCongelado: null, envioCongelado: null }));
  return {
    resultado: calcularUtilidadVenta(armarVentaEntrada(c, sinPorLinea, []).entrada),
    estado: "paid",
    cancelada: false,
    fecha_creacion: c.fechaCreacion,
    fecha_despacho: null,
    fecha_entrega: null,
    cuenta_nickname: nickname,
    lineas: lineas.map((l) => ({ linea: l.linea, titulo: `Producto ${l.linea}`, sku_codigo: `SKU-${l.linea}` })),
  };
}

const COLUMNAS_MONTO = ["recaudo", "recaudo_sin_costo", "comision_ml", "flete_ml", "costo_producto", "empaque", "envio", "utilidad"] as const;
const COLUMNAS_CONTEO = ["ventas", "ventas_sin_costo", "cantidad"] as const;

function sumarColumna(totales: TotalesDetalle[], columna: (typeof COLUMNAS_MONTO)[number]): string {
  return desdeCentavos(totales.reduce((s, t) => s + aCentavos(t[columna]), BigInt(0)));
}

describe("armarVentaEntrada (issue #131 Parte A)", () => {
  it("valor_venta tal cual; sin fecha de pago usa la de creación; comisión y flete vacíos → 0 con aviso", () => {
    const { entrada, avisos } = armarVentaEntrada(
      cabecera({ fechaPagoAprobado: null, comisionMl: null, fleteMl: null }),
      [linea(1, { valorLinea: "100000.00" })],
      []
    );
    expect(entrada.valor_venta).toBe("100000.00");
    expect(entrada.fecha_pago_aprobado).toEqual(new Date("2026-10-20T15:00:00Z"));
    expect(entrada.comision_ml).toBe("0.00");
    expect(entrada.flete_ml).toBe("0.00");
    expect(avisos).toEqual(["comision_sin_dato", "flete_sin_dato"]);
  });

  it("líneas con empaque/envío completos van todas; una foto a medias no pasa ninguna y el motor reparte", () => {
    const completa = armarVentaEntrada(cabecera(), [linea(2, { empaqueCongelado: "1000.00", envioCongelado: "1500.00" }), linea(1)], []);
    expect(completa.avisos).toEqual([]);
    expect(completa.entrada.lineas.map((l) => [l.linea, l.empaque_congelado, l.envio_congelado])).toEqual([
      [1, "1000.00", "1500.00"],
      [2, "1000.00", "1500.00"],
    ]);

    const aMedias = armarVentaEntrada(cabecera(), [linea(1), linea(2, { empaqueCongelado: null, envioCongelado: null })], []);
    expect(aMedias.entrada.lineas.every((l) => !("empaque_congelado" in l) && !("envio_congelado" in l))).toBe(true);
    // El motor reparte el valor del paquete por peso, con suma exacta.
    const resultado = calcularUtilidadVenta(aMedias.entrada);
    expect(resultado.lineas.map((l) => l.empaque.valor)).toEqual(["1000.00", "1000.00"]);
    expect(resultado.lineas.map((l) => l.envio.valor)).toEqual(["1500.00", "1500.00"]);
  });

  it("pasa también las correcciones anuladas: el motor solo usa la activa", () => {
    const { entrada } = armarVentaEntrada(cabecera(), [linea(1, { valorLinea: "100000.00", empaqueCongelado: "2000.00", envioCongelado: "3000.00" })], [
      { linea: 1, campo: "costo_producto", valorNuevo: "5000.00", anuladaTs: new Date("2026-10-22T10:00:00Z") },
      { linea: 1, campo: "costo_producto", valorNuevo: "8000.00", anuladaTs: null },
    ]);
    expect(entrada.correcciones).toHaveLength(2);
    expect(calcularUtilidadVenta(entrada).costo_producto).toEqual({ valor: "8000.00", origen: "corregido" });
  });
});

describe("resumirPorCuenta (issue #131 Parte A)", () => {
  // Dos días, dos cuentas, una venta sin costo y centavos que no dividen
  // parejo.
  const ventas = [
    ventaDetalle(cabecera({ pedidoId: "a1", cuentaMlId: "ca", valorVenta: "33333.33", comisionMl: "3999.99" }), [linea(1, { valorLinea: "33333.33" })], "Mateo"),
    ventaDetalle(
      cabecera({ pedidoId: "a2", cuentaMlId: "ca", fechaCreacion: new Date("2026-10-21T15:00:00Z"), valorVenta: "70000.01" }),
      [linea(1, { valorLinea: "35000.00" }), linea(2, { valorLinea: "35000.01" })],
      "Mateo"
    ),
    ventaDetalle(cabecera({ pedidoId: "b1", cuentaMlId: "cb" }), [linea(1, { valorLinea: "100000.00", costoCongelado: null })], "Rafa"),
    ventaDetalle(
      cabecera({ pedidoId: "b2", cuentaMlId: "cb", fechaCreacion: new Date("2026-10-21T16:00:00Z"), valorVenta: "12345.67" }),
      [linea(1, { valorLinea: "12345.67", costoCongelado: "0.00" })],
      "Rafa"
    ),
  ];
  const detalle = armarDetalleVentas(ventas, { agruparPor: "creacion" });
  const resumen = resumirPorCuenta(detalle);

  it("cada cuenta cuadra al centavo con la suma de sus filas en todos los días, y las cuentas suman el total", () => {
    expect(resumen.map((r) => r.nickname)).toEqual(["Mateo", "Rafa"]);
    for (const r of resumen) {
      const deLaCuenta = detalle.dias.flatMap((d) => d.cuentas.filter((c) => c.cuenta_ml_id === r.cuenta_ml_id).map((c) => c.totales));
      expect(deLaCuenta).toHaveLength(2);
      for (const col of COLUMNAS_MONTO) expect(r.totales[col], col).toBe(sumarColumna(deLaCuenta, col));
      for (const col of COLUMNAS_CONTEO) expect(r.totales[col], col).toBe(deLaCuenta.reduce((s, t) => s + t[col], 0));
    }
    const totales = resumen.map((r) => r.totales);
    for (const col of COLUMNAS_MONTO) expect(sumarColumna(totales, col), col).toBe(detalle.total[col]);
    for (const col of COLUMNAS_CONTEO) expect(totales.reduce((s, t) => s + t[col], 0), col).toBe(detalle.total[col]);
  });

  it("% de ventas con costo: un costo 0.00 puesto a propósito cuenta como con costo y no lleva alerta", () => {
    const rafa = resumen.find((r) => r.nickname === "Rafa")!;
    expect(rafa.totales.ventas).toBe(2);
    expect(rafa.totales.ventas_sin_costo).toBe(1);
    expect(rafa.porcentaje_ventas_con_costo).toBe("50.00");
    expect(ventas.find((v) => v.resultado.pedido_id === "b2")!.resultado.avisos).not.toContain("sin_costo");
    expect(resumen.find((r) => r.nickname === "Mateo")!.porcentaje_ventas_con_costo).toBe("100.00");
    expect(porcentajeVentasConCosto(detalle.total)).toBe("75.00");
    expect(porcentajeVentasConCosto({ ventas: 0, ventas_sin_costo: 0 })).toBeNull();
  });

  it("los porcentajes se recalculan sobre las sumas (nunca se suman porcentajes)", () => {
    const mateo = resumen.find((r) => r.nickname === "Mateo")!;
    // % ML = comisión ÷ recaudo; el flete no entra.
    // 15999.99 ÷ 103333.34 = 15,48 %; promediar los dos días daría otra cifra.
    expect(mateo.totales.porcentaje_ml).toBe("15.48");
    expect(mateo.totales.recaudo).toBe("103333.34");
    expect(mateo.totales.comision_ml).toBe("15999.99");
  });
});

describe("resolverRangoVentas (issue #131 Parte A)", () => {
  it("sin fechas: el mes en curso de Bogotá, aunque en UTC ya sea el mes siguiente", () => {
    // 31-oct 22:00 en Bogotá = 1-nov 03:00 UTC.
    const ahora = new Date("2026-11-01T03:00:00Z");
    expect(mesActualBogota(ahora)).toEqual({ desde: "2026-10-01", hasta: "2026-10-31" });
    const { rango } = resolverRangoVentas(undefined, undefined, ahora);
    expect(rango?.inicio.toISOString()).toBe("2026-10-01T05:00:00.000Z");
    expect(rango?.finExclusivo.toISOString()).toBe("2026-11-01T05:00:00.000Z");
    expect(mesActualBogota(new Date("2028-02-10T12:00:00Z"))).toEqual({ desde: "2028-02-01", hasta: "2028-02-29" });
  });

  it("valida el rango con un error claro: máximo 366 días, hasta no antes de desde, días reales", () => {
    const ahora = new Date("2026-10-28T12:00:00Z");
    expect(resolverRangoVentas("2026-10-01", "2026-10-31", ahora).rango?.desde).toBe("2026-10-01");
    expect(resolverRangoVentas("2026-10-01", "2026-11-01", ahora).rango?.hasta).toBe("2026-11-01");
    expect(resolverRangoVentas("2025-10-01", "2026-11-01", ahora).error).toMatch(/máximo 366 días/);
    expect(resolverRangoVentas("2026-10-10", "2026-10-09", ahora).error).toMatch(/anterior/);
    expect(resolverRangoVentas("2026-02-30", "2026-03-01", ahora).error).toMatch(/AAAA-MM-DD/);
    // Una sola fecha = ese día.
    const unDia = resolverRangoVentas("2026-10-20", undefined, ahora).rango!;
    expect([unDia.desde, unDia.hasta]).toEqual(["2026-10-20", "2026-10-20"]);
  });
});

describe("resolverRangoVentas con tope de Finanzas (1 año)", () => {
  const ahora = new Date("2026-11-27T15:00:00.000Z");
  it("acepta hasta 366 días con el tope de Finanzas y rechaza 367", () => {
    expect(RANGO_MAXIMO_DIAS_FINANZAS).toBe(366);
    // Un año bisiesto completo (2028) = 366 días.
    expect(resolverRangoVentas("2028-01-01", "2028-12-31", ahora, RANGO_MAXIMO_DIAS_FINANZAS).rango?.hasta).toBe("2028-12-31");
    expect(resolverRangoVentas("2025-11-27", "2026-11-27", ahora, RANGO_MAXIMO_DIAS_FINANZAS).rango?.desde).toBe("2025-11-27");
    expect(resolverRangoVentas("2027-12-31", "2028-12-31", ahora, RANGO_MAXIMO_DIAS_FINANZAS).error).toMatch(/máximo 366 días \(pediste 367\)/);
  });
  it("sin tope explícito también es 1 año (Pedidos, desde el 2-dic)", () => {
    expect(RANGO_MAXIMO_DIAS).toBe(366);
    expect(resolverRangoVentas("2025-11-27", "2026-11-27", ahora).rango?.desde).toBe("2025-11-27");
    expect(resolverRangoVentas("2027-12-31", "2028-12-31", ahora).error).toMatch(/máximo 366 días \(pediste 367\)/);
  });
});

describe("hrefVentasUtilidad (issue #131)", () => {
  it("la paginación conserva cuenta, rango y costo, sin ?vista=", () => {
    const filtros = { cuenta: "c1", desde: "2026-10-01", hasta: "2026-10-31", costo: "sin" as const };
    expect(hrefVentasUtilidad("/panel/pedidos", {}, filtros, 2)).toBe("/panel/pedidos?cuenta=c1&desde=2026-10-01&hasta=2026-10-31&costo=sin&pagina=2");
    // La página 1 no va en la URL.
    expect(hrefVentasUtilidad("/panel/finanzas/ventas", {}, { desde: "2026-10-01", hasta: "2026-10-07" }, 1)).toBe(
      "/panel/finanzas/ventas?desde=2026-10-01&hasta=2026-10-07"
    );
  });

  it("los parámetros fijos de la ruta van primero", () => {
    expect(hrefVentasUtilidad("/x", { a: "1" }, { desde: "2026-10-01", hasta: "2026-10-01" }, 1)).toBe("/x?a=1&desde=2026-10-01&hasta=2026-10-01");
  });
});

describe("buscador del detalle (27-nov)", () => {
  const venta = { pedidoIdExterno: "2000019826695536", lineas: [{ sku: "FULCOL5737X2", titulo: "Bebedero Para Colibríes Con 5 Puertos" }] };
  it("normaliza: sin espacios, sin #, minúscula y sin tildes; vacío = sin búsqueda", () => {
    expect(normalizarBusqueda("  #2000019826695536 ")).toBe("2000019826695536");
    expect(normalizarBusqueda("Colibríes")).toBe("colibries");
    expect(normalizarBusqueda("   ")).toBeNull();
    expect(normalizarBusqueda(undefined)).toBeNull();
  });
  it("coincide por número de orden, SKU o nombre (parcial)", () => {
    expect(ventaCoincideBusqueda(normalizarBusqueda("6695536") as string, venta)).toBe(true);
    expect(ventaCoincideBusqueda(normalizarBusqueda("fulcol5737") as string, venta)).toBe(true);
    expect(ventaCoincideBusqueda(normalizarBusqueda("colibries") as string, venta)).toBe(true);
    expect(ventaCoincideBusqueda(normalizarBusqueda("orejeras") as string, venta)).toBe(false);
  });
});

// Recuadro «ventas sin costo» (Sharel, 3-dic-2026): una fila por venta
// sin costo, con cuenta, orden, recaudo y SKU; el total cuadra con el KPI.
describe("armarAlertaVentasSinCosto", () => {
  const ventas = [
    ventaDetalle(cabecera({ pedidoId: "a1", cuentaMlId: "ca" }), [linea(1)], "MATEO"),
    ventaDetalle(cabecera({ pedidoId: "b1", cuentaMlId: "cb", valorVenta: "49900.00" }), [linea(1, { valorLinea: "49900.00", costoCongelado: null })], "ANTONICO"),
    ventaDetalle(
      cabecera({ pedidoId: "b2", cuentaMlId: "cb", fechaCreacion: new Date("2026-10-21T16:00:00Z"), valorVenta: "70000.01" }),
      [linea(1, { valorLinea: "35000.00" }), linea(2, { valorLinea: "35000.01", costoCongelado: null })],
      "ANTONICO"
    ),
  ];
  const detalle = armarDetalleVentas(ventas, { agruparPor: "creacion" });

  it("lista cada venta sin costo con su cuenta, orden, recaudo y SKU, y cuadra con el total", () => {
    const alerta = armarAlertaVentasSinCosto(detalle, { a1: "100", b1: "2000019937416708", b2: "300" });
    expect(alerta).not.toBeNull();
    expect(alerta!.ventas).toBe(detalle.total.ventas_sin_costo);
    expect(alerta!.recaudo).toBe(detalle.total.recaudo_sin_costo);
    const porPedido = Object.fromEntries(alerta!.filas.map((f) => [f.pedidoId, f]));
    expect(Object.keys(porPedido).sort()).toEqual(["b1", "b2"]);
    expect(porPedido.b1).toMatchObject({ pedidoIdExterno: "2000019937416708", cuenta: "ANTONICO", recaudo: "49900.00", skus: ["SKU-1"] });
    // Venta con una línea sin costo: el motor deja sin costo toda la venta.
    expect(porPedido.b2).toMatchObject({ recaudo: "70000.01", skus: ["SKU-1", "SKU-2"] });
  });

  it("sin ventas sin costo no hay recuadro", () => {
    const soloConCosto = armarDetalleVentas([ventas[0]], { agruparPor: "creacion" });
    expect(armarAlertaVentasSinCosto(soloConCosto, {})).toBeNull();
  });
});
