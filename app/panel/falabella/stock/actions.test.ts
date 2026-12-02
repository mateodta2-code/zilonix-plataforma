import { beforeEach, describe, expect, it, vi } from "vitest";

// «Actualizar desde Falabella» — sin base ni Falabella: se simulan la
// sesión, el permiso, las cuentas y la importación.

const estado = vi.hoisted(() => ({
  conPermiso: true,
  permisosPedidos: [] as string[],
  cuentas: [] as { id: string; nickname: string; ultimoVisto: Date | null }[],
}));
const importar = vi.hoisted(() => vi.fn());
const auditorias = vi.hoisted(() => [] as { accion: string; detalle?: string }[]);

vi.mock("@/lib/usuarios", () => ({ obtenerOCrearUsuarioActual: async () => ({ id: "usuario-1" }) }));
vi.mock("@/lib/empresas", () => ({ listarEmpresasDeUsuario: async () => [{ id: "empresa-1" }] }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => ({ value: "empresa-1" }) }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/permisos", () => {
  class SinPermisoError extends Error {}
  return {
    SinPermisoError,
    requierePermiso: async (_u: string, _e: string, modulo: string, accion: string) => {
      estado.permisosPedidos.push(`${modulo}.${accion}`);
      if (!estado.conPermiso) throw new SinPermisoError("sin permiso");
    },
  };
});
vi.mock("@/lib/falabella/listados", () => ({
  cuentasParaActualizar: async () => estado.cuentas,
  importarListados: importar,
}));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: async (_e: string, fn: (tx: unknown) => Promise<unknown>) => fn({}) }));
vi.mock("@/lib/auditoria", () => ({ registrarAuditoria: async (_tx: unknown, entrada: { accion: string; detalle?: string }) => auditorias.push(entrada) }));

import { actualizarListadosFalabella } from "./actions";

const INICIAL = { tipo: "inicial" as const, mensaje: "" };

describe("actualizarListadosFalabella", () => {
  beforeEach(() => {
    estado.conPermiso = true;
    estado.permisosPedidos = [];
    estado.cuentas = [{ id: "c1", nickname: "Tienda", ultimoVisto: null }];
    importar.mockReset();
    importar.mockResolvedValue({ vistos: 7, paginas: 1, truncada: false, desactivados: 1 });
    auditorias.length = 0;
  });

  it("sin permiso de inventario.modificar no llama a Falabella", async () => {
    estado.conPermiso = false;
    const r = await actualizarListadosFalabella(INICIAL);
    expect(estado.permisosPedidos[0]).toBe("inventario.modificar");
    expect(r.tipo).toBe("error");
    expect(importar).not.toHaveBeenCalled();
    expect(auditorias).toHaveLength(0);
  });

  it("si la cuenta se vio hace menos de 2 minutos no llama a Falabella y lo dice", async () => {
    estado.cuentas = [{ id: "c1", nickname: "Tienda", ultimoVisto: new Date(Date.now() - 30_000) }];
    const r = await actualizarListadosFalabella(INICIAL);
    expect(r.tipo).toBe("aviso");
    expect(r.mensaje).toMatch(/menos de 2 minutos/);
    expect(importar).not.toHaveBeenCalled();
  });

  it("importa cada cuenta conectada y audita solo conteos", async () => {
    estado.cuentas = [
      { id: "c1", nickname: "Tienda", ultimoVisto: new Date(Date.now() - 10 * 60_000) },
      { id: "c2", nickname: "Otra", ultimoVisto: null },
    ];
    const r = await actualizarListadosFalabella(INICIAL);
    expect(importar).toHaveBeenCalledTimes(2);
    expect(r.tipo).toBe("ok");
    expect(auditorias).toHaveLength(1);
    expect(auditorias[0].accion).toBe("falabella.listados_actualizados");
    expect(auditorias[0].detalle).toMatch(/SKU vistos: 14/);
    expect(auditorias[0].detalle).not.toMatch(/@|https?:/);
  });
});
