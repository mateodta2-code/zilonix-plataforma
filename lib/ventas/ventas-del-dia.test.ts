import { randomUUID } from "crypto";
import { describe, expect, it, vi } from "vitest";

// En vivo · categoría de ML (4-dic): la categoría principal de cada
// publicación se lee en Mercado Libre — acá se simula (sin red), por id de
// publicación. MCO1 y MCO2 tienen categoría; MCO3 no se pudo leer.
vi.mock("@/lib/ml/categoria-raiz", () => ({
  categoriasRaizDeItems: async (_empresaId: string, porCuenta: Map<string, string[]>) => {
    const tabla: Record<string, string> = { MCO1: "Animales y Mascotas", MCO2: "Hogar, Muebles y Jardín" };
    const r = new Map<string, string>();
    for (const items of porCuenta.values()) for (const i of items) if (tabla[i]) r.set(i, tabla[i]);
    return r;
  },
}));
import { dbComoEmpresa } from "@/db/empresa-context";
import { cuentasFalabella, pedidosFalabella, skus } from "@/db/schema";
import { leerEnVivo } from "@/lib/en-vivo/datos";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";
import { calcularVentasDeHoy } from "@/lib/panel-kpis";
import { guardarVentaFinanzas } from "@/lib/finanzas/guardar-venta";
import { leerIndicadores, tramoDeFechas } from "@/lib/finanzas/indicadores";
import type { VentaMl } from "@/lib/finanzas/venta-ml";
import { rangoDiaBogota } from "@/lib/filtros-listado";
import { crearEmpresaConPermisos } from "@/lib/test-utils/empresa-con-permiso";
import { leerVentasDelTramo } from "./ventas-del-dia";

// Definición única de «venta de hoy» (#804) contra Postgres real: En vivo
// (leerVentasDelTramo), el panel (calcularVentasDeHoy) y Finanzas
// (leerIndicadores) tienen que dar el mismo número y el mismo monto.

function venta(creada: string, pagada: string | null, extra: Partial<VentaMl> = {}): VentaMl {
  return {
    pedidoIdExterno: `orden-${randomUUID()}`,
    fecha: new Date(creada),
    total: "50000.00",
    moneda: "COP",
    estado: "paid",
    formaEntrega: "agencia",
    logisticTypeMl: "cross_docking",
    fechaPagoAprobado: pagada ? new Date(pagada) : null,
    valorVenta: pagada ? "50000.00" : "0.00",
    reembolsos: "0.00",
    comisionMl: null,
    fleteMl: null,
    cancelada: false,
    shipmentIdExterno: null,
    packIdExterno: null,
    fechaDespacho: null,
    fechaEntrega: null,
    lineas: [{ itemIdExterno: "MCO1", skuCodigo: "VD-1", cantidad: 1, precioUnitario: "50000.00", titulo: "Producto", imagenUrl: null }],
    ...extra,
  };
}

// 20-nov-2026 12:00 en Bogotá. El día de Bogotá va de 05:00Z a 05:00Z.
const AHORA = new Date("2026-11-20T17:00:00.000Z");

describe("ventas del día — definición única (contra Postgres)", () => {
  it("creada ayer y pagada hoy cuenta hoy; pago pendiente y reembolso total no; paquete de 2 órdenes = 2; borde de medianoche", async () => {
    const e = await crearEmpresaConPermisos("Ventas del día", [
      { modulo: "ventas", accion: "consultar" },
      { modulo: "finanzas", accion: "consultar" },
    ]);
    const cuenta = await crearCuentaMlDePrueba(e.empresaId);
    const g = (v: VentaMl) => guardarVentaFinanzas(e.empresaId, cuenta, v);
    await g(venta("2026-11-19T20:00:00Z", "2026-11-20T14:00:00Z")); // creada ayer, pagada hoy → cuenta
    await g(venta("2026-11-20T15:00:00Z", null)); // pago pendiente → no
    await g(venta("2026-11-20T15:00:00Z", "2026-11-20T15:05:00Z", { cancelada: true, reembolsos: "50000.00" })); // reembolso total → no
    await g(venta("2026-11-20T15:00:00Z", "2026-11-20T15:05:00Z", { estado: "cancelled" })); // cancelada → no
    const paquete = { shipmentIdExterno: "SHIP-VD-1" };
    await g(venta("2026-11-20T16:00:00Z", "2026-11-20T16:01:00Z", paquete)); // paquete de 2 órdenes → 2
    await g(venta("2026-11-20T16:00:00Z", "2026-11-20T16:02:00Z", paquete));
    await g(venta("2026-11-20T04:00:00Z", "2026-11-20T05:00:00Z")); // 00:00 Bogotá exacto → hoy
    await g(venta("2026-11-20T04:00:00Z", "2026-11-20T04:59:59Z")); // 23:59:59 de ayer → ayer

    const tramo = rangoDiaBogota(AHORA);
    const v = await leerVentasDelTramo(e.empresaId, e.usuarioId, tramo);
    expect(v.ml.cantidad).toBe(4);
    expect(v.ml.montos).toEqual([{ moneda: "COP", total: "200000.00", cantidad: 4 }]);
    expect(v.falabella.cantidad).toBe(0);
    expect(v.total.cantidad).toBe(4);
    expect(v.pendientesPago.cantidad).toBe(1);

    // Panel y Finanzas: mismo número y mismo monto que En vivo.
    const panel = await calcularVentasDeHoy(e.empresaId, AHORA);
    expect(panel.cantidad).toBe(v.ml.cantidad);
    expect(panel.montos).toEqual([{ moneda: "COP", total: "200000.00" }]);
    const r = tramoDeFechas("2026-11-20", "2026-11-20");
    if (!("tramo" in r)) throw new Error("tramo");
    const ind = await leerIndicadores(e.empresaId, e.usuarioId, r.tramo);
    expect(ind.ventas).toBe(v.ml.cantidad);
    expect(ind.recaudo).toMatchObject([{ moneda: "COP", monto: "200000.00" }]);

    // Ayer: solo la de las 23:59:59.
    const ayer = await leerVentasDelTramo(e.empresaId, e.usuarioId, { inicio: new Date("2026-11-19T05:00:00Z"), finExclusivo: tramo.inicio });
    expect(ayer.ml.cantidad).toBe(1);
  });

  it("2 ventas de ML + 1 de Falabella hoy: En vivo, panel y Finanzas dan 3, con el desglose 2 · 1", async () => {
    const e = await crearEmpresaConPermisos("Ventas ML + Falabella", [
      { modulo: "ventas", accion: "consultar" },
      { modulo: "finanzas", accion: "consultar" },
    ]);
    const cuenta = await crearCuentaMlDePrueba(e.empresaId);
    await guardarVentaFinanzas(e.empresaId, cuenta, venta("2026-11-20T15:00:00Z", "2026-11-20T15:05:00Z"));
    await guardarVentaFinanzas(e.empresaId, cuenta, venta("2026-11-20T16:00:00Z", "2026-11-20T16:05:00Z"));
    await dbComoEmpresa(e.empresaId, async (tx) => {
      const [c] = await tx
        .insert(cuentasFalabella)
        .values({
          empresaId: e.empresaId,
          userId: `fala-${randomUUID()}@ejemplo.com`,
          apiKeyCifrada: { version: 1, iv: "x", authTag: "y", datos: "z" },
          sellerId: "TIENDA_VD",
          nickname: "Tienda VD",
        })
        .returning({ id: cuentasFalabella.id });
      const base = { empresaId: e.empresaId, cuentaFalabellaId: c.id, moneda: "COP", items: [] };
      await tx.insert(pedidosFalabella).values([
        { ...base, pedidoIdExterno: `f-${randomUUID()}`, fecha: new Date("2026-11-20T17:00:00Z"), total: "30000.00", estado: "delivered" },
        { ...base, pedidoIdExterno: `f-${randomUUID()}`, fecha: new Date("2026-11-20T17:00:00Z"), total: "99000.00", estado: "canceled" }, // no cuenta
      ]);
    });

    const tramo = rangoDiaBogota(AHORA);
    const v = await leerVentasDelTramo(e.empresaId, e.usuarioId, tramo);
    expect([v.ml.cantidad, v.falabella.cantidad, v.total.cantidad]).toEqual([2, 1, 3]);
    expect(v.total.montos).toEqual([{ moneda: "COP", total: "130000.00", cantidad: 3 }]);

    const vivo = await leerEnVivo(e.empresaId, e.usuarioId, AHORA);
    expect(vivo.hoy).toEqual({ total: "130000.00", pedidos: 3 });
    expect(vivo.desglose).toEqual({ ml: 2, falabella: 1 });

    const panel = await calcularVentasDeHoy(e.empresaId, AHORA);
    expect(panel.cantidad).toBe(3);
    expect(panel.desglose).toEqual({ ml: 2, falabella: 1 });

    const r = tramoDeFechas("2026-11-20", "2026-11-20");
    if (!("tramo" in r)) throw new Error("tramo");
    const ind = await leerIndicadores(e.empresaId, e.usuarioId, r.tramo);
    expect(ind.ventas).toBe(3);
    expect(ind.desglose).toEqual({ ml: 2, falabella: 1 });
    expect(ind.recaudo).toMatchObject([{ moneda: "COP", monto: "130000.00" }]);
  });
  it("llega una venta nueva de Falabella: en el siguiente refresco se detecta como venta nueva y el contador sube en 1", async () => {
    const e = await crearEmpresaConPermisos("Falabella en vivo", [{ modulo: "ventas", accion: "consultar" }]);
    const cuenta = await crearCuentaMlDePrueba(e.empresaId);
    await guardarVentaFinanzas(e.empresaId, cuenta, venta("2026-11-20T15:00:00Z", "2026-11-20T15:05:00Z"));
    const falaId = await dbComoEmpresa(e.empresaId, async (tx) => {
      const [c] = await tx
        .insert(cuentasFalabella)
        .values({
          empresaId: e.empresaId,
          userId: `fala-${randomUUID()}@ejemplo.com`,
          apiKeyCifrada: { version: 1, iv: "x", authTag: "y", datos: "z" },
          sellerId: "TIENDA_VIVO",
          nickname: "Tienda Vivo",
        })
        .returning({ id: cuentasFalabella.id });
      return c.id;
    });
    const antes = await leerEnVivo(e.empresaId, e.usuarioId, AHORA);

    await dbComoEmpresa(e.empresaId, async (tx) => {
      await tx.insert(pedidosFalabella).values({
        empresaId: e.empresaId,
        cuentaFalabellaId: falaId,
        moneda: "COP",
        items: [],
        pedidoIdExterno: `f-${randomUUID()}`,
        fecha: new Date("2026-11-20T18:00:00Z"),
        total: "45000.00",
        estado: "delivered",
      });
    });
    const despues = await leerEnVivo(e.empresaId, e.usuarioId, AHORA);

    expect(despues.hoy.pedidos).toBe(antes.hoy.pedidos + 1);
    expect(despues.ultimas[0].id.startsWith("falabella-")).toBe(true);
    expect(antes.ultimas.some((u) => u.id === despues.ultimas[0].id)).toBe(false);
  });

  it("ranking por categoría: ML con la categoría principal de la publicación, Falabella con la del SKU, y aparte lo sin categoría", async () => {
    const e = await crearEmpresaConPermisos("En vivo categorías", [{ modulo: "ventas", accion: "consultar" }]);
    const otra = await crearEmpresaConPermisos("En vivo categorías B", [{ modulo: "ventas", accion: "consultar" }]);
    const cuenta = await crearCuentaMlDePrueba(e.empresaId);
    await dbComoEmpresa(e.empresaId, (tx) =>
      tx.insert(skus).values([
        // En ML la categoría del SKU ya no se usa: manda la de la publicación.
        { empresaId: e.empresaId, codigo: "CAT-MAS", nombre: "Collar", categoria: "tecnologia" },
        { empresaId: e.empresaId, codigo: "CAT-HOG", nombre: "Lámpara", categoria: "hogar" },
      ])
    );
    // La otra empresa tiene el mismo código con otra categoría: no debe cruzarse.
    await dbComoEmpresa(otra.empresaId, (tx) => tx.insert(skus).values({ empresaId: otra.empresaId, codigo: "CAT-HOG", nombre: "Otro", categoria: "mascotas" }));
    const linea = (item: string, skuCodigo: string, precio: string, cantidad = 1) => ({ itemIdExterno: item, skuCodigo, cantidad, precioUnitario: precio, titulo: "P", imagenUrl: null });
    const g = (lineas: VentaMl["lineas"]) => guardarVentaFinanzas(e.empresaId, cuenta, venta("2026-11-20T15:00:00Z", "2026-11-20T15:05:00Z", { lineas }));
    await g([linea("MCO1", "CAT-MAS", "30000.00", 2)]); // Mascotas 60.000
    await g([linea("MCO1", "CAT-MAS", "10000.00"), linea("MCO2", "CAT-HOG", "5000.00")]); // Mascotas 10.000 + Hogar ML 5.000
    await g([linea("MCO3", "CAT-HOG", "8000.00")]); // publicación sin categoría leída
    await dbComoEmpresa(e.empresaId, async (tx) => {
      const [c] = await tx
        .insert(cuentasFalabella)
        .values({ empresaId: e.empresaId, userId: `fala-${randomUUID()}@ejemplo.com`, apiKeyCifrada: { version: 1, iv: "x", authTag: "y", datos: "z" }, sellerId: "TIENDA_CAT", nickname: "Tienda Cat" })
        .returning({ id: cuentasFalabella.id });
      // Falabella manda el SKU en mayúsculas y minúsculas mezcladas.
      await tx.insert(pedidosFalabella).values({
        empresaId: e.empresaId,
        cuentaFalabellaId: c.id,
        moneda: "COP",
        pedidoIdExterno: `f-${randomUUID()}`,
        fecha: new Date("2026-11-20T18:00:00Z"),
        total: "45000.00",
        estado: "delivered",
        items: [{ Name: "Lámpara", Sku: "cat-Hog", ItemPrice: "45000.00", PaidPrice: "45000.00" }],
      });
      // Falabella con un SKU que no está en la maestra: sin categoría.
      await tx.insert(pedidosFalabella).values({
        empresaId: e.empresaId,
        cuentaFalabellaId: c.id,
        moneda: "COP",
        pedidoIdExterno: `f-${randomUUID()}`,
        fecha: new Date("2026-11-20T18:30:00Z"),
        total: "9000.00",
        estado: "delivered",
        items: [{ Name: "Otro", Sku: "NO-EXISTE", ItemPrice: "9000.00", PaidPrice: "9000.00" }],
      });
    });

    const vivo = await leerEnVivo(e.empresaId, e.usuarioId, AHORA);
    expect(vivo.porCategoria).toEqual([
      { categoria: "Animales y Mascotas", total: "70000.00", pedidos: 2 },
      { categoria: "hogar", total: "45000.00", pedidos: 1 },
      { categoria: "Hogar, Muebles y Jardín", total: "5000.00", pedidos: 1 },
    ]);
    expect(vivo.sinCategoria).toBe(2);
  });
});
