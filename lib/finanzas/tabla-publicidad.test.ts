import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { dbComoEmpresa } from "@/db/empresa-context";
import { configuracionFinanzas, cuentasMl, publicidadMetricasDiarias } from "@/db/schema";
import { crearCuentaMlDePrueba } from "@/db/test-utils/venta";
import { SinPermisoError } from "@/lib/permisos";
import { crearEmpresaConPermisos } from "@/lib/test-utils/empresa-con-permiso";
import { tramoDeFechas } from "./indicadores";
import { armarTablaPublicidad, bandaAcos, calcularAcos, calcularRoi, leerTablaPublicidad, type SumaCuentaPublicidad } from "./tabla-publicidad";

// Inicio (Refs #143, #255) — tabla de publicidad por cuenta. La parte
// pura sin base; la lectura contra Postgres real (RLS, patrón A/B).

vi.setConfig({ testTimeout: 30_000 });

const TRAMO = { desde: "2026-11-01", hasta: "2026-11-30" };

function suma(nickname: string, costo: string | null, ventas: string | null, valor: string | null, filas = 1): SumaCuentaPublicidad {
  return { cuentaMlId: `id-${nickname}`, nickname, filas, costo, ventas, valor };
}

describe("calcularAcos y bandaAcos", () => {
  it("ACOS sobre inversión SIN IVA, 1 decimal half-up", () => {
    expect(calcularAcos("41987.00", "1725840.00")).toEqual({ tipo: "valor", texto: "2.4", banda: "verde" });
    // 1.25 % exacto → 1.3 (half-up), 1.2499 % → 1.2.
    expect(calcularAcos("125.00", "10000.00")).toMatchObject({ texto: "1.3" });
    expect(calcularAcos("124.99", "10000.00")).toMatchObject({ texto: "1.2" });
  });

  it("valor 0: con gasto 0 es 0.0 %, con gasto es «sin ventas»; valor null es sin dato", () => {
    expect(calcularAcos("0.00", "0.00")).toEqual({ tipo: "valor", texto: "0.0", banda: "verde" });
    expect(calcularAcos("5000.00", "0.00")).toEqual({ tipo: "sinVentas" });
    expect(calcularAcos("5000.00", null)).toEqual({ tipo: "sinDato" });
  });

  it("bandas en el límite: 9.9 verde, 10.0 naranja, 19.9 naranja, 20.0 rojo", () => {
    expect(bandaAcos(BigInt(99))).toBe("verde");
    expect(bandaAcos(BigInt(100))).toBe("naranja");
    expect(bandaAcos(BigInt(199))).toBe("naranja");
    expect(bandaAcos(BigInt(200))).toBe("rojo");
    expect(calcularAcos("99.00", "1000.00")).toMatchObject({ texto: "9.9", banda: "verde" });
    expect(calcularAcos("100.00", "1000.00")).toMatchObject({ texto: "10.0", banda: "naranja" });
    expect(calcularAcos("199.00", "1000.00")).toMatchObject({ texto: "19.9", banda: "naranja" });
    expect(calcularAcos("200.00", "1000.00")).toMatchObject({ texto: "20.0", banda: "rojo" });
  });
});

describe("calcularRoi", () => {
  it("valor ÷ inversión CON IVA; inversión 0 → 0.0; IVA null → null", () => {
    expect(calcularRoi("1725840.00", "49964.53")).toBe("34.5");
    expect(calcularRoi("0.00", "0.00")).toBe("0.0");
    expect(calcularRoi("1000.00", null)).toBeNull();
    // 0.25x exacto → 0.3 (half-up).
    expect(calcularRoi("25.00", "100.00")).toBe("0.3");
  });
});

describe("armarTablaPublicidad", () => {
  it("IVA 19.00: fila de Juliana y total recalculado con las sumas (no promedio)", () => {
    const t = armarTablaPublicidad(
      [
        suma("JULIANA", "41987.00", "13", "1725840.00"),
        suma("OTRA", "375814.00", "30", "4132005.00"),
      ],
      "19.00",
      TRAMO
    );
    expect(t.filas[0].nickname).toBe("OTRA");
    expect(t.filas[1]).toEqual({
      cuentaMlId: "id-JULIANA",
      nickname: "JULIANA",
      invSinIva: "41987.00",
      invConIva: "49964.53",
      ventas: 13,
      valorVentas: "1725840.00",
      acos: { tipo: "valor", texto: "2.4", banda: "verde" },
      roi: "34.5",
    });
    expect(t.total).toMatchObject({
      nickname: "Σ TOTAL",
      invSinIva: "417801.00",
      ventas: 43,
      valorVentas: "5857845.00",
      acos: { tipo: "valor", texto: "7.1", banda: "verde" },
      roi: "11.8",
    });
    // Suma de la columna con IVA (cuadra con las filas).
    expect(t.total?.invConIva).toBe("497183.19");
    // Promediar los ACOS por cuenta daría otro número.
    expect(t.total?.acos).not.toMatchObject({ texto: "5.8" });
  });

  it("IVA null: con IVA y ROI en null, ACOS igual se calcula", () => {
    const t = armarTablaPublicidad([suma("A", "1000.00", "2", "20000.00")], null, TRAMO);
    expect(t.iva).toBeNull();
    expect(t.filas[0]).toMatchObject({ invConIva: null, roi: null, acos: { texto: "5.0" } });
    expect(t.total).toMatchObject({ invConIva: null, roi: null });
  });

  it("cuenta sin métricas sale en cero; gasto sin ventas es «sin ventas»; ventas NULL es sin dato", () => {
    const t = armarTablaPublicidad(
      [suma("CERO", null, null, null, 0), suma("GASTA", "5000.00", "0", "0.00"), suma("NULA", "100.00", null, "900.00")],
      "19.00",
      TRAMO
    );
    const cero = t.filas.find((f) => f.nickname === "CERO");
    expect(cero).toMatchObject({ invSinIva: "0.00", invConIva: "0.00", ventas: 0, valorVentas: "0.00", acos: { texto: "0.0" }, roi: "0.0" });
    expect(t.filas.find((f) => f.nickname === "GASTA")?.acos).toEqual({ tipo: "sinVentas" });
    expect(t.filas.find((f) => f.nickname === "NULA")?.ventas).toBeNull();
    // Una cuenta sin dato de ventas: el total de ventas no se inventa.
    expect(t.total?.ventas).toBeNull();
    expect(t.total?.valorVentas).toBe("900.00");
  });

  it("orden: mayor a menor inversión, empate por nickname, las de $0 al final por nickname", () => {
    const t = armarTablaPublicidad(
      [
        suma("ZETA", null, null, null, 0),
        suma("BETA", "100.00", "1", "1000.00"),
        suma("ALFA", null, null, null, 0),
        suma("GAMA", "900.00", "1", "1000.00"),
        suma("AAA", "100.00", "1", "1000.00"),
      ],
      "19.00",
      TRAMO
    );
    expect(t.filas.map((f) => f.nickname)).toEqual(["GAMA", "AAA", "BETA", "ALFA", "ZETA"]);
  });

  it("sin cuentas: sin filas y sin total", () => {
    expect(armarTablaPublicidad([], "19.00", TRAMO)).toMatchObject({ filas: [], total: null, desde: "2026-11-01", hasta: "2026-11-30" });
  });
});

describe("leerTablaPublicidad (Postgres real)", () => {
  const SOLO_CONSULTAR = [{ modulo: "finanzas" as const, accion: "consultar" as const }];
  const r = tramoDeFechas("2026-11-01", "2026-11-30");
  if ("error" in r) throw new Error(r.error);
  const tramo = r.tramo;

  async function cuenta(empresaId: string, nickname: string): Promise<string> {
    const id = await crearCuentaMlDePrueba(empresaId);
    await dbComoEmpresa(empresaId, (tx) => tx.update(cuentasMl).set({ nickname }).where(eq(cuentasMl.id, id)));
    return id;
  }

  it("todas las cuentas (la sin métricas en cero), solo nivel campaña y del rango; IVA de la configuración", async () => {
    const e = await crearEmpresaConPermisos("Tabla publicidad", SOLO_CONSULTAR);
    const juliana = await cuenta(e.empresaId, "JULIANA");
    await cuenta(e.empresaId, "SINADS");
    await dbComoEmpresa(e.empresaId, async (tx) => {
      await tx.insert(configuracionFinanzas).values({ empresaId: e.empresaId, ivaPublicidad: "19.00" });
      await tx.insert(publicidadMetricasDiarias).values([
        { empresaId: e.empresaId, cuentaMlId: juliana, nivel: "campana", entidadIdMl: "c1", fecha: "2026-11-02", costo: "20000.00", ventasPublicidad: 6, montoTotal: "800000.00" },
        { empresaId: e.empresaId, cuentaMlId: juliana, nivel: "campana", entidadIdMl: "c2", fecha: "2026-11-30", costo: "21987.00", ventasPublicidad: 7, montoTotal: "925840.00" },
        // Total de cuenta: no se suma (duplicaría).
        { empresaId: e.empresaId, cuentaMlId: juliana, nivel: "cuenta", entidadIdMl: "anunciante", fecha: "2026-11-02", costo: "99999.00", ventasPublicidad: 99, montoTotal: "1.00" },
        // Fuera del rango.
        { empresaId: e.empresaId, cuentaMlId: juliana, nivel: "campana", entidadIdMl: "c1", fecha: "2026-10-31", costo: "77777.00", ventasPublicidad: 1, montoTotal: "1.00" },
      ]);
    });

    const t = await leerTablaPublicidad(e.empresaId, e.usuarioId, tramo);
    expect(t.iva).toBe("19.00");
    expect(t.filas.map((f) => f.nickname)).toEqual(["JULIANA", "SINADS"]);
    expect(t.filas[0]).toMatchObject({ invSinIva: "41987.00", invConIva: "49964.53", ventas: 13, valorVentas: "1725840.00", acos: { texto: "2.4" }, roi: "34.5" });
    expect(t.filas[1]).toMatchObject({ invSinIva: "0.00", ventas: 0, valorVentas: "0.00", acos: { texto: "0.0" }, roi: "0.0" });
  });

  it("A/B y permiso: B no ve cuentas ni métricas de A; sin finanzas.consultar es SinPermisoError", async () => {
    const a = await crearEmpresaConPermisos("Tabla pub A", SOLO_CONSULTAR);
    const b = await crearEmpresaConPermisos("Tabla pub B", SOLO_CONSULTAR);
    const cuentaA = await cuenta(a.empresaId, "DE_A");
    await cuenta(b.empresaId, "DE_B");
    await dbComoEmpresa(a.empresaId, (tx) =>
      tx.insert(publicidadMetricasDiarias).values({ empresaId: a.empresaId, cuentaMlId: cuentaA, nivel: "campana", entidadIdMl: "c1", fecha: "2026-11-05", costo: "1000.00" })
    );

    const deB = await leerTablaPublicidad(b.empresaId, b.usuarioId, tramo);
    expect(deB.filas.map((f) => f.nickname)).toEqual(["DE_B"]);
    expect(deB.total?.invSinIva).toBe("0.00");
    expect(deB.iva).toBeNull();

    const sinFinanzas = await crearEmpresaConPermisos("Tabla pub sin finanzas", [{ modulo: "ventas", accion: "consultar" }]);
    await expect(leerTablaPublicidad(sinFinanzas.empresaId, sinFinanzas.usuarioId, tramo)).rejects.toBeInstanceOf(SinPermisoError);
    await expect(leerTablaPublicidad(a.empresaId, b.usuarioId, tramo)).rejects.toBeInstanceOf(SinPermisoError);
  });
});
