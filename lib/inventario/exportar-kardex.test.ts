import { describe, expect, it } from "vitest";
import { armarCsv } from "@/lib/csv-exportar";
import { armarXlsx } from "@/lib/xlsx-exportar";
import { inflateRawSync } from "zlib";
import {
  armarDescargaKardex,
  ENCABEZADOS_KARDEX,
  filaKardexParaExportar,
  responsableParaExportar,
  type FilaParaExportar,
} from "./exportar-kardex";

// Solo funciones puras: sin base.

function fila(cambios: Partial<FilaParaExportar> = {}): FilaParaExportar {
  return {
    // 22:30:15 del 27-nov en Bogotá: el día NO se corre al 28.
    ts: new Date("2026-11-28T03:30:15Z"),
    tipo: "confirmacion",
    origen: "pedido_ml",
    skuCodigo: "TAZA-01",
    productoNombre: "Taza blanca",
    bodegaNombre: "Principal",
    cantidad: -5,
    saldoAntes: 12345,
    saldoDespues: 12340,
    nota: null,
    actorTipo: "sistema",
    responsableNombre: null,
    ...cambios,
  };
}

// Lee la hoja de un .xlsx propio (ZIP sin cifrar, método deflate).
function hojaDeXlsx(libro: Buffer): string {
  let i = 0;
  while (i < libro.length - 4 && libro.readUInt32LE(i) === 0x04034b50) {
    const tamano = libro.readUInt32LE(i + 18);
    const largoNombre = libro.readUInt16LE(i + 26);
    const nombre = libro.subarray(i + 30, i + 30 + largoNombre).toString("utf8");
    const inicio = i + 30 + largoNombre;
    if (nombre === "xl/worksheets/sheet1.xml") return inflateRawSync(libro.subarray(inicio, inicio + tamano)).toString("utf8");
    i = inicio + tamano;
  }
  throw new Error("sin hoja");
}

describe("descarga del kardex", () => {
  it("11 encabezados en este orden exacto, en español", () => {
    expect([...ENCABEZADOS_KARDEX]).toEqual(["Fecha", "Tipo", "Origen", "SKU", "Producto", "Bodega", "Cantidad", "Saldo antes", "Saldo después", "Nota", "Responsable"]);
  });

  it("sin delta_*, referencia, actor ni correo; producto justo después del SKU y responsable al final", () => {
    const { encabezados } = armarDescargaKardex([], { recortado: false, tope: 1 });
    const unidos = encabezados.join(",").toLowerCase();
    for (const quitada of ["delta", "referencia", "actor", "email", "correo", "saldo_disponible", "saldo_reservado"]) expect(unidos).not.toContain(quitada);
    expect(encabezados.indexOf("Producto")).toBe(encabezados.indexOf("SKU") + 1);
    expect(encabezados.at(-1)).toBe("Responsable");
  });

  it("fila: fecha solo AAAA-MM-DD en Bogotá, etiquetas en español y números como number", () => {
    expect(filaKardexParaExportar(fila())).toEqual(["2026-11-27", "Confirmación", "Pedido ML", "TAZA-01", "Taza blanca", "Principal", -5, 12345, 12340, "", "Sistema"]);
  });

  it("un tipo u origen raro cae al crudo", () => {
    const f = filaKardexParaExportar(fila({ tipo: "otro" as FilaParaExportar["tipo"], origen: "convenio" }));
    expect(f[1]).toBe("otro");
    expect(f[2]).toBe("Convenio");
  });

  it("responsable: Sistema, el nombre o Persona; nunca el correo ni minúsculas", () => {
    expect(responsableParaExportar({ actorTipo: "sistema", responsableNombre: "Alguien" })).toBe("Sistema");
    expect(responsableParaExportar({ actorTipo: "persona", responsableNombre: "  Sharel Arroyave " })).toBe("Sharel Arroyave");
    expect(responsableParaExportar({ actorTipo: "persona", responsableNombre: null })).toBe("Persona");
    expect(responsableParaExportar({ actorTipo: "persona", responsableNombre: "   " })).toBe("Persona");
    expect(filaKardexParaExportar(fila({ actorTipo: "persona", responsableNombre: "Franky M", nota: "OC-12" })).slice(-2)).toEqual(["OC-12", "Franky M"]);
  });

  it("el aviso de recorte se anexa como una fila extra de texto", () => {
    const { cuerpo } = armarDescargaKardex([fila()], { recortado: true, tope: 50_000 });
    expect(cuerpo).toHaveLength(2);
    expect(cuerpo[1]).toEqual(["Archivo recortado a 50000 filas: filtra por SKU, bodega o fechas para ver el resto"]);
    expect(armarDescargaKardex([fila()], { recortado: false, tope: 50_000 }).cuerpo).toHaveLength(1);
  });

  it("CSV: coma, sin punto de miles, el negativo sigue siendo número", () => {
    const { encabezados, cuerpo } = armarDescargaKardex([fila()], { recortado: false, tope: 1 });
    const lineas = armarCsv(encabezados, cuerpo).split("\r\n");
    expect(lineas[1]).toBe("2026-11-27,Confirmación,Pedido ML,TAZA-01,Taza blanca,Principal,-5,12345,12340,,Sistema");
  });

  it("Excel: cantidad y saldos son celdas numéricas (tipo n), sin «12.345» como texto", () => {
    const { encabezados, cuerpo } = armarDescargaKardex([fila()], { recortado: false, tope: 1 });
    const hoja = hojaDeXlsx(armarXlsx(encabezados, cuerpo, { nombreHoja: "Trazabilidad" }));
    expect(hoja).toContain('<c r="G2"><v>-5</v></c>');
    expect(hoja).toContain('<c r="H2"><v>12345</v></c>');
    expect(hoja).toContain('<c r="I2"><v>12340</v></c>');
    expect(hoja).not.toContain("12.345");
  });
});
