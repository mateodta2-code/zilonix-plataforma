import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { dbComoEmpresa } from "./empresa-context";
import { kardexMovimientos, skus } from "./schema";
import { crearDosEmpresas, type ContextoDosEmpresas } from "./test-utils/aislamiento";
import { crearBodega } from "../lib/inventario/bodegas";
import { crearProducto, editarProducto, ProductoInvalidoError } from "../lib/inventario/crear-producto";
import { leerFichasProducto } from "../lib/inventario/ficha-producto";

// Issue #280 — categoría y foto propia del SKU (migración 0063) contra
// Postgres real con app_user: los CHECK de la base, el alta/edición con
// lib/inventario/crear-producto.ts y el aislamiento entre empresas.

const FOTO = "https://res.cloudinary.com/demo/image/upload/v1/zilonix/linterna.jpg";

async function insertarSku(empresaId: string, valores: { categoria?: string | null; fotoUrl?: string | null }) {
  return dbComoEmpresa(empresaId, (tx) =>
    tx
      .insert(skus)
      .values({ empresaId, codigo: `CF-${randomUUID().slice(0, 8)}`, nombre: "Prueba", ...valores })
      .returning({ id: skus.id })
  );
}

describe("skus: categoría y foto (issue #280)", () => {
  let c: ContextoDosEmpresas;
  let bodegaA: string;
  let skuA: string;

  beforeAll(async () => {
    c = await crearDosEmpresas();
    ({ id: bodegaA } = await crearBodega(c.empresaAId, c.usuarioAId, { nombre: "Principal", tipo: "propia" }));
  });

  it("el CHECK rechaza una categoría fuera de la lista y una foto http://", async () => {
    await expect(insertarSku(c.empresaAId, { categoria: "xyz" })).rejects.toThrow();
    await expect(insertarSku(c.empresaAId, { categoria: "Tecnología" })).rejects.toThrow();
    await expect(insertarSku(c.empresaAId, { fotoUrl: "http://res.cloudinary.com/a.jpg" })).rejects.toThrow();
  });

  it("null en las dos (y valores válidos) entran", async () => {
    await expect(insertarSku(c.empresaAId, { categoria: null, fotoUrl: null })).resolves.toHaveLength(1);
    await expect(insertarSku(c.empresaAId, { categoria: "tecnologia", fotoUrl: FOTO })).resolves.toHaveLength(1);
  });

  it("crear «Linterna» con Hogar y foto: se guarda, Inventario la muestra sin ventas y el stock inicial sigue igual", async () => {
    const creado = await crearProducto(c.empresaAId, c.usuarioAId, {
      nombre: "Linterna",
      categoria: "Hogar",
      fotoUrl: FOTO,
      stockInicial: 3,
      bodegaId: bodegaA,
      operacionId: randomUUID(),
    });
    skuA = creado.skuId;
    const [fila] = await dbComoEmpresa(c.empresaAId, (tx) =>
      tx.select({ categoria: skus.categoria, fotoUrl: skus.fotoUrl }).from(skus).where(eq(skus.id, skuA))
    );
    expect(fila).toEqual({ categoria: "hogar", fotoUrl: FOTO });
    const kardex = await dbComoEmpresa(c.empresaAId, (tx) =>
      tx.select({ delta: kardexMovimientos.deltaDisponible }).from(kardexMovimientos).where(eq(kardexMovimientos.skuId, skuA))
    );
    expect(kardex).toEqual([{ delta: 3 }]);
    const fichas = await leerFichasProducto(c.empresaAId, [{ id: skuA, codigo: creado.codigo }]);
    expect(fichas.get(skuA)).toMatchObject({ fotoUrl: FOTO, fotoPropiaUrl: FOTO, categoria: "hogar" });
  });

  it("crear sin categoría ni foto funciona igual que antes", async () => {
    const creado = await crearProducto(c.empresaAId, c.usuarioAId, { nombre: "Sin extras", operacionId: randomUUID() });
    const [fila] = await dbComoEmpresa(c.empresaAId, (tx) =>
      tx.select({ categoria: skus.categoria, fotoUrl: skus.fotoUrl }).from(skus).where(eq(skus.id, creado.skuId))
    );
    expect(fila).toEqual({ categoria: null, fotoUrl: null });
  });

  it("un link de otro sitio se rechaza con mensaje claro y no crea nada", async () => {
    await expect(
      crearProducto(c.empresaAId, c.usuarioAId, { nombre: "Mala foto", fotoUrl: "https://drive.google.com/file/d/1/view", operacionId: randomUUID() })
    ).rejects.toThrow(ProductoInvalidoError);
  });

  it("editar categoría y foto no cambia código ni nombre; null borra la foto", async () => {
    const [antes] = await dbComoEmpresa(c.empresaAId, (tx) => tx.select().from(skus).where(eq(skus.id, skuA)));
    await editarProducto(c.empresaAId, c.usuarioAId, { skuId: skuA, nombre: antes.nombre, categoria: "tecnologia", fotoUrl: null });
    const [despues] = await dbComoEmpresa(c.empresaAId, (tx) => tx.select().from(skus).where(eq(skus.id, skuA)));
    expect(despues).toMatchObject({ codigo: antes.codigo, nombre: antes.nombre, categoria: "tecnologia", fotoUrl: null });
    // undefined = no se toca.
    await editarProducto(c.empresaAId, c.usuarioAId, { skuId: skuA, nombre: antes.nombre });
    const [igual] = await dbComoEmpresa(c.empresaAId, (tx) => tx.select({ categoria: skus.categoria }).from(skus).where(eq(skus.id, skuA)));
    expect(igual.categoria).toBe("tecnologia");
  });

  it("la empresa B no lee ni cambia la foto o categoría de un SKU de A", async () => {
    const leidas = await dbComoEmpresa(c.empresaBId, (tx) => tx.select({ fotoUrl: skus.fotoUrl }).from(skus).where(eq(skus.id, skuA)));
    expect(leidas).toEqual([]);
    const cambiadas = await dbComoEmpresa(c.empresaBId, (tx) =>
      tx.update(skus).set({ categoria: "otros", fotoUrl: FOTO }).where(and(eq(skus.id, skuA))).returning({ id: skus.id })
    );
    expect(cambiadas).toEqual([]);
    await expect(editarProducto(c.empresaBId, c.usuarioBId, { skuId: skuA, nombre: "Ajeno", categoria: "otros" })).rejects.toThrow(/no existe en tu empresa/);
    const fichasB = await leerFichasProducto(c.empresaBId, [{ id: skuA, codigo: "X" }]);
    expect(fichasB.get(skuA)).toMatchObject({ fotoPropiaUrl: null, categoria: null });
    const [enA] = await dbComoEmpresa(c.empresaAId, (tx) => tx.select({ categoria: skus.categoria }).from(skus).where(eq(skus.id, skuA)));
    expect(enA.categoria).toBe("tecnologia");
  });
});
