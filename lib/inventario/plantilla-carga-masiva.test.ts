import { inflateRawSync } from "zlib";
import { describe, expect, it, vi } from "vitest";

// Sin base: db/index.ts exige DATABASE_URL_APP al importarse.
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));

import { CATEGORIAS_PRODUCTO } from "@/lib/inventario/categorias-foto-producto";
import { ALIAS, COLUMNAS_PLANTILLA, filasDeArchivo, parsearCargaMasivaProductos } from "./carga-masiva-productos";
import {
  crc32,
  FILAS_EJEMPLO,
  generarPlantillaCargaMasiva,
  nombreArchivoPlantilla,
  PREFIJO_EJEMPLO,
  ULTIMA_FILA_DESPLEGABLE,
} from "./plantilla-carga-masiva";

// Lee las partes del ZIP desde el directorio central y comprueba el
// CRC32 de cada una (Excel rechaza un archivo con CRC malo).
function partesDelZip(zip: Buffer): Map<string, string> {
  const fin = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const total = zip.readUInt16LE(fin + 10);
  let p = zip.readUInt32LE(fin + 16);
  const partes = new Map<string, string>();
  for (let i = 0; i < total; i++) {
    expect(zip.readUInt32LE(p)).toBe(0x02014b50);
    const crc = zip.readUInt32LE(p + 16);
    const comprimido = zip.readUInt32LE(p + 20);
    const largoNombre = zip.readUInt16LE(p + 28);
    const largoExtra = zip.readUInt16LE(p + 30);
    const largoComentario = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const nombre = zip.subarray(p + 46, p + 46 + largoNombre).toString("utf8");
    const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const datos = inflateRawSync(zip.subarray(inicio, inicio + comprimido));
    expect(crc32(datos), nombre).toBe(crc);
    partes.set(nombre, datos.toString("utf8"));
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return partes;
}

describe("plantilla Excel de la carga masiva (issue #280)", () => {
  const archivo = generarPlantillaCargaMasiva();

  it("el encabezado canónico es sku, nombre, costo, precio, stock, categoria, foto y cada uno está en ALIAS", () => {
    expect(COLUMNAS_PLANTILLA).toEqual(["sku", "nombre", "costo", "precio", "stock", "categoria", "foto"]);
    for (const c of COLUMNAS_PLANTILLA) expect(ALIAS[c], c).toBe(c);
  });

  it("trae las partes que Excel necesita, con CRC correcto, y la hoja PRODUCTOS primero", () => {
    const partes = partesDelZip(archivo);
    expect([...partes.keys()].sort()).toEqual(
      [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/_rels/workbook.xml.rels",
        "xl/sharedStrings.xml",
        "xl/styles.xml",
        "xl/workbook.xml",
        "xl/worksheets/sheet1.xml",
        "xl/worksheets/sheet2.xml",
      ].sort()
    );
    const libro = partes.get("xl/workbook.xml")!;
    expect(libro.indexOf('name="PRODUCTOS"')).toBeGreaterThan(-1);
    expect(libro.indexOf('name="PRODUCTOS"')).toBeLessThan(libro.indexOf('name="Instrucciones"'));
    expect(nombreArchivoPlantilla()).toBe("plantilla-carga-productos.xlsx");
  });

  it("la hoja PRODUCTOS trae el desplegable de categoría con las 14", () => {
    const hoja = partesDelZip(archivo).get("xl/worksheets/sheet1.xml")!;
    expect(hoja).toContain(`<dataValidation type="list"`);
    expect(hoja).toContain(`sqref="F2:F${ULTIMA_FILA_DESPLEGABLE}"`);
    for (const c of CATEGORIAS_PRODUCTO) expect(hoja).toContain(c.etiqueta);
    // Una lista escrita en la fórmula admite hasta 255 caracteres.
    expect(CATEGORIAS_PRODUCTO.map((c) => c.etiqueta).join(",").length).toBeLessThanOrEqual(255);
  });

  it("subida de vuelta: se lee la hoja PRODUCTOS y los ejemplos salen válidos", () => {
    const leido = filasDeArchivo(nombreArchivoPlantilla(), archivo);
    if (!leido.ok) throw new Error(leido.mensaje);
    const r = parsearCargaMasivaProductos(leido.filas);
    expect(r.rechazo).toBeNull();
    expect(r.columnasIgnoradas).toEqual([]);
    expect(r.errores).toEqual([]);
    expect(r.filas).toHaveLength(FILAS_EJEMPLO.length);
    expect(r.filas.every((f) => f.nombre.startsWith(PREFIJO_EJEMPLO))).toBe(true);
    expect(r.filas.map((f) => [f.numeroLinea, f.codigo, f.costo, f.precioVenta, f.stockInicial, f.categoria, f.fotoUrl])).toEqual([
      [2, "SKU-EJEMPLO-1", "5000", "12900", 10, "tecnologia", "https://http2.mlstatic.com/D_1-O.jpg"],
      [3, null, "8000", "19900", 5, "hogar", null],
    ]);
  });
});
