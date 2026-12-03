import { randomUUID } from "crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasFalabella, despachosMl, pedidoEventos, pedidosFalabella, pedidosFalabellaEventos } from "@/db/schema";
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
  let cuentaFalabellaA: string;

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

    // A, Falabella: dos órdenes de hoy, una en camino (evento de hoy) y otra
    // entregada hoy.
    await dbComoEmpresa(empresaA, async (tx) => {
      const [cuenta] = await tx
        .insert(cuentasFalabella)
        .values({ empresaId: empresaA, userId: `vendedor-${randomUUID()}@ejemplo.com`, apiKeyCifrada: { version: 1, iv: "x", authTag: "y", datos: "z" }, sellerId: "S-A", nickname: "Falabella A" })
        .returning({ id: cuentasFalabella.id });
      cuentaFalabellaA = cuenta.id;
      const base = { empresaId: empresaA, cuentaFalabellaId: cuenta.id, fecha: HACE_UNA_HORA, total: "80000.00", moneda: "COP", items: [] };
      const [enCamino, entregada] = await tx
        .insert(pedidosFalabella)
        .values([
          { ...base, pedidoIdExterno: `fa-${randomUUID()}`, numeroOrden: "3260000001", estado: "shipped" },
          { ...base, pedidoIdExterno: `fa-${randomUUID()}`, numeroOrden: "3260000002", estado: "delivered" },
        ])
        .returning({ id: pedidosFalabella.id });
      await tx.insert(pedidosFalabellaEventos).values([
        { empresaId: empresaA, pedidoFalabellaId: enCamino.id, estado: "shipped", estadoAnterior: "ready_to_ship", ts: new Date(AHORA.getTime() - 20 * 60 * 1000) },
        { empresaId: empresaA, pedidoFalabellaId: entregada.id, estado: "delivered", estadoAnterior: "shipped", ts: new Date(AHORA.getTime() - 5 * 60 * 1000) },
      ]);
    });

    // B: ventas que nunca deben aparecer en A.
    await guardarVentaFinanzas(empresaB, cuentaB, venta());
    await guardarVentaFinanzas(empresaB, cuentaB, venta());
    await guardarVentaFinanzas(empresaB, cuentaB, venta());
  });

  it("cuenta por estado y lista los movimientos de hoy, ML y Falabella, solo de la empresa", async () => {
    const datos = await leerConstelacion(empresaA, usuarioA, AHORA);
    expect(datos.cuentas).toHaveLength(2);
    const ml = datos.cuentas.find((c) => c.id === cuentaA);
    const fa = datos.cuentas.find((c) => c.id === cuentaFalabellaA);
    expect(ml).toMatchObject({ marketplace: "ml", movimientos: 3 });
    expect(ml?.conteos).toMatchObject({ ventas: 2, preparando: 1, entregado: 1, en_camino: 0, novedad: 0 });
    // Falabella: 2 ventas + en camino + entregada.
    expect(fa).toMatchObject({ marketplace: "falabella", nombre: "Falabella A", movimientos: 4 });
    expect(fa?.conteos).toMatchObject({ ventas: 2, en_camino: 1, entregado: 1, preparando: 0 });
    // La de más movimientos va primero.
    expect(datos.cuentas[0].id).toBe(cuentaFalabellaA);
    expect(datos.totales.ventas).toBe(4);
    // Plata de hoy (2-dic-2026): ML 2 × 50.000 y Falabella 2 × 80.000, en COP.
    expect(datos.moneda).toBe("COP");
    expect(ml?.vendido).toBe(100000);
    expect(fa?.vendido).toBe(160000);
    expect(datos.vendido).toBe(260000);
    expect(datos.totalMovimientos).toBe(7);
    expect(datos.movimientos.map((m) => m.tipo).sort()).toEqual(["en_camino", "entregado", "entregado", "venta", "venta", "venta", "venta"]);
    // Lo más reciente: la entrega de Falabella (hace 5 min); el número es el que ve el comprador.
    expect(datos.movimientos[0]).toMatchObject({ tipo: "entregado", cuentaId: cuentaFalabellaA, pedido: "3260000002" });
    expect(datos.movimientos.every((m) => m.cuentaId === cuentaA || m.cuentaId === cuentaFalabellaA)).toBe(true);
  });

  it("un día sin movimientos: todo en cero, sin fallar", async () => {
    const otroDia = new Date("2026-09-01T20:00:00Z");
    const datos = await leerConstelacion(empresaA, usuarioA, otroDia);
    expect(datos.totalMovimientos).toBe(0);
    expect(datos.movimientos).toEqual([]);
    expect(datos.totales.ventas).toBe(0);
  });
});
