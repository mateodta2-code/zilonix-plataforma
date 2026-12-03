// Issue #280 — categoría y foto propia de cada producto (columnas
// skus.categoria y skus.foto_url, migración 0063). Archivo PURO (sin
// base ni secretos): lo usan el servidor (crear/editar/carga masiva)
// y también el navegador (CampoFotoProducto valida el link antes de
// guardar, solo para avisar: el servidor vuelve a validar siempre).

// Vive acá (y crear-producto.ts lo reexporta) para que el navegador
// pueda importar estas reglas sin arrastrar la base de datos.
export class ProductoInvalidoError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ProductoInvalidoError";
  }
}

// Lista fija, decidida por Franky. Tiene que coincidir con el CHECK
// skus_categoria_valida de db/schema.ts (un test lo compara): agregar
// una categoría = migración nueva. Valor sin tilde y en minúscula.
export const CATEGORIAS_PRODUCTO = [
  { valor: "hogar", etiqueta: "Hogar" },
  { valor: "salud", etiqueta: "Salud" },
  { valor: "belleza", etiqueta: "Belleza" },
  { valor: "mascotas", etiqueta: "Mascotas" },
  { valor: "moda", etiqueta: "Moda" },
  { valor: "tecnologia", etiqueta: "Tecnología" },
  { valor: "cocina", etiqueta: "Cocina" },
  { valor: "deportes", etiqueta: "Deportes" },
  { valor: "vehiculos", etiqueta: "Vehículos" },
  { valor: "juguetes", etiqueta: "Juguetes" },
  { valor: "herramientas", etiqueta: "Herramientas" },
  { valor: "bienestar", etiqueta: "Bienestar" },
  { valor: "calzado", etiqueta: "Calzado" },
  { valor: "otros", etiqueta: "Otros" },
] as const;

export type CategoriaProducto = (typeof CATEGORIAS_PRODUCTO)[number]["valor"];

// Mismo criterio que normalizarEncabezado de la carga masiva: sin
// tildes, minúscula, espacios recortados.
function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();
}

// Vacío = sin categoría. Acepta el valor o la etiqueta ("Tecnología",
// "TECNOLOGIA", "tecnologia").
export function validarCategoria(texto: string | null | undefined): CategoriaProducto | null {
  const recortado = String(texto ?? "").trim();
  if (!recortado) return null;
  const buscado = normalizar(recortado);
  const encontrada = CATEGORIAS_PRODUCTO.find((c) => c.valor === buscado || normalizar(c.etiqueta) === buscado);
  if (!encontrada) {
    throw new ProductoInvalidoError(
      `La categoría "${recortado.slice(0, 60)}" no existe. Usa: ${CATEGORIAS_PRODUCTO.map((c) => c.valor).join(", ")}.`
    );
  }
  return encontrada.valor;
}

export function etiquetaCategoria(valor: string | null | undefined): string | null {
  if (!valor) return null;
  return CATEGORIAS_PRODUCTO.find((c) => c.valor === valor)?.etiqueta ?? valor;
}

export const LARGO_MAXIMO_FOTO_URL = 2000;

// Solo hosts que el CSP img-src de next.config.mjs deja mostrar: un
// link de otro sitio (Drive, Dropbox, una tienda propia) se guardaría
// pero saldría ROTO en pantalla. Un test comprueba que cada uno sigue
// en IMG_SRC_CSP. Los de comodín (*.x) exigen subdominio: el CSP
// «https://*.mlstatic.com» NO deja pasar «mlstatic.com» pelado.
export const HOSTS_FOTO_CON_SUBDOMINIO = ["mlstatic.com", "media-amazon.com", "kwcdn.com", "alicdn.com", "aliexpress-media.com", "ltwebstatic.com", "falabella.com"] as const;
export const HOSTS_FOTO_EXACTOS = ["res.cloudinary.com"] as const;

export const MENSAJE_FOTO_NO_PERMITIDA =
  "Esa dirección no se puede mostrar en Zilonix. Sube el archivo de la foto o usa un link de Mercado Libre o Cloudinary.";

function hostPermitido(host: string): boolean {
  if ((HOSTS_FOTO_EXACTOS as readonly string[]).includes(host)) return true;
  return HOSTS_FOTO_CON_SUBDOMINIO.some((base) => host.endsWith(`.${base}`));
}

// Vacío = sin foto. Devuelve el link recortado, tal cual lo escribió
// la persona (no la versión normalizada de URL, para no cambiarle nada).
export function validarFotoUrl(texto: string | null | undefined): string | null {
  const recortado = String(texto ?? "").trim();
  if (!recortado) return null;
  if (recortado.length > LARGO_MAXIMO_FOTO_URL) {
    throw new ProductoInvalidoError(`El link de la foto puede tener hasta ${LARGO_MAXIMO_FOTO_URL} caracteres.`);
  }
  if (/\s/.test(recortado)) throw new ProductoInvalidoError("El link de la foto no puede tener espacios.");
  if (!/^https:\/\//i.test(recortado)) throw new ProductoInvalidoError("El link de la foto tiene que empezar por https://.");
  let url: URL;
  try {
    url = new URL(recortado);
  } catch {
    throw new ProductoInvalidoError("El link de la foto no es una dirección válida.");
  }
  if (url.protocol !== "https:") throw new ProductoInvalidoError("El link de la foto tiene que empezar por https://.");
  if (url.username || url.password) throw new ProductoInvalidoError("El link de la foto no puede traer usuario ni clave.");
  if (url.port) throw new ProductoInvalidoError(MENSAJE_FOTO_NO_PERMITIDA);
  if (!hostPermitido(url.hostname.toLowerCase())) throw new ProductoInvalidoError(MENSAJE_FOTO_NO_PERMITIDA);
  return recortado;
}

// Para el navegador: el motivo, o null si el link sirve (o está vacío).
export function motivoFotoUrlInvalida(texto: string): string | null {
  try {
    validarFotoUrl(texto);
    return null;
  } catch (error) {
    return error instanceof ProductoInvalidoError ? error.message : "El link de la foto no es válido.";
  }
}
