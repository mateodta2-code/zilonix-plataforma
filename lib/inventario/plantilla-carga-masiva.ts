import { CANTIDAD_INICIAL_MAXIMA } from "@/lib/importar-csv-skus";
import { CATEGORIAS_PRODUCTO, HOSTS_FOTO_CON_SUBDOMINIO, HOSTS_FOTO_EXACTOS } from "@/lib/inventario/categorias-foto-producto";
import { COLUMNAS_PLANTILLA, MAXIMO_PRODUCTOS_CARGA_MASIVA } from "@/lib/inventario/carga-masiva-productos";
import {
  armarZip,
  ESTILO_AJUSTE,
  ESTILO_NEGRITA,
  ESTILOS_XML,
  escaparXml,
  filaXml,
  letraColumna,
  NS_MAIN,
  NS_PAQUETE,
  NS_REL,
  NS_TIPOS,
  TextosCompartidos,
  TIPO_SPREADSHEETML as TIPO,
  XML,
} from "@/lib/xlsx-exportar";

// El ZIP, el CRC32 y el XML genérico viven en lib/xlsx-exportar.ts (los
// usan también las descargas de Inventario y Trazabilidad). Se
// reexportan para no cambiar los imports de quien ya los tomaba de acá.
export { crc32, TIPO_CONTENIDO_XLSX } from "@/lib/xlsx-exportar";

// Issue #280 — plantilla Excel de la carga masiva de «Crear producto
// (SKU)» (botón «Descargar plantilla» en /panel/sku). Archivo PURO: no
// lee ni escribe la base, solo arma el .xlsx en memoria.
//
// Sin librería de Excel: el ZIP+XML+CRC32 sale de lib/xlsx-exportar.ts
// (ver ahí el porqué). Acá solo van las dos hojas, el desplegable, los
// anchos y las instrucciones propias de la plantilla.
//
// La hoja de datos se llama «PRODUCTOS» A PROPÓSITO: leerXlsx la busca
// con ese nombre; si no existiera, leería la primera del libro y podría
// tomar las instrucciones como productos.

export const NOMBRE_HOJA_PRODUCTOS = "PRODUCTOS";
export const NOMBRE_HOJA_INSTRUCCIONES = "Instrucciones";
// Filas con desplegable de categoría (encabezado aparte): una más que
// el máximo de productos por carga.
export const ULTIMA_FILA_DESPLEGABLE = MAXIMO_PRODUCTOS_CARGA_MASIVA + 1;
export const PREFIJO_EJEMPLO = "EJEMPLO — ";

export function nombreArchivoPlantilla(): string {
  return "plantilla-carga-productos.xlsx";
}

type Valor = string | number | null; // mismo tipo que ValorXlsx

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

export function generarPlantillaCargaMasiva(): Buffer {
  const compartidos = new TextosCompartidos();
  const productos = hojaProductosXml(compartidos);
  const instrucciones = hojaInstruccionesXml(compartidos);
  return armarZip([
    {
      nombre: "[Content_Types].xml",
      contenido:
        `${XML}<Types xmlns="${NS_TIPOS}">` +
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
