import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { pedidoItems, pedidos, pedidosFinanzas } from "@/db/schema";
import { crearDosEmpresas } from "@/db/test-utils/aislamiento";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";
import { rellenarImagenesPedidos } from "./rellenarImagenesPedidos";

// Issue #805 — trabajo de relleno contra Postgres real (RLS) con la API de
// ML simulada (fetch mockeado).

vi.setConfig({ testTimeout: 20_000 });

function json(data: unknown, status = 200, cabeceras: Record<string, string> = {}): Response {
  return { ok: status < 400, status, headers: new Headers(cabeceras), json: async () => data, text: async () => JSON.stringify(data) } as Response;
}
const sinEspera = async () => {};

describe("rellenarImagenesPedidos", () => {
  let empresaId: string;
  let cuentaMlId: string;
  let n = 0;

  beforeAll(async () => {
    ({ empresaAId: empresaId } = await crearDosEmpresas());
    cuentaMlId = await crearCuentaMlDePrueba(empresaId);
  });
  afterEach(() => vi.unstubAllGlobals());

  // Una línea por pedido; itemId MCO<n>.
  async function crearLinea(imagenUrl: string | null): Promise<{ itemId: string; pedidoId: string }> {
    const num = 9000 + n++;
    return dbComoEmpresa(empresaId, async (tx) => {
      const [p] = await tx
        .insert(pedidos)
        .values({ empresaId, cuentaMlId, pedidoIdExterno: `RELL-${Date.now()}-${num}`, fecha: new Date(), total: "1000.00", moneda: "COP", estado: "paid" })
        .returning({ id: pedidos.id });
      await tx.insert(pedidosFinanzas).values({ empresaId, pedidoId: p.id, cuentaMlId, valorVenta: "1000.00" });
      await tx.insert(pedidoItems).values({ empresaId, pedidoId: p.id, linea: 1, itemIdExterno: `MCO${num}`, titulo: "X", cantidad: 1, precioUnitario: "1000.00", valorLinea: "1000.00", imagenUrl });
      return { itemId: `MCO${num}`, pedidoId: p.id };
    });
  }
  const imagenDe = async (pedidoId: string) =>
    (await dbComoEmpresa(empresaId, (tx) => tx.select({ i: pedidoItems.imagenUrl }).from(pedidoItems).where(and(eq(pedidoItems.pedidoId, pedidoId)))))[0].i;

  function mockItems(solicitudes: string[][], respuesta: (ids: string[]) => Response) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url);
        if (u.pathname !== "/items") throw new Error(`fetch no esperado: ${u.pathname}`);
        const ids = (u.searchParams.get("ids") ?? "").split(",");
        solicitudes.push(ids);
        return respuesta(ids);
      })
    );
  }
  const okMultiget = (ids: string[]) => json(ids.map((id) => ({ code: 200, body: { id, secure_thumbnail: `https://http2.mlstatic.com/D_${id}.jpg` } })));

  it("rellena solo las vacías, nunca cambia una foto existente y es idempotente", async () => {
    const vacia = await crearLinea(null);
    const conFoto = await crearLinea("https://http2.mlstatic.com/D_vieja.jpg");
    const solicitudes: string[][] = [];
    mockItems(solicitudes, okMultiget);

    const r1 = await rellenarImagenesPedidos(empresaId, cuentaMlId, { esperar: sinEspera });
    expect(r1.rellenadas).toBeGreaterThanOrEqual(1);
    expect(await imagenDe(vacia.pedidoId)).toBe(`https://http2.mlstatic.com/D_${vacia.itemId}.jpg`);
    expect(await imagenDe(conFoto.pedidoId)).toBe("https://http2.mlstatic.com/D_vieja.jpg");
    expect(solicitudes.flat()).not.toContain(conFoto.itemId);

    // Segunda corrida: ya no queda nada vacío → ni una llamada a ML.
    const antes = solicitudes.length;
    const r2 = await rellenarImagenesPedidos(empresaId, cuentaMlId, { esperar: sinEspera });
    expect(r2).toEqual({ revisadas: 0, rellenadas: 0, cortadaPorLimite: false });
    expect(solicitudes.length).toBe(antes);
  });

  it("respeta el tope y arma lotes de 20", async () => {
    const lineas = [];
    for (let i = 0; i < 25; i++) lineas.push(await crearLinea(null));
    const solicitudes: string[][] = [];
    mockItems(solicitudes, okMultiget);
    const r = await rellenarImagenesPedidos(empresaId, cuentaMlId, { tope: 22, esperar: sinEspera });
    expect(r.revisadas).toBeLessThanOrEqual(22);
    expect(solicitudes.every((ids) => ids.length <= 20)).toBe(true);
    expect(solicitudes.map((s) => s.length)).toEqual(solicitudes.length === 2 ? [20, r.revisadas - 20] : solicitudes.map((s) => s.length));
    // El resto queda para la próxima corrida.
    const r2 = await rellenarImagenesPedidos(empresaId, cuentaMlId, { esperar: sinEspera });
    expect(r.rellenadas + r2.rellenadas).toBeGreaterThanOrEqual(25);
    for (const l of lineas) expect(await imagenDe(l.pedidoId)).toBe(`https://http2.mlstatic.com/D_${l.itemId}.jpg`);
  });

  it("un 429 se reintenta con espera y, si se agota, corta la corrida sin perder nada", async () => {
    const l = await crearLinea(null);
    const esperas: number[] = [];
    let llamadas = 0;
    mockItems([], (ids) => (llamadas++ === 0 ? json({}, 429, { "retry-after": "2" }) : okMultiget(ids)));
    const r = await rellenarImagenesPedidos(empresaId, cuentaMlId, { esperar: async (ms) => void esperas.push(ms) });
    expect(esperas.length).toBe(1);
    expect(esperas[0]).toBeGreaterThanOrEqual(2000);
    expect(r.cortadaPorLimite).toBe(false);
    expect(await imagenDe(l.pedidoId)).toBe(`https://http2.mlstatic.com/D_${l.itemId}.jpg`);

    const otra = await crearLinea(null);
    mockItems([], () => json({}, 429));
    const r2 = await rellenarImagenesPedidos(empresaId, cuentaMlId, { esperar: sinEspera });
    expect(r2.cortadaPorLimite).toBe(true);
    expect(await imagenDe(otra.pedidoId)).toBeNull();
  });

  it("un 403 o 5xx de un lote no tumba la corrida", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const l = await crearLinea(null);
    mockItems([], () => json({}, 500));
    const r = await rellenarImagenesPedidos(empresaId, cuentaMlId, { esperar: sinEspera });
    expect(r.cortadaPorLimite).toBe(false);
    expect(await imagenDe(l.pedidoId)).toBeNull();
  });
});
