import { randomUUID } from "crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { despachosMl, pedidoEventos } from "@/db/schema";
import { crearDosEmpresas } from "@/db/test-utils/aislamiento";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";
import { guardarVentaFinanzas } from "@/lib/finanzas/guardar-venta";
import type { VentaMl } from "@/lib/finanzas/venta-ml";

// Vista «Constelación» (1-dic-2026) contra Postgres real: las consultas
// corren, cuentan bien y nunca mezclan empresas. Datos inventados. El
// permiso se prueba aparte (requierePermiso); aquí se deja pasar.
vi.mock("@/lib/permisos", () => ({ requierePermiso: vi.fn(async () => undefined) }));
vi.setConfig({ testTimeout: 30_000 });

import { leerConstelacion } from "./constelacion";

// 15:00 en Bogotá: lejos de la medianoche.
const AHORA = new Date("2026-10-20T20:00:00Z");
const HACE_UNA_HORA = new Date(AHORA.getTime() - 60 * 60 * 1000);

function venta(): VentaMl {
  return {
    pedidoIdExterno: `orden-${randomUUID()}`,
    fecha: HACE_UNA_HORA,
    total: "50000.00",
    moneda: "COP",
    estado: "paid",
    formaEntrega: "agencia",
    logisticTypeMl: "cross_docking",
    fechaPagoAprobado: HACE_UNA_HORA,
    valorVenta: "50000.00",
    reembolsos: "0.00",
    comisionMl: "6000.00",
    fleteMl: "9000.00",
    cancelada: false,
    shipmentIdExterno: null,
    packIdExterno: null,
    fechaDespacho: null,
    fechaEntrega: null,
    lineas: [{ itemIdExterno: "MCO1", cantidad: 1, precioUnitario: "50000.00", titulo: "Producto", imagenUrl: null, skuCodigo: "REF-1" }],
  };
}

describe("leerConstelacion (Postgres real)", () => {
  let empresaA: string;
  let empresaB: string;
  let usuarioA: string;
  let cuentaA: string;

  beforeAll(async () => {
    ({ empresaAId: empresaA, empresaBId: empresaB, usuarioAId: usuarioA } = await crearDosEmpresas());
    cuentaA = await crearCuentaMlDePrueba(empresaA);
    const cuentaB = await crearCuentaMlDePrueba(empresaB);

    // A: una venta de hoy que está por preparar…
    const v1 = await guardarVentaFinanzas(empresaA, cuentaA, venta());
    // …y otra que ML ya entregó hoy.
    const v2 = await guardarVentaFinanzas(empresaA, cuentaA, venta());
    await dbComoEmpresa(empresaA, async (tx) => {
      await tx.insert(despachosMl).values([
        { empresaId: empresaA, pedidoId: v1.pedidoId, cuentaMlId: cuentaA, shipmentIdExterno: `env-${randomUUID()}`, status: "ready_to_ship", substatus: "ready_to_print" },
        { empresaId: empresaA, pedidoId: v2.pedidoId, cuentaMlId: cuentaA, shipmentIdExterno: `env-${randomUUID()}`, status: "delivered", substatus: null },
      ]);
      await tx.insert(pedidoEventos).values({ empresaId: empresaA, pedidoId: v2.pedidoId, paso: "entrega", ts: new Date(AHORA.getTime() - 10 * 60 * 1000), actorTipo: "sistema" });
    });

    // B: ventas que nunca deben aparecer en A.
    await guardarVentaFinanzas(empresaB, cuentaB, venta());
    await guardarVentaFinanzas(empresaB, cuentaB, venta());
    await guardarVentaFinanzas(empresaB, cuentaB, venta());
  });

  it("cuenta por estado y lista los movimientos de hoy, solo de la empresa", async () => {
    const datos = await leerConstelacion(empresaA, usuarioA, AHORA);
    expect(datos.cuentas).toHaveLength(1);
    const [cuenta] = datos.cuentas;
    expect(cuenta.id).toBe(cuentaA);
    expect(cuenta.conteos).toMatchObject({ ventas: 2, preparando: 1, entregado: 1, en_camino: 0, novedad: 0 });
    expect(datos.totales.ventas).toBe(2);
    // 2 ventas + 1 entrega.
    expect(cuenta.movimientos).toBe(3);
    expect(datos.totalMovimientos).toBe(3);
    expect(datos.movimientos.map((m) => m.tipo).sort()).toEqual(["entregado", "venta", "venta"]);
    // La entrega es lo más reciente.
    expect(datos.movimientos[0].tipo).toBe("entregado");
    expect(datos.movimientos.every((m) => m.cuentaId === cuentaA)).toBe(true);
  });

  it("un día sin movimientos: todo en cero, sin fallar", async () => {
    const otroDia = new Date("2026-09-01T20:00:00Z");
    const datos = await leerConstelacion(empresaA, usuarioA, otroDia);
    expect(datos.totalMovimientos).toBe(0);
    expect(datos.movimientos).toEqual([]);
    expect(datos.totales.ventas).toBe(0);
  });
});
