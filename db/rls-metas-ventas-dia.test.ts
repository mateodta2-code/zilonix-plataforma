import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { guardarMetaVentasDia, leerMetaVentasDia, quitarMetaVentasDia } from "../lib/en-vivo/meta-dia";
import { dbComoEmpresa } from "./empresa-context";
import { metasVentasDia } from "./schema";
import { afirmarAislamiento, crearDosEmpresas, type ContextoDosEmpresas } from "./test-utils/aislamiento";

// Inicio «En vivo» (29-nov) — meta de ventas del día por empresa y moneda.
// Sin fila = sin meta. La RLS aísla; quién la cambia (solo el Dueño) lo
// pide app/panel/en-vivo/actions.ts.

describe("metas_ventas_dia (RLS, En vivo 29-nov)", () => {
  let contexto: ContextoDosEmpresas;
  let metaAId: string;

  beforeAll(async () => {
    contexto = await crearDosEmpresas();
    const fila = await afirmarAislamiento(contexto, metasVentasDia, (tx, empresaId) =>
      tx.insert(metasVentasDia).values({ empresaId, monto: "3000000.00" }).returning({ id: metasVentasDia.id })
    );
    metaAId = fila.id;
  });

  it("sin fila la lectura es null, y la moneda por defecto es COP", async () => {
    expect(await leerMetaVentasDia(contexto.empresaBId, "COP")).toBeNull();
    expect(await leerMetaVentasDia(contexto.empresaAId, "USD")).toBeNull();
    expect(await leerMetaVentasDia(contexto.empresaAId, "COP")).toBe("3000000.00");
  });

  it("una meta 0 o negativa falla, y repetir empresa+moneda falla", async () => {
    for (const monto of ["0", "-1"]) {
      await expect(dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(metasVentasDia).values({ empresaId: contexto.empresaAId, monto, moneda: "USD" }))).rejects.toThrow();
    }
    await expect(dbComoEmpresa(contexto.empresaAId, (tx) => tx.insert(metasVentasDia).values({ empresaId: contexto.empresaAId, monto: "1.00" }))).rejects.toThrow();
  });

  it("guardar cambia la meta de A; B no la puede cambiar ni borrar ni insertar con el id de A", async () => {
    await guardarMetaVentasDia({ empresaId: contexto.empresaAId, usuarioId: contexto.usuarioAId, monto: "4500000.00", moneda: "COP" });
    expect(await leerMetaVentasDia(contexto.empresaAId, "COP")).toBe("4500000.00");

    const tocadas = await dbComoEmpresa(contexto.empresaBId, (tx) =>
      tx.update(metasVentasDia).set({ monto: "1.00" }).where(eq(metasVentasDia.id, metaAId)).returning({ id: metasVentasDia.id })
    );
    expect(tocadas).toHaveLength(0);
    const borradas = await dbComoEmpresa(contexto.empresaBId, (tx) => tx.delete(metasVentasDia).where(eq(metasVentasDia.id, metaAId)).returning({ id: metasVentasDia.id }));
    expect(borradas).toHaveLength(0);
    await expect(
      dbComoEmpresa(contexto.empresaBId, (tx) => tx.insert(metasVentasDia).values({ empresaId: contexto.empresaAId, monto: "10.00", moneda: "EUR" }))
    ).rejects.toThrow();
    expect(await leerMetaVentasDia(contexto.empresaAId, "COP")).toBe("4500000.00");
  });

  it("quitar la meta de B no toca la de A", async () => {
    await guardarMetaVentasDia({ empresaId: contexto.empresaBId, usuarioId: contexto.usuarioBId, monto: "100000.00", moneda: "COP" });
    await quitarMetaVentasDia({ empresaId: contexto.empresaBId, usuarioId: contexto.usuarioBId, moneda: "COP" });
    expect(await leerMetaVentasDia(contexto.empresaBId, "COP")).toBeNull();
    expect(await leerMetaVentasDia(contexto.empresaAId, "COP")).toBe("4500000.00");
  });
});
