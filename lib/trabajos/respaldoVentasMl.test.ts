import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { dbSuperadmin } from "@/db/superadmin-context";
import { auditoria, avisosMl, cuentasMl, empresas, pedidoItems, pedidos, pedidosFinanzas } from "@/db/schema";
import { sincronizarVentasCuenta } from "@/lib/ml/ventas-finanzas";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";
import {
  FRANJAS_RESPALDO,
  cuentasParaRespaldo,
  franjaDeCuenta,
  minutoDeFranja,
  respaldarVentasCuenta,
  respaldarVentasMl,
  resultadoRespaldoVacio,
} from "./respaldoVentasMl";

vi.setConfig({ testTimeout: 20_000 });

function json(data: unknown, status = 200): Response {
  return { ok: status < 400, status, headers: new Headers(), json: async () => data, text: async () => JSON.stringify(data) } as Response;
}
const sinEspera = async () => {};
const enUnaHora = () => Date.now() + 3600_000;

function orden(id: number, aprobada: boolean) {
  return {
    id,
    date_created: new Date().toISOString(),
    status: aprobada ? "paid" : "payment_required",
    total_amount: 80000,
    currency_id: "COP",
    shipping: { id: 7000 + id },
    payments: [aprobada ? { status: "approved", date_approved: new Date().toISOString(), transaction_amount: 80000 } : { status: "pending", transaction_amount: 80000 }],
    order_items: [{ item: { id: `MCO${id}`, title: `Producto ${id}`, seller_sku: "RESP-1" }, quantity: 1, unit_price: 80000 }],
  };
}

function mockMl(ordenesBusqueda: () => unknown[], detalle: (id: number) => unknown) {
  return vi.fn(async (url: string) => {
    const u = new URL(url);
    if (u.pathname === "/orders/search") return json({ results: ordenesBusqueda() });
    const m = u.pathname.match(/^\/orders\/(\d+)$/);
    if (m) return json(detalle(Number(m[1])));
    if (/^\/shipments\/\d+$/.test(u.pathname)) return json({ status: "ready_to_ship", logistic_type: "xd_drop_off" });
    if (/^\/shipments\/\d+\/costs$/.test(u.pathname)) return json({ senders: [{ cost: 0 }] });
    if (/^\/shipments\/\d+\/sla$/.test(u.pathname)) return json({ status: "on_time", expected_date: "2026-10-31T20:00:00.000Z" });
    if (u.pathname === "/items") return json([]);
    return json({}, 404);
  });
}

async function empresaConCuenta() {
  const empresaId = randomUUID();
  await dbComoEmpresa(empresaId, (tx) => tx.insert(empresas).values({ id: empresaId, nombre: "Empresa respaldo (prueba)", nit: `TEST-RESP-${empresaId.slice(0, 8)}` }));
  const cuentaId = await crearCuentaMlDePrueba(empresaId);
  // El id real de ML es numérico y sincronizarVentasCuenta lo valida; el helper
  // genera `ml-user-<uuid>`, así que se reemplaza por uno numérico único.
  const cuentaIdExterna = String(100_000_000 + Math.floor(Math.random() * 900_000_000));
  await dbComoEmpresa(empresaId, (tx) => tx.update(cuentasMl).set({ cuentaIdExterna }).where(eq(cuentasMl.id, cuentaId)));
  return { empresaId, cuentaId, cuentaIdExterna };
}

afterEach(() => vi.unstubAllGlobals());

describe("cadencia del respaldo (funciones puras, reloj inyectado)", () => {
  it("en 15 minutos seguidos cada cuenta cae exactamente una vez y la carga se reparte", () => {
    const cuentas = Array.from({ length: 60 }, (_, i) => `ml-user-${1000 + i * 7}`);
    const inicio = Date.UTC(2026, 10, 30, 12, 3, 0);
    const veces = new Map<string, number>();
    const porMinuto: number[] = [];
    for (let m = 0; m < FRANJAS_RESPALDO; m++) {
      const franja = minutoDeFranja(new Date(inicio + m * 60_000));
      const hoy = cuentas.filter((c) => franjaDeCuenta(c) === franja);
      porMinuto.push(hoy.length);
      for (const c of hoy) veces.set(c, (veces.get(c) ?? 0) + 1);
    }
    for (const c of cuentas) expect(veces.get(c)).toBe(1);
    expect(Math.max(...porMinuto)).toBeLessThan(cuentas.length); // nunca todas en la misma llamada
  });

  it("franjaDeCuenta es estable y está entre 0 y 14", () => {
    expect(franjaDeCuenta("123456")).toBe(franjaDeCuenta("123456"));
    expect(franjaDeCuenta("123456")).toBeGreaterThanOrEqual(0);
    expect(franjaDeCuenta("123456")).toBeLessThan(FRANJAS_RESPALDO);
  });

  it("cuentasParaRespaldo devuelve la cuenta solo en el minuto de su franja", async () => {
    const { empresaId, cuentaIdExterna } = await empresaConCuenta();
    await dbComoEmpresa(empresaId, (tx) => tx.insert(avisosMl).values({ empresaId, cuentaIdExterna, topic: "items", resource: "/items/1", enviadoTs: new Date() }));
    const franja = franjaDeCuenta(cuentaIdExterna);
    const base = Math.floor(Date.now() / 900_000) * 900_000; // minuto 0 de un cuarto de hora (múltiplo de 15 min)
    const minutoSuyo = new Date(base + franja * 60_000);
    const otro = new Date(base + ((franja + 1) % FRANJAS_RESPALDO) * 60_000);
    expect((await cuentasParaRespaldo(minutoSuyo)).some((p) => p.cuentaIdExterna === cuentaIdExterna && p.empresaId === empresaId)).toBe(true);
    expect((await cuentasParaRespaldo(otro)).some((p) => p.cuentaIdExterna === cuentaIdExterna)).toBe(false);
  });
});

describe("respaldarVentasCuenta", () => {
  it("es idempotente: correrlo dos veces con la misma orden no duplica pedidos, finanzas ni ítems", async () => {
    const { empresaId, cuentaIdExterna } = await empresaConCuenta();
    vi.stubGlobal("fetch", mockMl(() => [orden(9101, true)], (id) => orden(id, true)));
    const par = { empresaId, cuentaIdExterna };
    const r = resultadoRespaldoVacio();
    await respaldarVentasCuenta(par, r, enUnaHora(), sinEspera);
    await respaldarVentasCuenta(par, r, enUnaHora(), sinEspera);
    expect(r.respaldoCuentas).toBe(2);
    expect(r.respaldoLeidas).toBe(2);

    const ps = await dbComoEmpresa(empresaId, (tx) => tx.select().from(pedidos).where(eq(pedidos.pedidoIdExterno, "9101")));
    expect(ps).toHaveLength(1);
    const fin = await dbComoEmpresa(empresaId, (tx) => tx.select().from(pedidosFinanzas).where(eq(pedidosFinanzas.pedidoId, ps[0].id)));
    expect(fin).toHaveLength(1);
    const items = await dbComoEmpresa(empresaId, (tx) => tx.select().from(pedidoItems).where(eq(pedidoItems.pedidoId, ps[0].id)));
    expect(items).toHaveLength(1);
  });

  it("una orden guardada sin fecha de pago se vuelve a pedir y queda con fecha", async () => {
    const { empresaId, cuentaIdExterna } = await empresaConCuenta();
    let aprobada = false;
    // La búsqueda por actualización no la trae la segunda vez: solo el reintento por id puede arreglarla.
    let busquedas = 0;
    const fetchMock = mockMl(() => (busquedas++ === 0 ? [orden(9201, false)] : []), (id) => orden(id, aprobada));
    vi.stubGlobal("fetch", fetchMock);
    const par = { empresaId, cuentaIdExterna };
    await respaldarVentasCuenta(par, resultadoRespaldoVacio(), enUnaHora(), sinEspera);
    const leer = async () => {
      const [p] = await dbComoEmpresa(empresaId, (tx) => tx.select().from(pedidos).where(eq(pedidos.pedidoIdExterno, "9201")));
      const [f] = await dbComoEmpresa(empresaId, (tx) => tx.select().from(pedidosFinanzas).where(eq(pedidosFinanzas.pedidoId, p.id)));
      return f;
    };
    expect((await leer()).fechaPagoAprobado).toBeNull();

    aprobada = true;
    await new Promise((r) => setTimeout(r, 20)); // la vuelta nueva empieza después de lo ya guardado
    const r = resultadoRespaldoVacio();
    await respaldarVentasCuenta(par, r, enUnaHora(), sinEspera);
    expect(r.respaldoSinFechaReintentadas).toBe(1);
    expect((await leer()).fechaPagoAprobado).not.toBeNull();
    expect(fetchMock.mock.calls.some((c) => new URL(c[0] as string).pathname === "/orders/9201")).toBe(true);
  });

  it("salta cuentas desconectadas, inexistentes o de empresa suspendida sin llamar a ML", async () => {
    const desconectada = await empresaConCuenta();
    await dbComoEmpresa(desconectada.empresaId, (tx) => tx.update(cuentasMl).set({ desconectadaTs: new Date() }).where(eq(cuentasMl.id, desconectada.cuentaId)));
    const suspendida = await empresaConCuenta();
    await dbSuperadmin.update(empresas).set({ estado: "suspendida", suspendidaMotivo: "Prueba", suspendidaTs: new Date() }).where(eq(empresas.id, suspendida.empresaId));
    const normal = await empresaConCuenta();

    const fetchMock = vi.fn(async () => json({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const r = resultadoRespaldoVacio();
    await respaldarVentasCuenta({ empresaId: desconectada.empresaId, cuentaIdExterna: desconectada.cuentaIdExterna }, r, enUnaHora(), sinEspera);
    await respaldarVentasCuenta({ empresaId: suspendida.empresaId, cuentaIdExterna: suspendida.cuentaIdExterna }, r, enUnaHora(), sinEspera);
    await respaldarVentasCuenta({ empresaId: normal.empresaId, cuentaIdExterna: "ml-user-que-no-existe" }, r, enUnaHora(), sinEspera);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.respaldoCuentas).toBe(0);
  });
});

describe("presupuesto y límite de ML", () => {
  it("con el tiempo agotado no hace nada", async () => {
    const fetchMock = vi.fn(async () => json({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await respaldarVentasMl(Date.now() - 1, sinEspera);
    expect(r).toEqual(resultadoRespaldoVacio());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ante un 429 persistente corta la cuenta limpio y lo cuenta", async () => {
    const { empresaId, cuentaIdExterna } = await empresaConCuenta();
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 429)));
    const r = resultadoRespaldoVacio();
    const completa = await respaldarVentasCuenta({ empresaId, cuentaIdExterna }, r, enUnaHora(), sinEspera);
    expect(completa).toBe(false);
    expect(r.respaldoCortadas).toBe(1);
  });

  it("un respaldo sin órdenes nuevas no inserta fila en auditoria; el sync manual sí", async () => {
    const { empresaId, cuentaId, cuentaIdExterna } = await empresaConCuenta();
    vi.stubGlobal("fetch", mockMl(() => [orden(9301, true)], (id) => orden(id, true)));
    const contar = async () =>
      (await dbComoEmpresa(empresaId, (tx) => tx.select().from(auditoria).where(eq(auditoria.entidadId, cuentaId)))).length;
    const par = { empresaId, cuentaIdExterna };
    await respaldarVentasCuenta(par, resultadoRespaldoVacio(), enUnaHora(), sinEspera); // orden nueva: deja fila
    expect(await contar()).toBe(1);
    await respaldarVentasCuenta(par, resultadoRespaldoVacio(), enUnaHora(), sinEspera); // sin cambios: ninguna
    expect(await contar()).toBe(1);
    await sincronizarVentasCuenta(empresaId, cuentaId, cuentaIdExterna, { desde: new Date(Date.now() - 3600_000) }, sinEspera); // manual: siempre
    expect(await contar()).toBe(2);
  });

  it("si el tiempo vence a mitad de la página guarda solo las órdenes anteriores y lo indica", async () => {
    const { empresaId, cuentaId, cuentaIdExterna } = await empresaConCuenta();
    // El reloj depende de un flag (no de un conteo de llamadas, que otras lecturas
    // de Date.now() —vigencia del token, etc.— desbaratan): vence cuando llega el
    // detalle de la primera orden, así la 9401 se guarda completa y el corte
    // ocurre antes de la segunda.
    let vencido = false;
    vi.stubGlobal("fetch", mockMl(() => [orden(9401, true), orden(9402, true), orden(9403, true)], (id) => {
      if (id === 9401) vencido = true;
      return orden(id, true);
    }));
    const desde = new Date(Date.now() - 3600_000);
    const limiteMs = Date.now() + 60_000;
    const real = Date.now.bind(Date);
    const reloj = vi.spyOn(Date, "now").mockImplementation(() => (vencido ? limiteMs + 1 : real()));
    try {
      const r = await sincronizarVentasCuenta(empresaId, cuentaId, cuentaIdExterna, { desde }, sinEspera, { limiteMs });
      expect(r.cortadaPorTiempo).toBe(true);
      expect(r.cortadaPorLimite).toBe(false);
      expect(r.guardadas).toBe(1);
    } finally {
      reloj.mockRestore();
    }
    const ps = await dbComoEmpresa(empresaId, (tx) => tx.select().from(pedidos));
    expect(ps.map((p) => p.pedidoIdExterno)).toEqual(["9401"]);
  });
});
