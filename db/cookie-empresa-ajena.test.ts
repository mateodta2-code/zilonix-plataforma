import { randomUUID } from "crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { membresias, roles } from "./schema";
import { crearDosEmpresas } from "./test-utils/aislamiento";

// Issue #844 — la cookie `empresa_actual` es solo una preferencia: apuntar
// a una empresa de la que no se es miembro no debe dar acceso a nada.
const estado = vi.hoisted(() => ({ usuarioId: "", cookie: "" }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => ({ value: estado.cookie }) }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@clerk/nextjs/server", () => ({ currentUser: async () => null }));
vi.mock("@/lib/usuarios", () => ({ obtenerOCrearUsuarioActual: async () => ({ id: estado.usuarioId }) }));

import { obtenerContextoPanel } from "@/lib/panel-contexto";
import { requierePermiso, SinPermisoError } from "@/lib/permisos";

describe("cookie empresa_actual de una empresa ajena (#844)", () => {
  let empresaA: string;
  let empresaB: string;
  let usuarioA: string;

  beforeAll(async () => {
    const ctx = await crearDosEmpresas();
    empresaA = ctx.empresaAId;
    empresaB = ctx.empresaBId;
    usuarioA = ctx.usuarioAId;
    const rolId = randomUUID();
    await dbComoEmpresa(empresaA, async (tx) => {
      await tx.insert(roles).values({ id: rolId, nombre: "Dueño", empresaId: empresaA });
      await tx.insert(membresias).values({ id: randomUUID(), usuarioId: usuarioA, empresaId: empresaA, rolId });
    });
    estado.usuarioId = usuarioA;
    estado.cookie = empresaB;
  });

  it("obtenerContextoPanel ignora la cookie y devuelve la empresa propia", async () => {
    const ctx = await obtenerContextoPanel();
    expect(ctx.activa.id).toBe(empresaA);
    expect(ctx.propias.map((e) => e.id)).not.toContain(empresaB);
  });

  it("requierePermiso sobre la empresa ajena lanza SinPermisoError", async () => {
    await expect(requierePermiso(usuarioA, empresaB, "ventas", "consultar")).rejects.toBeInstanceOf(SinPermisoError);
  });
});
