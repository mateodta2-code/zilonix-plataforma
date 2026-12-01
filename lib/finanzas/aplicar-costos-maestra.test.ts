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
import { confirmarImportacionMaestra } from "./maestra-importar";
import type { VentaMl } from "./venta-ml";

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
    expect(resultado.costosAplicados).toEqual({ congeladas: 2, sinCodigo: 0, sinCostoEnMaestra: 0, otrasReglas: 0, congeladasConCostoDistinto: 0 });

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
    expect(resumen).toEqual({ congeladas: 1, sinCodigo: 1, sinCostoEnMaestra: 1, otrasReglas: 0, congeladasConCostoDistinto: 0 });
    expect(textoResumenAplicarCostos(resumen)).toBe("1 venta pasó a tener costo; 2 siguen sin costo (1 sin SKU, 1 con SKU que no está en la maestra).");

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
    expect(resumen).toEqual({ congeladas: 0, sinCodigo: 0, sinCostoEnMaestra: 0, otrasReglas: 0, congeladasConCostoDistinto: 1 });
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
