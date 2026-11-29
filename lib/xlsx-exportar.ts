import { deflateRawSync } from "zlib";

// Issue #280 — armar .xlsx para descargar (inventario, trazabilidad y la
// plantilla de carga masiva de SKU). Funciones PURAS: nada de base ni de
// request acá.
//
// Sin librería de Excel (issue #128: una dependencia nueva va en un PR
// aparte, revisada por licencia y seguridad; el paquete `xlsx` de npm
// además está viejo y con CVE). Un .xlsx es un ZIP con XML: acá van
// TODAS las partes que Excel exige para abrirlo sin «reparar»
// ([Content_Types].xml, _rels/.rels, workbook + sus relaciones,
// estilos, hojas y textos compartidos), cada una con su CRC32 — lo que
// le falta al .xlsx de lib/test-utils/xlsx.ts, que solo sirve para el
// lector propio. Extraído de lib/inventario/plantilla-carga-masiva.ts
// (PR #782) para que cualquier módulo con «Descargar CSV» pueda ofrecer
// también Excel sin repetir el ZIP.

export const TIPO_CONTENIDO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const FORMATOS_EXPORTAR = ["csv", "xlsx"] as const;
export type FormatoExportar = (typeof FORMATOS_EXPORTAR)[number];

// Lista blanca exacta: solo "xlsx" pide Excel. Vacío, "Excel", "XLSX",
// un parámetro repetido o cualquier otro valor → CSV, así una URL vieja
// sin el parámetro sigue bajando lo mismo de siempre.
export function parsearFormatoExportar(params: URLSearchParams | { [k: string]: string | string[] | undefined }): FormatoExportar {
  const valor = params instanceof URLSearchParams ? (params.getAll("formato").length === 1 ? params.get("formato") : null) : params.formato;
  return valor === "xlsx" ? "xlsx" : "csv";
}

// ---------- ZIP (método deflate, con CRC32) ----------

const TABLA_CRC = (() => {
  const tabla = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabla[n] = c >>> 0;
  }
  return tabla;
})();

export function crc32(datos: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < datos.length; i++) c = TABLA_CRC[(c ^ datos[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Fecha fija (1-ene-2026, 00:00): el archivo sale igual byte a byte en
// cada descarga.
const FECHA_DOS = ((2026 - 1980) << 9) | (1 << 5) | 1;
const HORA_DOS = 0;

export function armarZip(partes: { nombre: string; contenido: string }[]): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let offset = 0;
  for (const parte of partes) {
    const nombre = Buffer.from(parte.nombre, "utf8");
    const crudo = Buffer.from(parte.contenido, "utf8");
    const datos = deflateRawSync(crudo);
    const crc = crc32(crudo);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // versión necesaria
    local.writeUInt16LE(0, 6); // banderas
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(HORA_DOS, 10);
    local.writeUInt16LE(FECHA_DOS, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(datos.length, 18);
    local.writeUInt32LE(crudo.length, 22);
    local.writeUInt16LE(nombre.length, 26);
    local.writeUInt16LE(0, 28);
    locales.push(local, nombre, datos);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // hecho por
    central.writeUInt16LE(20, 6); // versión necesaria
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(HORA_DOS, 12);
    central.writeUInt16LE(FECHA_DOS, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(datos.length, 20);
    central.writeUInt32LE(crudo.length, 24);
    central.writeUInt16LE(nombre.length, 28);
    central.writeUInt32LE(offset, 42);
    centrales.push(central, nombre);
    offset += 30 + nombre.length + datos.length;
  }
  const directorio = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(partes.length, 8);
  fin.writeUInt16LE(partes.length, 10);
  fin.writeUInt32LE(directorio.length, 12);
  fin.writeUInt32LE(offset, 16);
  return Buffer.concat([...locales, directorio, fin]);
}

// ---------- XML de Excel ----------

export const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const NS_PAQUETE = "http://schemas.openxmlformats.org/package/2006/relationships";
export const NS_TIPOS = "http://schemas.openxmlformats.org/package/2006/content-types";
export const TIPO_SPREADSHEETML = "application/vnd.openxmlformats-officedocument.spreadsheetml";

// Estilos (índices de cellXfs): 0 normal, 1 negrita (encabezados), 2 texto con ajuste de línea.
export const ESTILO_NEGRITA = 1;
export const ESTILO_AJUSTE = 2;

export function escaparXml(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function letraColumna(indice: number): string {
  let letras = "";
  let n = indice + 1;
  while (n > 0) {
    const resto = (n - 1) % 26;
    letras = String.fromCharCode(65 + resto) + letras;
    n = Math.floor((n - 1) / 26);
  }
  return letras;
}

export class TextosCompartidos {
  private readonly indices = new Map<string, number>();
  private readonly lista: string[] = [];
  private usos = 0;

  indice(texto: string): number {
    this.usos++;
    const previo = this.indices.get(texto);
    if (previo !== undefined) return previo;
    this.indices.set(texto, this.lista.length);
    this.lista.push(texto);
    return this.lista.length - 1;
  }

  xml(): string {
    const items = this.lista.map((t) => `<si><t xml:space="preserve">${escaparXml(t)}</t></si>`).join("");
    return `${XML}<sst xmlns="${NS_MAIN}" count="${this.usos}" uniqueCount="${this.lista.length}">${items}</sst>`;
  }
}

export type ValorXlsx = string | number | null;

export function filaXml(compartidos: TextosCompartidos, numeroFila: number, valores: ValorXlsx[], estilo?: number): string {
  const s = estilo === undefined ? "" : ` s="${estilo}"`;
  const celdas = valores
    .map((valor, j) => {
      if (valor === null || valor === "") return "";
      const ref = `${letraColumna(j)}${numeroFila}`;
      if (typeof valor === "number") return `<c r="${ref}"${s}><v>${valor}</v></c>`;
      return `<c r="${ref}"${s} t="s"><v>${compartidos.indice(valor)}</v></c>`;
    })
    .join("");
  return `<row r="${numeroFila}">${celdas}</row>`;
}

export const ESTILOS_XML =
  `${XML}<styleSheet xmlns="${NS_MAIN}">` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

// ---------- Libro de una hoja para «Descargar Excel» ----------

// Misma regla que celdaCsv (lib/csv-exportar.ts): un TEXTO que empieza
// por estos caracteres Excel lo tomaría como fórmula (un SKU o una nota
// "=HYPERLINK(...)" se ejecutaría al abrir). Se antepone '. Un número
// negativo (-5) sigue siendo número.
const INICIO_FORMULA = /^[=+\-@\t\r]/;
// XML 1.0 no admite estos caracteres de control: Excel pediría «reparar».
const CONTROL_INVALIDO = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

function valorSeguro(valor: string | number | null | undefined): ValorXlsx {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  const texto = valor.replace(CONTROL_INVALIDO, "");
  return INICIO_FORMULA.test(texto) ? `'${texto}` : texto;
}

// Un libro de UNA hoja: encabezado en negrita y fila 1 congelada, igual
// que la plantilla. Las fechas llegan ya como texto (fechaIsoBogota) y
// así se quedan: legibles igual que en el CSV.
export function armarXlsx(
  encabezados: string[],
  filas: Array<Array<string | number | null | undefined>>,
  opciones: { nombreHoja?: string } = {}
): Buffer {
  const nombreHoja = escaparXml(opciones.nombreHoja ?? "Datos");
  const compartidos = new TextosCompartidos();
  const filasXml = [
    filaXml(compartidos, 1, encabezados.map(valorSeguro), ESTILO_NEGRITA),
    ...filas.map((fila, i) => filaXml(compartidos, i + 2, fila.map(valorSeguro))),
  ].join("");
  const hoja =
    `${XML}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/><sheetData>${filasXml}</sheetData></worksheet>`;
  return armarZip([
    {
      nombre: "[Content_Types].xml",
      contenido:
        `${XML}<Types xmlns="${NS_TIPOS}">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="${TIPO_SPREADSHEETML}.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TIPO_SPREADSHEETML}.worksheet+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="${TIPO_SPREADSHEETML}.styles+xml"/>` +
        `<Override PartName="/xl/sharedStrings.xml" ContentType="${TIPO_SPREADSHEETML}.sharedStrings+xml"/>` +
        `</Types>`,
    },
    {
      nombre: "_rels/.rels",
      contenido: `${XML}<Relationships xmlns="${NS_PAQUETE}"><Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      nombre: "xl/workbook.xml",
      contenido:
        `${XML}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
        `<sheet name="${nombreHoja}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      nombre: "xl/_rels/workbook.xml.rels",
      contenido:
        `${XML}<Relationships xmlns="${NS_PAQUETE}">` +
        `<Relationship Id="rId1" Type="${NS_REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="${NS_REL}/styles" Target="styles.xml"/>` +
        `<Relationship Id="rId3" Type="${NS_REL}/sharedStrings" Target="sharedStrings.xml"/>` +
        `</Relationships>`,
    },
    { nombre: "xl/styles.xml", contenido: ESTILOS_XML },
    { nombre: "xl/worksheets/sheet1.xml", contenido: hoja },
    // Al final: la hoja ya registró sus textos.
    { nombre: "xl/sharedStrings.xml", contenido: compartidos.xml() },
  ]);
}
