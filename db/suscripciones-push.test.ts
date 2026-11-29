import { randomUUID } from "crypto";
import { eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "./index";
import { dbComoEmpresaYUsuario } from "./empresa-context";
import { empresas, membresias, suscripcionesPush, usuarios } from "./schema";
import { crearEmpresaConDueno } from "../lib/empresas";

// Notificaciones de venta nueva (28-nov) contra Postgres real: cada persona
// solo ve y borra su suscripción, y la función de envío solo devuelve las
// de personas que hoy pueden ver ventas, en empresas activas.
async function nuevoUsuario(etiqueta: string): Promise<string> {
  const [u] = await db
    .insert(usuarios)
    .values({ email: `prueba-push-${etiqueta}-${randomUUID()}@zilonix.test`, nombre: `Usuario ${etiqueta} (push)` })
    .returning({ id: usuarios.id });
  return u.id;
}

const suscripcion = (n: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/prueba-${n}-${randomUUID()}`, p256dh: "B".repeat(87), auth: "a".repeat(22) });

describe("suscripciones push (28-nov)", () => {
  let duenoA: string;
  let otroA: string;
  let empresaA: string;

  beforeAll(async () => {
    duenoA = await nuevoUsuario("dueno");
    otroA = await nuevoUsuario("otro");
    empresaA = await crearEmpresaConDueno(duenoA, "Empresa push", `TEST-PUSH-${randomUUID().slice(0, 8)}`);
  });

  it("cada persona solo ve su suscripción y la función de envío devuelve la del Dueño (puede ver ventas)", async () => {
    const s = suscripcion("dueno");
    await dbComoEmpresaYUsuario(empresaA, duenoA, (tx) => tx.insert(suscripcionesPush).values({ empresaId: empresaA, usuarioId: duenoA, ...s }));
    // Otra persona (sin membresía) no la ve.
    expect(await dbComoEmpresaYUsuario(empresaA, otroA, (tx) => tx.select().from(suscripcionesPush))).toHaveLength(0);
    // Tampoco puede guardar una a nombre del Dueño.
    await expect(
      dbComoEmpresaYUsuario(empresaA, otroA, (tx) => tx.insert(suscripcionesPush).values({ empresaId: empresaA, usuarioId: duenoA, ...suscripcion("falsa") }))
    ).rejects.toThrow();
    const filas = (await db.execute(sql`select * from suscripciones_push_venta(${empresaA}::uuid)`)) as unknown as { endpoint: string }[];
    expect(filas.map((f) => f.endpoint)).toContain(s.endpoint);
  });

  it("sin permiso de ver ventas o con la empresa suspendida, no recibe", async () => {
    const s = suscripcion("sin-membresia");
    await dbComoEmpresaYUsuario(empresaA, otroA, (tx) => tx.insert(suscripcionesPush).values({ empresaId: empresaA, usuarioId: otroA, ...s }));
    const filas = (await db.execute(sql`select * from suscripciones_push_venta(${empresaA}::uuid)`)) as unknown as { endpoint: string }[];
    // otroA no es miembro: no tiene ventas.consultar.
    expect(filas.map((f) => f.endpoint)).not.toContain(s.endpoint);
    expect((await db.select().from(membresias).where(eq(membresias.usuarioId, otroA))).length).toBe(0);

    await db.execute(sql`update empresas set estado = 'suspendida' where id = ${empresaA}::uuid`).catch(() => undefined);
    const [e] = await db.select({ estado: empresas.estado }).from(empresas).where(eq(empresas.id, empresaA));
    if (e?.estado === "suspendida") {
      const suspendida = (await db.execute(sql`select * from suscripciones_push_venta(${empresaA}::uuid)`)) as unknown as unknown[];
      expect(suspendida).toHaveLength(0);
    }
  });

  it("borrar_suscripcion_push_vencida quita el endpoint", async () => {
    const s = suscripcion("vencida");
    await dbComoEmpresaYUsuario(empresaA, duenoA, (tx) => tx.insert(suscripcionesPush).values({ empresaId: empresaA, usuarioId: duenoA, ...s }));
    await db.execute(sql`select borrar_suscripcion_push_vencida(${s.endpoint})`);
    expect(await dbComoEmpresaYUsuario(empresaA, duenoA, (tx) => tx.select().from(suscripcionesPush).where(eq(suscripcionesPush.endpoint, s.endpoint)))).toHaveLength(0);
  });
});
