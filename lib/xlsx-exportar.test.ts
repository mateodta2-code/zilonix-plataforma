import { inflateRawSync } from "zlib";
import { describe, expect, it } from "vitest";
import { armarCsv, fechaIsoBogota } from "./csv-exportar";
import { leerArchivo, leerCsv, textoDeCelda, type HojaLeida } from "./importar-archivo";
import { armarXlsx, crc32, parsearFormatoExportar, TIPO_CONTENIDO_XLSX } from "./xlsx-exportar";

// Issue #280 — «Descargar Excel» de Inventario y Trazabilidad, sin base.

// Partes del ZIP desde el directorio central, comprobando el CRC32 de
// cada una (Excel rechaza un archivo con CRC malo). Misma idea que
// partesDelZip de plantilla-carga-masiva.test.ts.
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

function textos(hoja: HojaLeida): string[][] {
  if (!hoja.ok) throw new Error(hoja.mensaje);
  // Las vacías del final no cuentan: el .xlsx no guarda celdas vacías y
  // el lector no las devuelve; en el CSV sí vienen como "".
  return hoja.filas.map((f) => {
    const fila = f.celdas.map(textoDeCelda);
    while (fila.length && fila[fila.length - 1] === "") fila.pop();
    return fila;
  });
}

describe("parsearFormatoExportar", () => {
  it("solo «xlsx» pide Excel", () => {
    expect(parsearFormatoExportar(new URLSearchParams("formato=xlsx"))).toBe("xlsx");
    expect(parsearFormatoExportar({ formato: "xlsx" })).toBe("xlsx");
  });

  it.each(["", "csv", "Excel", "XLSX", "foo"])("«%s» → csv", (valor) => {
    expect(parsearFormatoExportar(new URLSearchParams({ formato: valor }))).toBe("csv");
    expect(parsearFormatoExportar({ formato: valor })).toBe("csv");
  });

  it("sin parámetro o repetido → csv", () => {
    expect(parsearFormatoExportar(new URLSearchParams())).toBe("csv");
    expect(parsearFormatoExportar(new URLSearchParams("formato=xlsx&formato=xlsx"))).toBe("csv");
    expect(parsearFormatoExportar({ formato: ["xlsx"] })).toBe("csv");
    expect(parsearFormatoExportar({})).toBe("csv");
  });
});

describe("armarXlsx", () => {
  const encabezados = ["fecha", "sku", "nombre", "delta", "nota"];
  const fecha = fechaIsoBogota(new Date("2026-11-28T03:30:15Z"));
  const filas = [
    [fecha, "SKU-1", "Piñata Medellín", -5, null],
    [fecha, "=SUM(A1)", "+1", 3, "-2"],
    [fecha, "@x", "", 0, undefined],
    ["Archivo recortado a 10 filas: filtra para ver el resto"],
  ];

  it("trae las partes que Excel exige, una sola hoja, cada una con CRC válido", () => {
    const partes = partesDelZip(armarXlsx(encabezados, filas, { nombreHoja: "Inventario" }));
    expect([...partes.keys()].sort()).toEqual(
      ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"].sort()
    );
    expect(partes.get("[Content_Types].xml")).not.toContain("sheet2");
    expect(partes.get("xl/_rels/workbook.xml.rels")).not.toContain("sheet2");
    expect(partes.get("xl/workbook.xml")).toContain('<sheet name="Inventario" sheetId="1"');
    // Encabezado en negrita y fila 1 congelada.
    expect(partes.get("xl/worksheets/sheet1.xml")).toContain('state="frozen"');
    expect(partes.get("xl/worksheets/sheet1.xml")).toContain('<c r="A1" s="1" t="s">');
  });

  it("hoja «Datos» por defecto y mismo contenido byte a byte", () => {
    expect(partesDelZip(armarXlsx(["a"], [[1]])).get("xl/workbook.xml")).toContain('<sheet name="Datos"');
    expect(armarXlsx(encabezados, filas).equals(armarXlsx(encabezados, filas))).toBe(true);
  });

  it("los números van como celda numérica; NaN/Infinity quedan vacíos", () => {
    const hoja = partesDelZip(armarXlsx(["n"], [[-5], [Number.NaN], [Number.POSITIVE_INFINITY]])).get("xl/worksheets/sheet1.xml")!;
    expect(hoja).toContain('<c r="A2"><v>-5</v></c>');
    expect(hoja).toContain('<row r="3"></row>');
    expect(hoja).toContain('<row r="4"></row>');
  });

  it("al leerlo de vuelta da las mismas filas que el CSV (fórmulas con ', negativo número, tildes, fecha)", () => {
    const xlsx = leerArchivo("t.xlsx", armarXlsx(encabezados, filas));
    const csv = leerCsv(armarCsv(encabezados, filas));
    expect(textos(xlsx)).toEqual(textos(csv));

    if (!xlsx.ok) throw new Error(xlsx.mensaje);
    const [, primera, segunda, tercera] = xlsx.filas;
    expect(primera.celdas[3]).toEqual({ tipo: "numero", valor: "-5" });
    expect(textoDeCelda(primera.celdas[0])).toBe("2026-11-27T22:30:15-05:00");
    expect(textoDeCelda(primera.celdas[2])).toBe("Piñata Medellín");
    expect(textoDeCelda(primera.celdas[4])).toBe("");
    expect(segunda.celdas.slice(1, 3).map(textoDeCelda)).toEqual(["'=SUM(A1)", "'+1"]);
    expect(textoDeCelda(segunda.celdas[4])).toBe("'-2");
    expect(textoDeCelda(tercera.celdas[1])).toBe("'@x");
  });

  it("el tipo de contenido es el de .xlsx", () => {
    expect(TIPO_CONTENIDO_XLSX).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  });
});
