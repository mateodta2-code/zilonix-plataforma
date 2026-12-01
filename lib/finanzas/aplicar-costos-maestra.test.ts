import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { auditoria, pedidoItems, pedidosFinanzas, ventasCorrecciones } from "@/db/schema";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";
import { guardarCostoSku } from "@/lib/costos-sku";
import { SinPermisoError } from "@/lib/permisos";
import { crearEmpresaConPermisos } from "@/lib/test-utils/empresa-con-permiso";
import { congelarVentasPendientesPorSku, textoResumenAplicarCostos } from "./aplicar-costos-maestra";
import { guardarVentaFinanzas } from "./guardar-venta";
import { confirmarImportacionMaestra, ImportacionMaestraConErroresError } from "./maestra-importar";
import { publicacionesDesdeItemsMl, ventaDesdeMl, type OrdenMl, type VentaMl } from "./venta-ml";

// Issue #128 (JCR, dic-2026) — las ventas que llegaron sin costo en la
// maestra toman el costo al cargarlo, contra Postgres real.

vi.setConfig({ testTimeout: 30_000 });

function venta(lineas: { sku: string | null; cantidad?: number }[], pedidoIdExterno = `orden-${randomUUID()}`): VentaMl {
  return {
    pedidoIdExterno,
    fecha: new Date("2026-08-20T15:00:00Z"),
    total: "50000.00",
    moneda: "COP",
    estado: "paid",
    formaEntrega: "full_ml",
    logisticTypeMl: "fulfillment",
    fechaPagoAprobado: null,
    valorVenta: "50000.00",
    reembolsos: "0.00",
    comisionMl: "6000.00",
    fleteMl: "0.00",
    cancelada: false,
    shipmentIdExterno: null,
    packIdExterno: null,
    fechaDespacho: null,
    fechaEntrega: null,
    lineas: lineas.map((l) => ({ itemIdExterno: "MCO1", skuCodigo: l.sku, cantidad: l.cantidad ?? 1, precioUnitario: "25000.00", titulo: "Producto", imagenUrl: null })),
  };
}

const csv = (lineas: string[]) => ({ nombre: "maestra.csv", contenido: Buffer.from(lineas.join("\n"), "utf8") });

describe("congelarVentasPendientesPorSku (issue #128)", () => {
  let empresaId: string;
  let usuarioId: string;
  let cuentaMlId: string;

  const cabecera = (pedidoId: string) =>
    dbComoEmpresa(empresaId, async (tx) => (await tx.select().from(pedidosFinanzas).where(eq(pedidosFinanzas.pedidoId, pedidoId)))[0]);
  const lineas = (pedidoId: string) =>
    dbComoEmpresa(empresaId, (tx) => tx.select().from(pedidoItems).where(eq(pedidoItems.pedidoId, pedidoId)).orderBy(pedidoItems.linea));

  beforeAll(async () => {
    ({ empresaId, usuarioId } = await crearEmpresaConPermisos("Aplicar costos", [
      { modulo: "finanzas", accion: "consultar" },
      { modulo: "finanzas", accion: "modificar" },
    ]));
    cuentaMlId = await crearCuentaMlDePrueba(empresaId);
  });

  it("importar la maestra congela las ventas pendientes de esos SKU (también combo BASEX2 con el costo de BASE) y deja bitácora", async () => {
    const simple = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-1", cantidad: 2 }]));
    const combo = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-BX2" }]));
    expect(simple.congelada).toBe(false);
    expect((await cabecera(simple.pedidoId)).estadoCosteo).toBe("sin_costo");

    const resultado = await confirmarImportacionMaestra(empresaId, usuarioId, csv(["sku,costo,packing", "APL-1,1000,100", "APL-B,3000,200"]));
    expect(resultado.costosAplicados).toEqual({ congeladas: 2, sinCodigo: 0, sinCostoEnMaestra: 0, otrasReglas: 0, congeladasConCostoDistinto: 0, quedan: 0, cursor: null });

    expect((await cabecera(simple.pedidoId)).congeladoTs).not.toBeNull();
    expect((await lineas(simple.pedidoId))[0].costoCongelado).toBe("2000.00");
    expect((await cabecera(combo.pedidoId)).estadoCosteo).toBe("completo");
    expect((await lineas(combo.pedidoId))[0].costoCongelado).toBe("6000.00");

    const bitacora = await dbComoEmpresa(empresaId, (tx) =>
      tx.select().from(auditoria).where(and(eq(auditoria.empresaId, empresaId), eq(auditoria.accion, "congelar_por_maestra")))
    );
    expect(bitacora).toHaveLength(1);
    expect(bitacora[0]).toMatchObject({ usuarioId, actorTipo: "persona", entidad: "pedidos_finanzas" });
  });

  it("editar una fila a mano congela las pendientes de ese SKU; una venta con una línea sin costo queda parcial", async () => {
    const pendiente = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-2" }]));
    const parcial = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-2" }, { sku: "APL-NO-ESTA" }]));
    const sinSku = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-2" }, { sku: null }]));

    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-2", datos: { costo: "500" } });
    const resumen = await congelarVentasPendientesPorSku({ empresaId, usuarioId, skus: ["apl-2"], origen: "fila_manual" });
    expect(resumen).toEqual({ congeladas: 1, sinCodigo: 1, sinCostoEnMaestra: 1, otrasReglas: 0, congeladasConCostoDistinto: 0, quedan: 0, cursor: null });
    const texto = textoResumenAplicarCostos(resumen);
    expect(texto).toMatch(/^1 venta pasó a tener costo; 2 siguen sin costo \(1 sin SKU, 1 con SKU que no está en la maestra\)\./);
    // Las sin SKU se arreglan trayendo de nuevo las ventas.
    expect(texto).toContain("Traer ventas");
    expect(texto).not.toContain("Quedan");

    expect((await cabecera(pendiente.pedidoId)).congeladoTs).not.toBeNull();
    const p = await cabecera(parcial.pedidoId);
    expect(p.congeladoTs).toBeNull();
    expect(p.estadoCosteo).toBe("parcial");
    // No se congela nada de una venta parcial.
    expect((await lineas(parcial.pedidoId)).map((l) => l.costoCongelado)).toEqual([null, null]);
    expect((await cabecera(sinSku.pedidoId)).congeladoTs).toBeNull();
  });

  it("no toca ventas ya congeladas ni sus correcciones manuales: solo las cuenta si el costo cambió", async () => {
    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-3", datos: { costo: "100" } });
    const congelada = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-3" }]));
    const corregida = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-3" }]));
    await dbComoEmpresa(empresaId, (tx) =>
      tx.insert(ventasCorrecciones).values({ empresaId, pedidoId: corregida.pedidoId, linea: 1, campo: "costo_producto", valorNuevo: "80", nota: "Factura", creadoPor: usuarioId })
    );
    const congeladoAntes = (await cabecera(congelada.pedidoId)).congeladoTs;

    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-3", datos: { costo: "150" } });
    const resumen = await congelarVentasPendientesPorSku({ empresaId, usuarioId, skus: ["APL-3"], origen: "fila_manual" });
    // La corregida no cuenta: la corrección manual manda.
    expect(resumen).toEqual({ congeladas: 0, sinCodigo: 0, sinCostoEnMaestra: 0, otrasReglas: 0, congeladasConCostoDistinto: 1, quedan: 0, cursor: null });
    expect((await lineas(congelada.pedidoId))[0].costoCongelado).toBe("100.00");
    expect((await cabecera(congelada.pedidoId)).congeladoTs).toEqual(congeladoAntes);
    const correcciones = await dbComoEmpresa(empresaId, (tx) => tx.select().from(ventasCorrecciones).where(eq(ventasCorrecciones.pedidoId, corregida.pedidoId)));
    expect(correcciones).toHaveLength(1);
    expect(correcciones[0].anuladaTs).toBeNull();
  });

  it("sin lista de SKU aplica a todas las pendientes; sin permiso falla", async () => {
    const a = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-4" }]));
    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-4", datos: { costo: "10" } });
    const resumen = await congelarVentasPendientesPorSku({ empresaId, usuarioId, origen: "boton" });
    expect(resumen.congeladas).toBeGreaterThanOrEqual(1);
    expect((await cabecera(a.pedidoId)).congeladoTs).not.toBeNull();

    const soloVer = await crearEmpresaConPermisos("Solo ver aplicar", [{ modulo: "finanzas", accion: "consultar" }]);
    await expect(congelarVentasPendientesPorSku({ empresaId: soloVer.empresaId, usuarioId: soloVer.usuarioId, origen: "boton" })).rejects.toBeInstanceOf(SinPermisoError);
  });

  it("otra empresa con el mismo SKU no se toca", async () => {
    const otra = await crearEmpresaConPermisos("Aplicar costos otra", [{ modulo: "finanzas", accion: "modificar" }]);
    const otraCuenta = await crearCuentaMlDePrueba(otra.empresaId);
    const ajena = await guardarVentaFinanzas(otra.empresaId, otraCuenta, venta([{ sku: "APL-COMP" }]));
    const propia = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-COMP" }]));

    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-COMP", datos: { costo: "900" } });
    await congelarVentasPendientesPorSku({ empresaId, usuarioId, skus: ["APL-COMP"], origen: "fila_manual" });
    await congelarVentasPendientesPorSku({ empresaId, usuarioId, origen: "boton" });

    expect((await cabecera(propia.pedidoId)).congeladoTs).not.toBeNull();
    const [ajenaCabecera] = await dbComoEmpresa(otra.empresaId, (tx) => tx.select().from(pedidosFinanzas).where(eq(pedidosFinanzas.pedidoId, ajena.pedidoId)));
    expect(ajenaCabecera.congeladoTs).toBeNull();
    // Y la otra empresa no ve la auditoría de esta.
    const ajenas = await dbComoEmpresa(otra.empresaId, (tx) => tx.select().from(auditoria).where(eq(auditoria.accion, "congelar_por_maestra")));
    expect(ajenas).toHaveLength(0);
  });

  it("dos órdenes hermanas del mismo envío se congelan juntas y el packing se cobra una vez", async () => {
    const shipmentIdExterno = `envio-${randomUUID()}`;
    const a = await guardarVentaFinanzas(empresaId, cuentaMlId, { ...venta([{ sku: "APL-HER-A" }]), formaEntrega: "agencia", shipmentIdExterno });
    const b = await guardarVentaFinanzas(empresaId, cuentaMlId, { ...venta([{ sku: "APL-HER-B" }]), formaEntrega: "agencia", shipmentIdExterno });
    expect(a.congelada || b.congelada).toBe(false);

    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-HER-A", datos: { costo: "100", empaque: "300", envioAgencia: "1000" } });
    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-HER-B", datos: { costo: "200", empaque: "500", envioAgencia: "800" } });
    const resumen = await congelarVentasPendientesPorSku({ empresaId, usuarioId, skus: ["APL-HER-A", "APL-HER-B"], origen: "importacion" });
    expect(resumen.congeladas).toBe(2);

    const ca = await cabecera(a.pedidoId);
    const cb = await cabecera(b.pedidoId);
    expect(ca.congeladoTs).not.toBeNull();
    expect(cb.congeladoTs).not.toBeNull();
    // El mayor del paquete, una sola vez, repartido entre las dos.
    const suma = (x: string | null, y: string | null) => (Number(x ?? 0) + Number(y ?? 0)).toFixed(2);
    expect(suma(ca.empaqueCongelado, cb.empaqueCongelado)).toBe("500.00");
    expect(suma(ca.envioAgenciaCongelado, cb.envioAgenciaCongelado)).toBe("1000.00");
  });

  it("más ventas que el tope: procesa en lotes, devuelve cuántas quedan y sigue desde el cursor en orden de fecha", async () => {
    const e = await crearEmpresaConPermisos("Aplicar costos tope", [{ modulo: "finanzas", accion: "modificar" }]);
    const cuenta = await crearCuentaMlDePrueba(e.empresaId);
    const ids: string[] = [];
    for (let dia = 1; dia <= 5; dia++) {
      const v = { ...venta([{ sku: "APL-TOPE" }]), fecha: new Date(`2026-07-0${dia}T15:00:00Z`) };
      ids.push((await guardarVentaFinanzas(e.empresaId, cuenta, v)).pedidoId);
    }
    await guardarCostoSku({ empresaId: e.empresaId, usuarioId: e.usuarioId, skuCodigo: "APL-TOPE", datos: { costo: "10" } });
    const estado = (id: string) => dbComoEmpresa(e.empresaId, async (tx) => (await tx.select().from(pedidosFinanzas).where(eq(pedidosFinanzas.pedidoId, id)))[0].congeladoTs);

    const primera = await congelarVentasPendientesPorSku({ empresaId: e.empresaId, usuarioId: e.usuarioId, skus: ["APL-TOPE"], origen: "boton", tope: 3, tamanoLote: 2 });
    expect(primera).toMatchObject({ congeladas: 3, quedan: 2 });
    expect(primera.cursor).not.toBeNull();
    expect(textoResumenAplicarCostos(primera)).toContain("Quedan 2");
    // Las 3 más viejas primero.
    for (const id of ids.slice(0, 3)) expect(await estado(id)).not.toBeNull();
    for (const id of ids.slice(3)) expect(await estado(id)).toBeNull();
    // Un registro de auditoría por lote (2 + 1).
    const lotes = await dbComoEmpresa(e.empresaId, (tx) => tx.select().from(auditoria).where(and(eq(auditoria.empresaId, e.empresaId), eq(auditoria.accion, "congelar_por_maestra"))));
    expect(lotes).toHaveLength(2);

    const segunda = await congelarVentasPendientesPorSku({ empresaId: e.empresaId, usuarioId: e.usuarioId, skus: ["APL-TOPE"], origen: "boton", tope: 3, tamanoLote: 2, cursor: primera.cursor });
    expect(segunda).toMatchObject({ congeladas: 2, quedan: 0, cursor: null });
    for (const id of ids) expect(await estado(id)).not.toBeNull();
  });

  it("una importación con filas con error no se confirma ni aplica costos", async () => {
    const pendiente = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-ERR" }]));
    await expect(confirmarImportacionMaestra(empresaId, usuarioId, csv(["sku,costo", "APL-ERR,100", "APL-MAL,no-es-monto"]))).rejects.toBeInstanceOf(ImportacionMaestraConErroresError);
    expect((await cabecera(pendiente.pedidoId)).congeladoTs).toBeNull();
  });

  it("guardarLineas guarda el SKU de la variación que trae ML", async () => {
    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-VAR-AZUL", datos: { costo: "4000" } });
    const publicaciones = publicacionesDesdeItemsMl([
      {
        code: 200,
        body: {
          id: "MCO77",
          attributes: [{ id: "SELLER_SKU", value_name: "APL-VAR-ITEM" }],
          variations: [{ id: 999, attributes: [{ id: "SELLER_SKU", value_name: "apl-var-azul" }] }],
        },
      },
    ]);
    const orden: OrdenMl = {
      id: `${Date.now()}`,
      date_created: "2026-08-20T10:00:00.000-05:00",
      status: "paid",
      total_amount: 25000,
      currency_id: "COP",
      payments: [{ status: "approved", date_approved: "2026-08-20T10:00:00.000-05:00", transaction_amount: 25000 }],
      order_items: [{ item: { id: "MCO77", title: "Camiseta", seller_sku: null, variation_id: 999 }, quantity: 1, unit_price: 25000, sale_fee: 3000 }],
    };
    const v = ventaDesdeMl(orden, { logistic_type: "fulfillment" }, null, publicaciones);
    const guardada = await guardarVentaFinanzas(empresaId, cuentaMlId, v);
    expect((await lineas(guardada.pedidoId))[0].skuCodigo).toBe("APL-VAR-AZUL");
    expect(guardada.congelada).toBe(true);
  });

  it("guardarLineas actualiza el SKU si la venta no está congelada, y no si ya lo está", async () => {
    const id = `orden-${randomUUID()}`;
    const v1 = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: null }], id));
    expect((await lineas(v1.pedidoId))[0].skuCodigo).toBeNull();
    // ML ahora trae el SKU (ej. el de la variación): se guarda y, con
    // costo en la maestra, la venta se congela en esa misma pasada.
    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "APL-5", datos: { costo: "700" } });
    const v2 = await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: " apl-5 " }], id));
    expect((await lineas(v2.pedidoId))[0].skuCodigo).toBe("APL-5");
    expect(v2.congelada).toBe(true);

    // Ya congelada: el SKU no se toca aunque ML mande otro.
    await guardarVentaFinanzas(empresaId, cuentaMlId, venta([{ sku: "APL-OTRO" }], id));
    expect((await lineas(v2.pedidoId))[0].skuCodigo).toBe("APL-5");
  });
});
