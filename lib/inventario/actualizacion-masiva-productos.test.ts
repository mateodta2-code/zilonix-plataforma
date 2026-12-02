import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it, vi } from "vitest";

// Sin base: db/index.ts exige DATABASE_URL_APP al importarse.
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));

import { leerXlsx, type Celda, type FilaArchivo } from "@/lib/importar-archivo";
import { armarXlsx } from "@/lib/xlsx-exportar";
import { crearXlsxDePrueba } from "@/lib/test-utils/xlsx";
import { filasDeArchivo, MAXIMO_PRODUCTOS_CARGA_MASIVA } from "./carga-masiva-productos";
import {
  armarDescargaParaEditar,
  AVISO_SIN_PERMISO_COSTOS,
  AVISO_STOCK_IGNORADO,
  COLUMNAS_ACTUALIZACION,
  parsearActualizacionMasiva,
  planificarActualizacion,
  type ProductoParaEditar,
  type SkuActual,
} from "./actualizacion-masiva-productos";

const CON_COSTOS = { puedeCambiarCostos: true };

function filas(...lineas: Array<Array<string | null>>): FilaArchivo[] {
  return lineas.map((celdas, i) => ({
    numeroFila: i + 1,
    celdas: celdas.map((c): Celda => (c === null || c === "" ? { tipo: "vacia" } : { tipo: "texto", valor: c })),
  }));
}

function delCsv(texto: string): FilaArchivo[] {
  const leido = filasDeArchivo("productos.csv", Buffer.from(texto, "utf8"));
  if (!leido.ok) throw new Error(leido.mensaje);
  return leido.filas;
}

function sku(codigo: string, extra: Partial<SkuActual> = {}): SkuActual {
  return {
    id: `id-${codigo}`,
    codigo,
    nombre: `Producto ${codigo}`,
    nombreBase: null,
    categoria: null,
    fotoUrl: null,
    costo: null,
    precioVenta: null,
    archivado: false,
    esKit: false,
    ...extra,
  };
}

function mapa(...lista: SkuActual[]): Map<string, SkuActual> {
  return new Map(lista.map((s) => [s.codigo.trim().toUpperCase(), s]));
}

// Issue #280 — actualización masiva de productos, sin base.
describe("actualización masiva de productos: parseo", () => {
  it("encabezado con alias (codigo, precio_venta, nombre base)", () => {
    const r = parsearActualizacionMasiva(filas(["codigo", "precio_venta", "nombre base"], ["a-1", "9900", "Linterna"]), CON_COSTOS);
    expect(r.rechazo).toBeNull();
    expect(r.lineas).toEqual([{ numeroLinea: 2, sku: "A-1", cambios: { precio: "9900", nombreBase: "Linterna" }, motivos: [] }]);
  });

  it(".csv con ; y montos 2.500,50", () => {
    const r = parsearActualizacionMasiva(delCsv("sku;costo;precio\nA-1;2.500,50;12.900\n"), CON_COSTOS);
    expect(r.rechazo).toBeNull();
    expect(r.lineas[0].cambios).toEqual({ costo: "2500.5", precio: "12900" });
  });

  it(".xlsx con celdas numéricas", () => {
    const hoja = leerXlsx(crearXlsxDePrueba([["sku", "costo", "precio", "categoria"], ["A-1", 2500.5, 12900, "Tecnología"]]));
    if (!hoja.ok) throw new Error(hoja.mensaje);
    const r = parsearActualizacionMasiva(hoja.filas, CON_COSTOS);
    expect(r.lineas[0].cambios).toEqual({ costo: "2500.5", precio: "12900", categoria: "tecnologia" });
  });

  it("falta sku → rechazo", () => {
    expect(parsearActualizacionMasiva(filas(["nombre", "categoria"], ["Linterna", "hogar"]), CON_COSTOS).rechazo).toBe("Falta la columna sku.");
  });

  it("ninguna columna editable → rechazo", () => {
    expect(parsearActualizacionMasiva(filas(["sku", "marca"], ["A-1", "Acme"]), CON_COSTOS).rechazo).toBe(
      "El archivo no trae ninguna columna para actualizar (nombre, producto_base, categoria, foto, costo o precio)."
    );
  });

  it("más de 1000 filas → rechazo con el mismo texto de la carga masiva", () => {
    const muchas = [["sku", "categoria"], ...Array.from({ length: MAXIMO_PRODUCTOS_CARGA_MASIVA + 1 }, (_, i) => [`S-${i}`, "hogar"])];
    expect(parsearActualizacionMasiva(filas(...muchas), CON_COSTOS).rechazo).toBe(
      `La carga tiene ${MAXIMO_PRODUCTOS_CARGA_MASIVA + 1} productos y el máximo es ${MAXIMO_PRODUCTOS_CARGA_MASIVA} por carga: pártela en varias.`
    );
  });

  it("encabezado sin datos y archivo vacío", () => {
    expect(parsearActualizacionMasiva(filas(["sku", "nombre"]), CON_COSTOS).rechazo).toBe("Solo llegó el encabezado: no hay productos para actualizar.");
    expect(parsearActualizacionMasiva([], CON_COSTOS).rechazo).toBe("No hay ninguna línea para actualizar.");
  });

  it("celda vacía no cambia: solo trae lo que viene lleno", () => {
    const r = parsearActualizacionMasiva(filas(["sku", "nombre", "categoria", "costo"], ["A-1", "", "hogar", ""], ["A-2", "", "", ""]), CON_COSTOS);
    expect(r.lineas.map((l) => l.cambios)).toEqual([{ categoria: "hogar" }, {}]);
    const plan = planificarActualizacion(r.lineas, mapa(sku("A-1"), sku("A-2")));
    expect(plan.lineas.map((l) => l.estado)).toEqual(["cambia", "sin_cambios"]);
    expect(plan.lineas[0].cambios).toEqual([{ campo: "categoria", etiqueta: "Categoría", antes: null, despues: "hogar" }]);
  });

  it("columna stock o cantidad: se ignora con aviso y el plan nunca trae stock", () => {
    const r = parsearActualizacionMasiva(filas(["sku", "stock", "cantidad", "nombre", "marca"], ["A-1", "50", "3", "Nuevo"]), CON_COSTOS);
    expect(r.avisos).toEqual([AVISO_STOCK_IGNORADO]);
    expect(r.columnasIgnoradas).toEqual(["marca"]);
    expect(r.lineas[0].cambios).toEqual({ nombre: "Nuevo" });
    const plan = planificarActualizacion(r.lineas, mapa(sku("A-1")));
    expect(plan.lineas[0].cambios.map((c) => c.campo)).toEqual(["nombre"]);
  });

  it("errores de validación solo en ESA fila", () => {
    const r = parsearActualizacionMasiva(
      filas(
        ["sku", "nombre", "categoria", "foto", "costo"],
        ["A-1", "", "Juguetería", "", ""],
        ["A-2", "", "", "https://drive.google.com/x", ""],
        ["A-3", "x".repeat(201), "", "", ""],
        ["A-4", "", "", "", "-5"],
        ["A-5", "", "", "", "abc"],
        ["A-6", "Bien", "hogar", "", "100"]
      ),
      CON_COSTOS
    );
    expect(r.lineas.map((l) => l.motivos.length > 0)).toEqual([true, true, true, true, true, false]);
    expect(r.lineas[1].motivos[0]).toMatch(/^Foto: /);
    expect(r.lineas[3].motivos[0]).toMatch(/^Costo: /);
    expect(r.lineas[5].cambios).toEqual({ nombre: "Bien", categoria: "hogar", costo: "100" });
  });

  it("SKU repetido en el archivo: la segunda es error", () => {
    const r = parsearActualizacionMasiva(filas(["sku", "nombre"], ["X1", "Uno"], [" x1 ", "Dos"]), CON_COSTOS);
    expect(r.lineas[0].motivos).toEqual([]);
    expect(r.lineas[1].motivos).toEqual(['El SKU "X1" está repetido en este archivo.']);
  });

  it("sin finanzas.modificar: costo y precio se ignoran con aviso; nombre y categoría sí", () => {
    const r = parsearActualizacionMasiva(filas(["sku", "nombre", "categoria", "costo", "precio"], ["A-1", "Nuevo", "hogar", "100", "200"]), {
      puedeCambiarCostos: false,
    });
    expect(r.avisos).toEqual([AVISO_SIN_PERMISO_COSTOS]);
    expect(r.lineas[0].cambios).toEqual({ nombre: "Nuevo", categoria: "hogar" });
  });

  it("sin finanzas.modificar y solo costo/precio → rechazo", () => {
    const r = parsearActualizacionMasiva(filas(["sku", "costo"], ["A-1", "100"]), { puedeCambiarCostos: false });
    expect(r.rechazo).toMatch(/Tu rol no puede cambiar costo ni precio/);
  });
});

describe("actualización masiva de productos: plan", () => {
  it("SKU inexistente → error de la fila; el plan nunca crea", () => {
    const r = parsearActualizacionMasiva(filas(["sku", "nombre"], ["NO-EXISTE", "Algo"]), CON_COSTOS);
    const plan = planificarActualizacion(r.lineas, mapa(sku("A-1")));
    expect(plan.lineas[0].estado).toBe("error");
    expect(plan.lineas[0].skuId).toBeNull();
    expect(plan.lineas[0].motivos[0]).toBe(
      'No existe un SKU con el código "NO-EXISTE" en tu empresa. Esta pantalla no crea productos; usa «Crear producto» o la carga masiva.'
    );
    expect(plan.resumen).toEqual({ aCambiar: 0, sinCambios: 0, conError: 1, archivados: 0 });
  });

  it("sin cambios: mismo nombre, misma categoría y 2500.50 = 2500.5", () => {
    const actual = sku("A-1", { nombre: "Linterna", categoria: "tecnologia", costo: "2500.50" });
    const r = parsearActualizacionMasiva(filas(["sku", "nombre", "categoria", "costo"], ["A-1", " Linterna ", "Tecnología", "2500.5"]), CON_COSTOS);
    expect(planificarActualizacion(r.lineas, mapa(actual)).lineas[0].estado).toBe("sin_cambios");
  });

  it("cambio real de costo: antes «2500.50», después «2500.5»", () => {
    const actual = sku("A-1", { costo: "2500.50" });
    const r = parsearActualizacionMasiva(filas(["sku", "costo"], ["A-1", "2.600,5"]), CON_COSTOS);
    const plan = planificarActualizacion(r.lineas, mapa(actual));
    expect(plan.lineas[0].cambios).toEqual([{ campo: "costo", etiqueta: "Costo", antes: "2500.50", despues: "2600.5" }]);
    const igual = planificarActualizacion(parsearActualizacionMasiva(filas(["sku", "costo"], ["A-1", "2500.5"]), CON_COSTOS).lineas, mapa(actual));
    expect(igual.lineas[0].estado).toBe("sin_cambios");
    const otro = planificarActualizacion(parsearActualizacionMasiva(filas(["sku", "costo"], ["A-1", "2500.6"]), CON_COSTOS).lineas, mapa(actual));
    expect(otro.lineas[0].cambios[0]).toMatchObject({ antes: "2500.50", despues: "2500.6" });
  });

  it("archivado: se planifica «cambia» y sigue marcado como archivado", () => {
    const r = parsearActualizacionMasiva(filas(["sku", "categoria"], ["A-1", "hogar"]), CON_COSTOS);
    const plan = planificarActualizacion(r.lineas, mapa(sku("A-1", { archivado: true })));
    expect(plan.lineas[0]).toMatchObject({ estado: "cambia", archivado: true });
    expect(plan.resumen.archivados).toBe(1);
  });
});

describe("descarga para editar", () => {
  const productos: ProductoParaEditar[] = [
    { codigo: "A-1", nombre: "Linterna", nombreBase: "Linternas", categoria: "tecnologia", fotoUrl: "https://http2.mlstatic.com/a.jpg", costo: "2500.50", precioVenta: "12900.00" },
    { codigo: "B-2", nombre: "Taza", nombreBase: null, categoria: null, fotoUrl: null, costo: null, precioVenta: null },
  ];

  it("encabezados exactos, categoría con etiqueta y montos como número", () => {
    const { encabezados, cuerpo } = armarDescargaParaEditar(productos, { incluirFinanzas: true });
    expect(encabezados).toEqual([...COLUMNAS_ACTUALIZACION]);
    expect(encabezados).toEqual(["sku", "nombre", "producto_base", "categoria", "costo", "precio", "foto"]);
    expect(cuerpo[0]).toEqual(["A-1", "Linterna", "Linternas", "Tecnología", 2500.5, 12900, "https://http2.mlstatic.com/a.jpg"]);
    expect(cuerpo[1]).toEqual(["B-2", "Taza", null, null, null, null, null]);
  });

  it("sin finanzas: sin costo ni precio", () => {
    const { encabezados, cuerpo } = armarDescargaParaEditar(productos, { incluirFinanzas: false });
    expect(encabezados).toEqual(["sku", "nombre", "producto_base", "categoria", "foto"]);
    expect(cuerpo[0]).toHaveLength(5);
  });

  it("ida y vuelta: lo descargado, subido otra vez, da todo «sin cambios»", () => {
    const { encabezados, cuerpo } = armarDescargaParaEditar(productos, { incluirFinanzas: true });
    const hoja = leerXlsx(armarXlsx(encabezados, cuerpo, { nombreHoja: "PRODUCTOS" }));
    if (!hoja.ok) throw new Error(hoja.mensaje);
    const r = parsearActualizacionMasiva(hoja.filas, CON_COSTOS);
    expect(r.rechazo).toBeNull();
    const actuales = mapa(...productos.map((p) => sku(p.codigo, { ...p })));
    const plan = planificarActualizacion(r.lineas, actuales);
    expect(plan.lineas.map((l) => l.estado)).toEqual(["sin_cambios", "sin_cambios"]);
  });
});

describe("red de seguridad: el módulo nunca toca stock", () => {
  it("no importa ni menciona las tablas o funciones de stock", () => {
    const fuente = readFileSync(join(__dirname, "actualizacion-masiva-productos.ts"), "utf8");
    for (const prohibido of ["stock_bodega", "stockBodega", "kardexMovimientos", "kardex_movimientos", "aplicarMovimientosTx", "aplicarMovimientos"]) {
      expect(fuente).not.toContain(prohibido);
    }
  });
});
