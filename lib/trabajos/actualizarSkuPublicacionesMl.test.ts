import { inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { publicaciones } from "@/db/schema";
import { crearDosEmpresas } from "@/db/test-utils/aislamiento";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";

// Issue #128 — trabajo «Actualizar SKU desde ML» contra Postgres real,
// con la API de ML simulada en pedirLecturaMl (lib/ml/cliente.ts).
const pedirLecturaMl = vi.fn();
vi.mock("@/lib/ml/cliente", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ml/cliente")>();
  return { ...original, pedirLecturaMl: (...args: unknown[]) => pedirLecturaMl(...args) };
});

import { LimiteMercadoLibreError, MlNoAutorizadoError } from "@/lib/ml/cliente";
import { actualizarSkuPublicacionesMl } from "./actualizarSkuPublicacionesMl";

const sinEspera = async () => {};
const opciones = (tope: number) => ({ tope, token: "tok", esperar: sinEspera });

// Responde el multiget con cada id pedido; `fallan` devuelve code 404.
function multigetOk(fallan: string[] = []) {
  return async (_ruta: string, _token: string, op?: { query?: string }) => {
    const ids = new URLSearchParams(op?.query?.slice(1)).get("ids")?.split(",") ?? [];
    return {
      ok: true,
      data: ids.map((id) => (fallan.includes(id) ? { code: 404, body: null } : { code: 200, body: { id, attributes: [{ id: "SELLER_SKU", value_name: `sku-${id}` }] } })),
    };
  };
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
  beforeEach(() => pedirLecturaMl.mockReset());

  it("orden: primero las nunca intentadas; una con error no ocupa el tope; luego la reintenta", async () => {
    const viejo = new Date("2026-01-01T00:00:00Z");
    const { empresaId, cuentaMlId, pubs, leer } = await preparar([
      { ultimoErrorSkuMl: "mp_403" }, // 0: con error
      { skuMlSincronizadoTs: viejo }, // 1: leída hace tiempo
      {}, // 2: nunca intentada
      {}, // 3: nunca intentada
    ]);
    pedirLecturaMl.mockImplementation(multigetOk());

    const r = await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(2));
    expect(r).toMatchObject({ revisadas: 2, actualizadas: 2, conError: 0, cortada: null });
    const pedidas = new URLSearchParams(pedirLecturaMl.mock.calls[0][2].query.slice(1)).get("ids")!.split(",");
    expect(pedidas.sort()).toEqual([pubs[2].externo, pubs[3].externo].sort());

    // Siguiente corrida: la del error (sin fecha) antes que la leída hace tiempo.
    pedirLecturaMl.mockClear();
    await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(1));
    expect(pedirLecturaMl.mock.calls[0][2].query).toContain(pubs[0].externo);
    const filas = await leer();
    const con = (i: number) => filas.find((f) => f.id === pubs[i].id)!;
    expect(con(0).skuMl).toBe(`SKU-${pubs[0].externo}`);
    expect(con(0).ultimoErrorSkuMl).toBeNull();
    expect(con(1).skuMlSincronizadoTs?.toISOString()).toBe(viejo.toISOString());
  });

  it("una publicación que falla queda con su código y no frena a las demás", async () => {
    const { empresaId, cuentaMlId, pubs, leer } = await preparar([{}, {}, {}]);
    pedirLecturaMl.mockImplementation(multigetOk([pubs[1].externo]));
    const r = await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(10));
    expect(r).toMatchObject({ revisadas: 3, actualizadas: 2, conError: 1 });
    const filas = await leer();
    expect(filas.find((f) => f.id === pubs[1].id)?.ultimoErrorSkuMl).toBe("mp_http");
    expect(filas.filter((f) => f.skuMl !== null)).toHaveLength(2);
  });

  it("429 agotado corta la corrida y deja mp_429 en el lote", async () => {
    const { empresaId, cuentaMlId, leer } = await preparar([{}, {}]);
    pedirLecturaMl.mockRejectedValue(new LimiteMercadoLibreError(null));
    const r = await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(10));
    expect(r.cortada).toBe("429");
    expect((await leer()).map((f) => f.ultimoErrorSkuMl)).toEqual(["mp_429", "mp_429"]);
  });

  it("401 corta la corrida con mp_401", async () => {
    const { empresaId, cuentaMlId, leer } = await preparar([{}]);
    pedirLecturaMl.mockRejectedValue(new MlNoAutorizadoError());
    const r = await actualizarSkuPublicacionesMl(empresaId, cuentaMlId, opciones(10));
    expect(r.cortada).toBe("401");
    const [fila] = await leer();
    expect(fila.ultimoErrorSkuMl).toBe("mp_401");
    expect(fila.skuMlSincronizadoTs).toBeNull();
  });
});
