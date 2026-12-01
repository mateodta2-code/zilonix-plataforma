import { inArray } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { publicaciones } from "@/db/schema";
import { crearDosEmpresas } from "@/db/test-utils/aislamiento";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";

// Issue #128 — trabajo «Actualizar SKU desde ML» contra Postgres real,
// con fetch simulado: pedirLecturaMl (lib/ml/cliente.ts) corre de verdad
// y lanza sus clases reales (LimiteMercadoLibreError, MlNoAutorizadoError),
// las mismas que el trabajo compara con instanceof. Mockear el módulo
// cliente.ts rompía ese instanceof.
import { actualizarSkuPublicacionesMl } from "./actualizarSkuPublicacionesMl";

const sinEspera = async () => {};
const opciones = (tope: number) => ({ tope, token: "tok", esperar: sinEspera });

const respuesta = (status: number, data: unknown) =>
  ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => data, text: async () => JSON.stringify(data) }) as Response;

const urls: string[] = [];
const idsPedidos = (url: string) => new URL(url).searchParams.get("ids")?.split(",") ?? [];

// Responde el multiget con cada id pedido; `fallan` devuelve code 404.
function multigetOk(fallan: string[] = []) {
  return vi.fn(async (url: string) => {
    urls.push(url);
    return respuesta(
      200,
      idsPedidos(url).map((id) => (fallan.includes(id) ? { code: 404, body: null } : { code: 200, body: { id, attributes: [{ id: "SELLER_SKU", value_name: `sku-${id}` }] } }))
    );
  });
}

async function preparar(filas: { skuMlSincronizadoTs?: Date | null; ultimoErrorSkuMl?: string | null }[]) {
  const { empresaAId: empresaId } = await crearDosEmpresas();
  const cuentaMlId = await crearCuentaMlDePrueba(empresaId);
  const insertadas = await dbComoEmpresa(empresaId, (tx) =>
    tx
      .insert(publicaciones)
      .values(
        filas.map((f, i) => ({
          empresaId,
          cuentaMlId,
          publicacionIdExterno: `MCO${Date.now() % 1e8}${i}${Math.floor(Math.random() * 1e4)}`,
          titulo: `Pub ${i}`,
          precio: "1000",
          stock: 1,
          skuMlSincronizadoTs: f.skuMlSincronizadoTs ?? null,
          ultimoErrorSkuMl: f.ultimoErrorSkuMl ?? null,
        }))
      )
      .returning({ id: publicaciones.id, externo: publicaciones.publicacionIdExterno })
  );
  const leer = async () =>
    dbComoEmpresa(empresaId, (tx) =>
      tx.select().from(publicaciones).where(inArray(publicaciones.id, insertadas.map((p) => p.id)))
    );
  return { empresaId, cuentaMlId, pubs: insertadas, leer };
}

describe("actualizarSkuPublicacionesMl (issue #128)", () => {
  vi.setConfig({ testTimeout: 20_000 });
  afterEach(() => {
    vi.unstubAllGlobals();
    urls.length = 0;
  });

  it("orden: primero las nunca intentadas; una con error no ocupa el tope; luego la reintenta", async () => {
    const viejo = new Date("2026-01-01T00:00:00Z");
    const { empresaId, cuentaMlId, pubs, leer } = await preparar([
      { ultimoErrorSkuMl: "mp_403" }, // 0: con error
      { skuMlSincronizadoTs: viejo }, // 1: leída hace tiempo
      {}, // 2: nunca intentada
      {}, // 3: nunca intentada
    ]);
    vi.stubGlobal("fetch", multigetOk());

    const r = await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(2));
    expect(r).toMatchObject({ revisadas: 2, actualizadas: 2, conError: 0, cortada: null });
    const pedidas = idsPedidos(urls[0]);
    expect(pedidas.sort()).toEqual([pubs[2].externo, pubs[3].externo].sort());

    // Siguiente corrida: la del error (sin fecha) antes que la leída hace tiempo.
    urls.length = 0;
    await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(1));
    expect(idsPedidos(urls[0])).toEqual([pubs[0].externo]);
    const filas = await leer();
    const con = (i: number) => filas.find((f) => f.id === pubs[i].id)!;
    expect(con(0).skuMl).toBe(`SKU-${pubs[0].externo}`);
    expect(con(0).ultimoErrorSkuMl).toBeNull();
    expect(con(1).skuMlSincronizadoTs?.toISOString()).toBe(viejo.toISOString());
  });

  it("una publicación que falla queda con su código y no frena a las demás", async () => {
    const { empresaId, cuentaMlId, pubs, leer } = await preparar([{}, {}, {}]);
    vi.stubGlobal("fetch", multigetOk([pubs[1].externo]));
    const r = await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(10));
    expect(r).toMatchObject({ revisadas: 3, actualizadas: 2, conError: 1 });
    const filas = await leer();
    expect(filas.find((f) => f.id === pubs[1].id)?.ultimoErrorSkuMl).toBe("mp_http");
    expect(filas.filter((f) => f.skuMl !== null)).toHaveLength(2);
  });

  it("429 agotado corta la corrida y deja mp_429 en el lote", async () => {
    const { empresaId, cuentaMlId, leer } = await preparar([{}, {}]);
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(429, {})));
    const r = await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(10));
    expect(r.cortada).toBe("429");
    expect((await leer()).map((f) => f.ultimoErrorSkuMl)).toEqual(["mp_429", "mp_429"]);
  });

  it("401 corta la corrida con mp_401", async () => {
    const { empresaId, cuentaMlId, leer } = await preparar([{}]);
    vi.stubGlobal("fetch", vi.fn(async () => respuesta(401, {})));
    const r = await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(10));
    expect(r.cortada).toBe("401");
    const [fila] = await leer();
    expect(fila.ultimoErrorSkuMl).toBe("mp_401");
    expect(fila.skuMlSincronizadoTs).toBeNull();
  });
});
