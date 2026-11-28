import { deflateRawSync } from "zlib";
import { CANTIDAD_INICIAL_MAXIMA } from "@/lib/importar-csv-skus";
import { CATEGORIAS_PRODUCTO, HOSTS_FOTO_CON_SUBDOMINIO, HOSTS_FOTO_EXACTOS } from "@/lib/inventario/categorias-foto-producto";
import { COLUMNAS_PLANTILLA, MAXIMO_PRODUCTOS_CARGA_MASIVA } from "@/lib/inventario/carga-masiva-productos";

// Issue #280 — plantilla Excel de la carga masiva de «Crear producto
// (SKU)» (botón «Descargar plantilla» en /panel/sku). Archivo PURO: no
// lee ni escribe la base, solo arma el .xlsx en memoria.
//
// Sin librería de Excel, mismo criterio que lib/importar-archivo.ts
// (issue #128: una dependencia nueva va en un PR aparte, revisada por
// licencia y seguridad; el paquete `xlsx` de npm además está viejo y
// con CVE). Un .xlsx es un ZIP con XML: acá van TODAS las partes que
// Excel exige para abrirlo sin «reparar» ([Content_Types].xml,
// _rels/.rels, workbook + sus relaciones, estilos, hojas y textos
// compartidos), cada una con su CRC32 — lo que le falta al .xlsx de
// lib/test-utils/xlsx.ts, que solo sirve para el lector propio.
//
// La hoja de datos se llama «PRODUCTOS» A PROPÓSITO: leerXlsx la busca
// con ese nombre; si no existiera, leería la primera del libro y podría
// tomar las instrucciones como productos.

export const NOMBRE_HOJA_PRODUCTOS = "PRODUCTOS";
export const NOMBRE_HOJA_INSTRUCCIONES = "Instrucciones";
export const TIPO_CONTENIDO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// Filas con desplegable de categoría (encabezado aparte): una más que
// el máximo de productos por carga.
export const ULTIMA_FILA_DESPLEGABLE = MAXIMO_PRODUCTOS_CARGA_MASIVA + 1;
export const PREFIJO_EJEMPLO = "EJEMPLO — ";

export function nombreArchivoPlantilla(): string {
  return "plantilla-carga-productos.xlsx";
}

type Valor = string | number | null;

// Mismo orden que COLUMNAS_PLANTILLA: sku, nombre, costo, precio,
// stock, categoria, foto. Una con SKU y foto; otra con SKU vacío (se
// genera solo) y sin foto.
export const FILAS_EJEMPLO: Valor[][] = [
  ["SKU-EJEMPLO-1", `${PREFIJO_EJEMPLO}Linterna recargable (borra esta fila)`, 5000, 12900, 10, "Tecnología", "https://http2.mlstatic.com/D_1-O.jpg"],
  [null, `${PREFIJO_EJEMPLO}Lámpara de camping (borra esta fila)`, 8000, 19900, 5, "Hogar", null],
];

function textosInstrucciones(): string[] {
  const hosts = [...HOSTS_FOTO_CON_SUBDOMINIO.map((h) => `*.${h}`), ...HOSTS_FOTO_EXACTOS].join(", ");
  return [
    "Cómo llenar esta plantilla",
    `Llena la hoja «${NOMBRE_HOJA_PRODUCTOS}»: una fila por producto, debajo del encabezado. Luego súbela en /panel/sku → Carga masiva → «O subir archivo (.csv o .xlsx)» y revisa la vista previa.`,
    "ANTES DE SUBIR: borra las 2 filas de ejemplo (las que empiezan por «EJEMPLO — »). Si las dejas, se crean esos productos.",
    `No borres ni cambies la fila de encabezado y no renombres la hoja «${NOMBRE_HOJA_PRODUCTOS}».`,
    "",
    "Columnas",
    "sku — opcional. Tu código del producto. Vacío = se genera automático (FUL + 3 letras + 4 números). No puede repetirse.",
    "nombre — OBLIGATORIO. Nombre del producto.",
    "costo — opcional. Costo inicial. Vacío = sin costo; 0 = cero real.",
    "precio — opcional. Precio de venta. Vacío = sin precio.",
    `stock — opcional. Número entero; vacío = 0. Máximo ${CANTIDAD_INICIAL_MAXIMA.toLocaleString("es-CO")}. Entra a la bodega que elijas en la pantalla.`,
    "categoria — opcional. Una de la lista de abajo (puedes elegirla en el desplegable). Vacío = sin categoría.",
    `foto — opcional. Link https de un host permitido: ${hosts} (Mercado Libre, Cloudinary, etc.). Vacío = sin foto. Links de Drive o Dropbox no sirven todavía.`,
    "",
    "Categorías permitidas",
    CATEGORIAS_PRODUCTO.map((c) => c.etiqueta).join(", "),
    "",
    "Montos",
    "En este Excel escribe los montos como número (5000 o 2500,50). Si después lo guardas como CSV: con ; puedes escribir 2.500,50; con coma como separador, escribe 2500.50 sin separador de miles.",
    "",
    "Límites",
    `Hasta ${MAXIMO_PRODUCTOS_CARGA_MASIVA.toLocaleString("es-CO")} productos por carga. Esta carga no actualiza productos que ya existen: un SKU que ya está creado sale como error.`,
  ];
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

function armarZip(partes: { nombre: string; contenido: string }[]): Buffer {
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

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PAQUETE = "http://schemas.openxmlformats.org/package/2006/relationships";

// Estilos (índices de cellXfs): 0 normal, 1 negrita (encabezados), 2 texto con ajuste de línea.
const ESTILO_NEGRITA = 1;
const ESTILO_AJUSTE = 2;

function escaparXml(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function letraColumna(indice: number): string {
  let letras = "";
  let n = indice + 1;
  while (n > 0) {
    const resto = (n - 1) % 26;
    letras = String.fromCharCode(65 + resto) + letras;
    n = Math.floor((n - 1) / 26);
  }
  return letras;
}

class TextosCompartidos {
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

function filaXml(compartidos: TextosCompartidos, numeroFila: number, valores: Valor[], estilo?: number): string {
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

// Anchos en caracteres, en el orden de COLUMNAS_PLANTILLA.
const ANCHOS: Record<string, number> = { sku: 18, nombre: 48, costo: 12, precio: 12, stock: 10, categoria: 16, foto: 48 };

function hojaProductosXml(compartidos: TextosCompartidos): string {
  const columnas = COLUMNAS_PLANTILLA.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${ANCHOS[c] ?? 14}" customWidth="1"/>`).join("");
  const filas = [filaXml(compartidos, 1, [...COLUMNAS_PLANTILLA], ESTILO_NEGRITA), ...FILAS_EJEMPLO.map((f, i) => filaXml(compartidos, i + 2, f))].join("");
  const letraCategoria = letraColumna(COLUMNAS_PLANTILLA.indexOf("categoria"));
  // Desplegable con las etiquetas (validarCategoria acepta valor o
  // etiqueta). Una lista escrita en la fórmula admite hasta 255 caracteres.
  const lista = CATEGORIAS_PRODUCTO.map((c) => c.etiqueta).join(",");
  const validacion =
    `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" ` +
    `errorTitle="Categoría" error="Elige una categoría de la lista o deja la celda vacía." sqref="${letraCategoria}2:${letraCategoria}${ULTIMA_FILA_DESPLEGABLE}">` +
    `<formula1>"${escaparXml(lista)}"</formula1></dataValidation></dataValidations>`;
  return (
    `${XML}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/><cols>${columnas}</cols><sheetData>${filas}</sheetData>${validacion}</worksheet>`
  );
}

function hojaInstruccionesXml(compartidos: TextosCompartidos): string {
  const textos = textosInstrucciones();
  const titulos = new Set(["Cómo llenar esta plantilla", "Columnas", "Categorías permitidas", "Montos", "Límites"]);
  const filas = textos
    .map((t, i) => (t ? filaXml(compartidos, i + 1, [t], titulos.has(t) ? ESTILO_NEGRITA : ESTILO_AJUSTE) : ""))
    .join("");
  return (
    `${XML}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    `<sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    `<cols><col min="1" max="1" width="120" customWidth="1"/></cols><sheetData>${filas}</sheetData></worksheet>`
  );
}

const ESTILOS_XML =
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

const TIPO = "application/vnd.openxmlformats-officedocument.spreadsheetml";

export function generarPlantillaCargaMasiva(): Buffer {
  const compartidos = new TextosCompartidos();
  const productos = hojaProductosXml(compartidos);
  const instrucciones = hojaInstruccionesXml(compartidos);
  return armarZip([
    {
      nombre: "[Content_Types].xml",
      contenido:
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="${TIPO}.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TIPO}.worksheet+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="${TIPO}.worksheet+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="${TIPO}.styles+xml"/>` +
        `<Override PartName="/xl/sharedStrings.xml" ContentType="${TIPO}.sharedStrings+xml"/>` +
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
        `<sheet name="${NOMBRE_HOJA_PRODUCTOS}" sheetId="1" r:id="rId1"/>` +
        `<sheet name="${NOMBRE_HOJA_INSTRUCCIONES}" sheetId="2" r:id="rId2"/>` +
        `</sheets></workbook>`,
    },
    {
      nombre: "xl/_rels/workbook.xml.rels",
      contenido:
        `${XML}<Relationships xmlns="${NS_PAQUETE}">` +
        `<Relationship Id="rId1" Type="${NS_REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="${NS_REL}/worksheet" Target="worksheets/sheet2.xml"/>` +
        `<Relationship Id="rId3" Type="${NS_REL}/styles" Target="styles.xml"/>` +
        `<Relationship Id="rId4" Type="${NS_REL}/sharedStrings" Target="sharedStrings.xml"/>` +
        `</Relationships>`,
    },
    { nombre: "xl/styles.xml", contenido: ESTILOS_XML },
    { nombre: "xl/worksheets/sheet1.xml", contenido: productos },
    { nombre: "xl/worksheets/sheet2.xml", contenido: instrucciones },
    // Al final: las dos hojas ya registraron sus textos.
    { nombre: "xl/sharedStrings.xml", contenido: compartidos.xml() },
  ]);
}
