import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { auditoria, despachosMl, pedidoItems, pedidos, pedidosFinanzas } from "@/db/schema";
import { crearDosEmpresas } from "@/db/test-utils/aislamiento";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";
import { guardarCostoSku } from "@/lib/costos-sku";
import { olvidarPermisosLiberacion } from "./liberacion";
import { sincronizarVentasCuenta } from "./ventas-finanzas";

// Issue #130 (Z-FIN-08) — sincronización por cuenta con la API de ML
// simulada (fetch mockeado). La prueba contra ML real va en staging.

vi.setConfig({ testTimeout: 20_000 });

function json(data: unknown, status = 200): Response {
  return { ok: status < 400, status, headers: new Headers(), json: async () => data, text: async () => JSON.stringify(data) } as Response;
}

const sinEspera = async () => {};

function orden(id: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    date_created: "2026-10-20T10:00:00.000-05:00",
    status: "paid",
    total_amount: 80000,
    currency_id: "COP",
    shipping: { id: 5000 + id },
    // Como el listado real de ML: sin marketplace_fee (issue #131).
    payments: [{ status: "approved", date_approved: "2026-10-23T10:00:00.000-05:00", transaction_amount: 80000 }],
    order_items: [{ item: { id: `MCO${id}`, title: `Producto ${id}`, seller_sku: "SYNC-1" }, quantity: 1, unit_price: 80000 }],
    ...extra,
  };
}

describe("sincronizarVentasCuenta (issue #130)", () => {
  let empresaId: string;
  let usuarioId: string;
  let cuentaMlId: string;

  beforeAll(async () => {
    ({ empresaAId: empresaId, usuarioAId: usuarioId } = await crearDosEmpresas());
    cuentaMlId = await crearCuentaMlDePrueba(empresaId);
    await guardarCostoSku({ empresaId, usuarioId, skuCodigo: "SYNC-1", datos: { costo: "30000", empaque: "2000", envioAgencia: "2000" } });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("busca por fecha de actualización, guarda y congela, con miniatura y reintento ante un 429", async () => {
    let busquedas = 0;
    let items429 = 0;
    const fetchMock = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname === "/orders/search") {
        busquedas += 1;
        return json({ results: busquedas === 1 ? [orden(101)] : [] });
      }
      // El detalle sí trae la comisión real.
      if (u.pathname === "/orders/101") {
        return json(orden(101, { payments: [{ status: "approved", date_approved: "2026-10-23T10:00:00.000-05:00", transaction_amount: 80000, marketplace_fee: 9600 }] }));
      }
      if (u.pathname === "/shipments/5101") return json({ logistic_type: "fulfillment", status_history: { date_shipped: "2026-10-24T09:00:00.000-05:00" } });
      if (u.pathname === "/shipments/5101/costs") return json({ senders: [{ cost: 0 }] });
      if (u.pathname === "/items") {
        // El primer pedido de miniaturas topa el límite; el reintento entra.
        if (items429++ === 0) return json({}, 429);
        return json([{ code: 200, body: { id: "MCO101", secure_thumbnail: "https://http2.mlstatic.com/D_101.jpg" } }]);
      }
      throw new Error(`fetch no esperado: ${u.pathname}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const resultado = await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", { desde: new Date("2026-10-20T00:00:00Z") }, sinEspera);
    expect(resultado).toEqual({ leidas: 1, guardadas: 1, congeladas: 1, fallidas: 0, cortadaPorLimite: false, cortadaPorTiempo: false });

    // Pago aprobado tarde: entra porque se busca por última actualización.
    const busqueda = new URL(fetchMock.mock.calls[0][0] as string);
    expect(busqueda.searchParams.get("order.date_last_updated.from")).toBe("2026-10-20T00:00:00.000Z");

    const [cabecera] = await dbComoEmpresa(empresaId, (tx) =>
      tx.select().from(pedidosFinanzas).innerJoin(pedidos, eq(pedidos.id, pedidosFinanzas.pedidoId)).where(eq(pedidos.pedidoIdExterno, "101"))
    );
    expect(cabecera.pedidos_finanzas).toMatchObject({ formaEntrega: "full_ml", empaqueCongelado: "2000.00", envioAgenciaCongelado: "0.00", comisionMl: "9600.00" });
    const [linea] = await dbComoEmpresa(empresaId, (tx) => tx.select().from(pedidoItems).where(eq(pedidoItems.pedidoId, cabecera.pedidos.id)));
    expect(linea).toMatchObject({ imagenUrl: "https://http2.mlstatic.com/D_101.jpg", costoCongelado: "30000.00", titulo: "Producto 101" });

    // Una sola lectura del detalle, antes del envío.
    const rutas = fetchMock.mock.calls.map(([u]) => new URL(u as string).pathname);
    expect(rutas.filter((r) => r === "/orders/101")).toHaveLength(1);
    expect(rutas.indexOf("/orders/101")).toBeLessThan(rutas.indexOf("/shipments/5101"));

    // Sin token en la URL ni en las cabeceras de log: el token va solo en Authorization.
    expect(fetchMock.mock.calls.every(([u]) => !String(u).includes("access"))).toBe(true);
  });

  // Issue "Despachados (15 días)" — bug real: despachos_ml SOLO se
  // llenaba en la importación inicial (lib/ml/importacion.ts, una
  // vez al conectar la cuenta); una venta que llegara después, por
  // esta sincronización periódica, nunca tenía fila en despachos_ml.
  it("también sincroniza despachos_ml para la orden (antes solo lo hacía la importación inicial)", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname === "/orders/search") return json({ results: u.searchParams.get("offset") === "0" ? [orden(401)] : [] });
      if (u.pathname === "/orders/401") return json(orden(401));
      if (u.pathname === "/shipments/5401") return json({ status: "shipped", substatus: null, logistic_type: "self_service" });
      if (u.pathname === "/shipments/5401/costs") return json({ senders: [{ cost: 0 }] });
      if (u.pathname === "/shipments/5401/sla") return json({ status: "on_time", expected_date: "2026-10-25T20:00:00.000Z" });
      if (u.pathname === "/items") return json([{ code: 200, body: { id: "MCO401" } }]);
      throw new Error(`fetch no esperado: ${u.pathname}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const resultado = await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", { desde: new Date("2026-10-20T00:00:00Z") }, sinEspera);
    expect(resultado).toMatchObject({ leidas: 1, guardadas: 1, fallidas: 0 });

    const [fila] = await dbComoEmpresa(empresaId, (tx) =>
      tx.select().from(despachosMl).innerJoin(pedidos, eq(pedidos.id, despachosMl.pedidoId)).where(eq(pedidos.pedidoIdExterno, "401"))
    );
    expect(fila.despachos_ml).toMatchObject({ shipmentIdExterno: "5401", status: "shipped", logisticType: "self_service" });
  });

  // Issue "pendientes no muestra venta nueva" — bug real confirmado en
  // staging (cuenta STOREKINGSAS, empresa sharel): 48 de 250 pedidos se
  // quedaban sin fila en despachos_ml, de forma repetida en varias
  // corridas de sincronización en varios días — nunca se autocorregía
  // solo. Causa real: el código revisaba `orden.shipping?.id` de la
  // orden del LISTADO (/orders/search) para decidir si llamaba a
  // sincronizarDespacho, pero guardarOrdenMl reemplaza esa orden
  // LOCALMENTE por la del DETALLE (GET /orders/{id}) — dos objetos
  // distintos. Esta prueba reproduce exactamente eso: el listado NO
  // trae shipping, el detalle SÍ.
  it("usa el shipmentId del DETALLE para sincronizar despachos_ml, aunque el listado no traiga shipping.id", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname === "/orders/search") {
        return json({ results: u.searchParams.get("offset") === "0" ? [orden(501, { shipping: null })] : [] });
      }
      if (u.pathname === "/orders/501") return json(orden(501)); // el detalle SÍ trae shipping (id 5501)
      if (u.pathname === "/shipments/5501") return json({ status: "ready_to_ship", substatus: null, logistic_type: "xd_drop_off" });
      if (u.pathname === "/shipments/5501/costs") return json({ senders: [{ cost: 0 }] });
      if (u.pathname === "/shipments/5501/sla") return json({ status: "on_time", expected_date: "2026-10-25T20:00:00.000Z" });
      if (u.pathname === "/items") return json([{ code: 200, body: { id: "MCO501" } }]);
      throw new Error(`fetch no esperado: ${u.pathname}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const resultado = await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", { desde: new Date("2026-10-20T00:00:00Z") }, sinEspera);
    expect(resultado).toMatchObject({ leidas: 1, guardadas: 1, fallidas: 0 });

    const [fila] = await dbComoEmpresa(empresaId, (tx) =>
      tx.select().from(despachosMl).innerJoin(pedidos, eq(pedidos.id, despachosMl.pedidoId)).where(eq(pedidos.pedidoIdExterno, "501"))
    );
    expect(fila.despachos_ml).toMatchObject({ shipmentIdExterno: "5501", status: "ready_to_ship", logisticType: "xd_drop_off" });
  });

  it("sin foto en ML la venta se guarda igual con imagen vacía, y un error en una venta no corta las demás", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url);
        if (u.pathname === "/orders/search") {
          return json({
            results: u.searchParams.get("offset") === "0" ? [orden(201, { shipping: null }), orden(202, { shipping: null, date_created: "no-es-fecha" })] : [],
          });
        }
        if (u.pathname === "/items") return json([{ code: 200, body: { id: "MCO201" } }]);
        if (u.pathname === "/items/MCO201") return json({ id: "MCO201" });
        throw new Error(`fetch no esperado: ${u.pathname}`);
      })
    );
    const resultado = await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", { desde: new Date("2026-10-20T00:00:00Z") }, sinEspera);
    expect(resultado).toMatchObject({ leidas: 2, guardadas: 1, fallidas: 1 });
    const [fila] = await dbComoEmpresa(empresaId, (tx) =>
      tx.select({ imagen: pedidoItems.imagenUrl }).from(pedidoItems).innerJoin(pedidos, eq(pedidos.id, pedidoItems.pedidoId)).where(eq(pedidos.pedidoIdExterno, "201"))
    );
    expect(fila.imagen).toBeNull();
  });

  // Bug real (staging, 28-nov, cuenta MTTIENDA): 69 de 331 ventas no se
  // guardaban porque el 403 de /items («Mercado Libre no le da permiso a
  // esta aplicación para esta consulta.») se lanzaba y tumbaba la venta.
  it("un 403 o un 5xx al leer la publicación no tumba la venta: se guarda sin foto y con el SKU de la orden", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url);
        if (u.pathname === "/orders/search") {
          return json({ results: u.searchParams.get("offset") === "0" ? [orden(301, { shipping: null }), orden(302, { shipping: null })] : [] });
        }
        if (u.pathname === "/items") return u.searchParams.get("ids") === "MCO301" ? json({ message: "forbidden" }, 403) : json({}, 500);
        throw new Error(`fetch no esperado: ${u.pathname}`);
      })
    );
    const resultado = await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", { desde: new Date("2026-10-20T00:00:00Z") }, sinEspera);
    expect(resultado).toMatchObject({ leidas: 2, guardadas: 2, fallidas: 0 });
    const filas = await dbComoEmpresa(empresaId, (tx) =>
      tx
        .select({ orden: pedidos.pedidoIdExterno, sku: pedidoItems.skuCodigo, imagen: pedidoItems.imagenUrl })
        .from(pedidoItems)
        .innerJoin(pedidos, eq(pedidos.id, pedidoItems.pedidoId))
        .where(and(eq(pedidos.empresaId, empresaId), inArray(pedidos.pedidoIdExterno, ["301", "302"])))
    );
    expect(filas.map((f) => [f.orden, f.sku, f.imagen]).sort()).toEqual([
      ["301", "SYNC-1", null],
      ["302", "SYNC-1", null],
    ]);
  });

  // Issue #805: la foto no se pierde si el multiget falla una vez.
  it("si el multiget de /items da 403, 5xx o code != 200, reintenta SOLO esas líneas por /items/{id} y guarda la foto", async () => {
    const pedidosItems: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url);
        if (u.pathname === "/orders/search") {
          return json({ results: u.searchParams.get("offset") === "0" ? [orden(801, { shipping: null }), orden(802, { shipping: null }), orden(803, { shipping: null })] : [] });
        }
        if (u.pathname === "/items") {
          const ids = u.searchParams.get("ids");
          if (ids === "MCO801") return json({ message: "forbidden" }, 403);
          if (ids === "MCO802") return json({}, 500);
          return json([{ code: 404, body: { id: "MCO803" } }]);
        }
        if (u.pathname.startsWith("/items/")) {
          pedidosItems.push(u.pathname + u.search);
          return json({ id: u.pathname.split("/")[2], secure_thumbnail: `https://http2.mlstatic.com/D_${u.pathname.split("/")[2]}.jpg` });
        }
        throw new Error(`fetch no esperado: ${u.pathname}`);
      })
    );
    const resultado = await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", { desde: new Date("2026-10-20T00:00:00Z") }, sinEspera);
    expect(resultado).toMatchObject({ leidas: 3, guardadas: 3, fallidas: 0 });
    expect(pedidosItems).toEqual([
      "/items/MCO801?attributes=id,secure_thumbnail,thumbnail",
      "/items/MCO802?attributes=id,secure_thumbnail,thumbnail",
      "/items/MCO803?attributes=id,secure_thumbnail,thumbnail",
    ]);
    const filas = await dbComoEmpresa(empresaId, (tx) =>
      tx
        .select({ orden: pedidos.pedidoIdExterno, imagen: pedidoItems.imagenUrl })
        .from(pedidoItems)
        .innerJoin(pedidos, eq(pedidos.id, pedidoItems.pedidoId))
        .where(and(eq(pedidos.empresaId, empresaId), inArray(pedidos.pedidoIdExterno, ["801", "802", "803"])))
    );
    expect(filas.map((f) => [f.orden, f.imagen]).sort()).toEqual([
      ["801", "https://http2.mlstatic.com/D_MCO801.jpg"],
      ["802", "https://http2.mlstatic.com/D_MCO802.jpg"],
      ["803", "https://http2.mlstatic.com/D_MCO803.jpg"],
    ]);
  });

  it("si el detalle de la orden falla, se guarda igual con sale_fee × cantidad del listado", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url);
        if (u.pathname === "/orders/search") {
          return json({
            results:
              u.searchParams.get("offset") === "0"
                ? [orden(301, { shipping: null, order_items: [{ item: { id: "MCO301", title: "Producto 301", seller_sku: "SYNC-1" }, quantity: 2, unit_price: 40000, sale_fee: 4550 }] })]
                : [],
          });
        }
        if (u.pathname === "/orders/301") return json({ message: "error" }, 500);
        if (u.pathname === "/items") return json([]);
        throw new Error(`fetch no esperado: ${u.pathname}`);
      })
    );
    const resultado = await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", { desde: new Date("2026-10-20T00:00:00Z") }, sinEspera);
    expect(resultado).toMatchObject({ leidas: 1, guardadas: 1, fallidas: 0 });
    const [cabecera] = await dbComoEmpresa(empresaId, (tx) =>
      tx.select({ comisionMl: pedidosFinanzas.comisionMl }).from(pedidosFinanzas).innerJoin(pedidos, eq(pedidos.id, pedidosFinanzas.pedidoId)).where(eq(pedidos.pedidoIdExterno, "301"))
    );
    expect(cabecera.comisionMl).toBe("9100.00");
    vi.restoreAllMocks();
  });

  it("429 persistente corta la cuenta sin perder lo hecho y deja constancia en auditoria", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 429)));
    const esperas: number[] = [];
    const resultado = await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", { desde: new Date("2026-10-20T00:00:00Z") }, async (ms) => {
      esperas.push(ms);
    });
    expect(resultado).toMatchObject({ leidas: 0, cortadaPorLimite: true });
    // Espera creciente entre reintentos.
    expect(esperas).toEqual([1000, 2000, 4000, 8000]);

    const filas = await dbComoEmpresa(empresaId, (tx) =>
      tx.select().from(auditoria).where(and(eq(auditoria.empresaId, empresaId), eq(auditoria.accion, "sincronizar_ventas")))
    );
    expect(filas.some((f) => f.actorTipo === "sistema" && f.usuarioId === null && f.detalle?.includes("cortada por el límite"))).toBe(true);
  });

  // Bug real en staging (19-nov): «Traer ventas de este mes» guardaba la
  // venta pero por-cobrar quedaba en 0, sin ningún log de la liberación.
  // Una orden YA guardada sin fecha de liberación tiene que recibirla al
  // volver a sincronizar (upsert), y cada salida deja rastro sin token.
  it("una orden ya existente sin fecha_liberacion la recibe al volver a sincronizar", async () => {
    olvidarPermisosLiberacion();
    const pagoOrden = { id: 91234567801, status: "approved", date_approved: "2026-11-19T10:00:00.000-05:00", transaction_amount: 80000 };
    let pagoDisponible = false;
    const fetchMock = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname === "/orders/search") {
        return json({ results: u.searchParams.get("offset") === "0" ? [orden(701, { shipping: null, payments: [pagoOrden] })] : [] });
      }
      if (u.pathname === "/orders/701") return json(orden(701, { shipping: null, payments: [pagoOrden] }));
      if (u.pathname === "/items") return json([]);
      if (u.pathname === "/v1/payments/91234567801") {
        if (!pagoDisponible) return json({ message: "not_found" }, 404);
        return json({ money_release_status: "pending", money_release_date: "2026-12-03T10:00:00.000-05:00", transaction_details: { net_received_amount: 66930.5 } });
      }
      throw new Error(`fetch no esperado: ${u.pathname}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const leerCabecera = async () => {
      const [fila] = await dbComoEmpresa(empresaId, (tx) =>
        tx
          .select({ estado: pedidosFinanzas.estadoLiberacion, fecha: pedidosFinanzas.fechaLiberacion, monto: pedidosFinanzas.montoPorLiberar })
          .from(pedidosFinanzas)
          .innerJoin(pedidos, eq(pedidos.id, pedidosFinanzas.pedidoId))
          .where(and(eq(pedidos.empresaId, empresaId), eq(pedidos.pedidoIdExterno, "701")))
      );
      return fila;
    };
    const rango = { desde: new Date("2026-11-01T05:00:00Z") };

    // 1ª corrida: la venta se guarda; ML todavía no da el pago → sin fecha, pero con aviso.
    await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", rango, sinEspera);
    expect(await leerCabecera()).toEqual({ estado: null, fecha: null, monto: null });
    expect(aviso.mock.calls.map((c) => String(c[0]))).toContain(
      `[liberacion] cuenta ${cuentaMlId}, orden 701: Mercado Libre respondió 404 al pedir el pago; queda sin fecha y se reintenta en la próxima sync.`
    );
    expect(info.mock.calls.map((c) => String(c[0]))).toContain(`[liberacion] cuenta ${cuentaMlId}: sin_dato 1.`);

    // 2ª corrida sobre la MISMA orden (ya existente, upsert): ahora sí recibe la fecha.
    pagoDisponible = true;
    await sincronizarVentasCuenta(empresaId, cuentaMlId, "123456", rango, sinEspera);
    expect(await leerCabecera()).toEqual({ estado: "pending", fecha: new Date("2026-12-03T15:00:00.000Z"), monto: "66930.50" });
    expect(info.mock.calls.map((c) => String(c[0]))).toContain(`[liberacion] cuenta ${cuentaMlId}: pendiente 1.`);

    // Ningún log lleva el token.
    const lineas = [...aviso.mock.calls, ...info.mock.calls].map((c) => c.join(" "));
    expect(lineas.every((l) => !/token|Bearer|APP_USR/i.test(l))).toBe(true);
    aviso.mockRestore();
    info.mockRestore();
  });
});
