import { beforeEach, describe, expect, it, vi } from "vitest";

// «Actualizar desde Falabella» — sin base ni Falabella: se simulan la
// sesión, el permiso, las cuentas y la importación.

const estado = vi.hoisted(() => ({
  empresaActiva: "empresa-1",
  conPermiso: true,
  permisosPedidos: [] as string[],
  cuentas: [] as { id: string; nickname: string; ultimoVisto: Date | null }[],
}));
const importar = vi.hoisted(() => vi.fn());
const leerCuentas = vi.hoisted(() => vi.fn());
const auditorias = vi.hoisted(() => [] as { accion: string; detalle?: string }[]);

// Issue #842: mismo patrón que app/panel/en-vivo/actions.test.ts.
vi.mock("@/lib/inventario/sesion", () => {
  class EmpresaCambiadaError extends Error {}
  return {
    EmpresaCambiadaError,
    exigirEmpresaEsperada: async (esperada: unknown) => {
      if (esperada !== estado.empresaActiva) throw new EmpresaCambiadaError();
      return { usuarioId: "usuario-1", empresaId: estado.empresaActiva };
    },
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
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
  ESPERA_ENTRE_ACTUALIZACIONES_MS: 2 * 60 * 1000,
  cuentasParaActualizar: leerCuentas,
  importarListados: importar,
}));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: async (_e: string, fn: (tx: unknown) => Promise<unknown>) => fn({}) }));
vi.mock("@/lib/auditoria", () => ({ registrarAuditoria: async (_tx: unknown, entrada: { accion: string; detalle?: string }) => auditorias.push(entrada) }));

import type { actualizarListadosFalabella as Accion } from "./actions";

const INICIAL = { tipo: "inicial" as const, mensaje: "" };
const formulario = (empresa = "empresa-1") => {
  const f = new FormData();
  f.set("empresaEsperada", empresa);
  return f;
};

// El límite en memoria vive en el módulo: se recarga en cada prueba.
let actualizarListadosFalabella: typeof Accion;

describe("actualizarListadosFalabella", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ actualizarListadosFalabella } = await import("./actions"));
    estado.empresaActiva = "empresa-1";
    estado.conPermiso = true;
    estado.permisosPedidos = [];
    estado.cuentas = [{ id: "c1", nickname: "Tienda", ultimoVisto: null }];
    leerCuentas.mockReset();
    leerCuentas.mockImplementation(async () => estado.cuentas);
    importar.mockReset();
    importar.mockResolvedValue({ vistos: 7, paginas: 1, truncada: false, desactivados: 1 });
    auditorias.length = 0;
  });

  it("con otra empresa activa avisa y no lee datos ni llama a Falabella", async () => {
    estado.empresaActiva = "empresa-2";
    const r = await actualizarListadosFalabella(INICIAL, formulario("empresa-1"));
    expect(r).toEqual({ tipo: "aviso", mensaje: "La empresa activa cambió; recarga la pantalla." });
    expect(estado.permisosPedidos).toHaveLength(0);
    expect(leerCuentas).not.toHaveBeenCalled();
    expect(importar).not.toHaveBeenCalled();
    expect(auditorias).toHaveLength(0);
  });

  it("sin el campo empresaEsperada tampoco hace nada", async () => {
    const r = await actualizarListadosFalabella(INICIAL, new FormData());
    expect(r.tipo).toBe("aviso");
    expect(importar).not.toHaveBeenCalled();
  });

  it("sin permiso de inventario.modificar no lee cuentas ni llama a Falabella", async () => {
    estado.conPermiso = false;
    const r = await actualizarListadosFalabella(INICIAL, formulario());
    expect(estado.permisosPedidos[0]).toBe("inventario.modificar");
    expect(r.tipo).toBe("error");
    expect(leerCuentas).not.toHaveBeenCalled();
    expect(importar).not.toHaveBeenCalled();
    expect(auditorias).toHaveLength(0);
  });

  it("si la cuenta se vio hace menos de 2 minutos no llama a Falabella y lo dice", async () => {
    estado.cuentas = [{ id: "c1", nickname: "Tienda", ultimoVisto: new Date(Date.now() - 30_000) }];
    const r = await actualizarListadosFalabella(INICIAL, formulario());
    expect(r.tipo).toBe("aviso");
    expect(r.mensaje).toMatch(/menos de 2 minutos/);
    expect(importar).not.toHaveBeenCalled();
  });

  it("una cuenta sin filas tampoco se vuelve a pedir antes de 2 minutos", async () => {
    importar.mockResolvedValue({ vistos: 0, paginas: 1, truncada: false, desactivados: 0 });
    await actualizarListadosFalabella(INICIAL, formulario());
    const r = await actualizarListadosFalabella(INICIAL, formulario());
    expect(importar).toHaveBeenCalledTimes(1);
    expect(r.mensaje).toMatch(/menos de 2 minutos/);
  });

  it("un intento fallido también cuenta para el límite de 2 minutos", async () => {
    importar.mockRejectedValue(new Error("caída"));
    const primero = await actualizarListadosFalabella(INICIAL, formulario());
    expect(primero.tipo).toBe("error");
    const segundo = await actualizarListadosFalabella(INICIAL, formulario());
    expect(importar).toHaveBeenCalledTimes(1);
    expect(segundo.mensaje).toMatch(/menos de 2 minutos/);
  });

  it("el límite es por empresa: otra empresa con la misma cuenta sí importa", async () => {
    await actualizarListadosFalabella(INICIAL, formulario());
    estado.empresaActiva = "empresa-2";
    await actualizarListadosFalabella(INICIAL, formulario("empresa-2"));
    expect(importar).toHaveBeenCalledTimes(2);
  });

  it("importa cada cuenta conectada y audita solo conteos", async () => {
    estado.cuentas = [
      { id: "c1", nickname: "Tienda", ultimoVisto: new Date(Date.now() - 10 * 60_000) },
      { id: "c2", nickname: "Otra", ultimoVisto: null },
    ];
    const r = await actualizarListadosFalabella(INICIAL, formulario());
    expect(importar).toHaveBeenCalledTimes(2);
    expect(importar).toHaveBeenCalledWith("empresa-1", "c1");
    expect(r.tipo).toBe("ok");
    expect(auditorias).toHaveLength(1);
    expect(auditorias[0].accion).toBe("falabella.listados_actualizados");
    expect(auditorias[0].detalle).toMatch(/SKU vistos: 14/);
    expect(auditorias[0].detalle).not.toMatch(/@|https?:/);
  });
});
