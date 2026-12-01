import { llamarFalabella } from "@/lib/falabella/cliente";

// Estado REAL de un producto ya creado en Falabella (GetProducts por SKU).
// Campos confirmados en developers.falabella.com (GetProducts): Url, QCStatus,
// MainImage y, dentro de BusinessUnits, IsPublished/Status/Stock/Price/SalePrice.
// La forma exacta del JSON no está confirmada con cuenta real: lector defensivo.

type Credenciales = { userId: string; apiKey: string; sellerId: string };

export type ProductoFalabella = {
  url: string | null;
  // MainImage de GetProducts; solo https (lector defensivo).
  imagenUrl: string | null;
  qcStatus: string | null; // pending | approved | rejected
  publicado: boolean | null; // IsPublished
  estadoVenta: string | null; // active | inactive | deleted
  stock: number | null;
  precio: number | null;
  precioOferta: number | null;
};

function lista<T>(v: T | T[] | undefined | null): T[] {
  return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
}

const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const numero = (v: unknown) => (v !== "" && v != null && Number.isFinite(Number(v)) ? Number(v) : null);

function urlHttps(v: unknown): string | null {
  const t = texto(v);
  return t && /^https:\/\//i.test(t) && !/\s/.test(t) ? t : null;
}

// MainImage por SellerSku desde una respuesta de GetProducts con varios SKU.
export function leerImagenesProductos(body: unknown): Map<string, string> {
  const productos = lista((body as { Products?: { Product?: unknown } } | null)?.Products?.Product) as Record<string, unknown>[];
  const mapa = new Map<string, string>();
  for (const p of productos) {
    const sku = texto(p?.SellerSku);
    const imagen = urlHttps(p?.MainImage);
    if (sku && imagen) mapa.set(sku, imagen);
  }
  return mapa;
}

// Una llamada GetProducts por lote de SkuSellerList (issue #805).
const SKU_POR_LLAMADA = 50;
export async function consultarImagenesProductos(cred: Credenciales, skus: string[]): Promise<Map<string, string>> {
  const unicos = [...new Set(skus.map((s) => s.trim()).filter(Boolean))];
  const mapa = new Map<string, string>();
  for (let i = 0; i < unicos.length; i += SKU_POR_LLAMADA) {
    const body = await llamarFalabella({ ...cred, action: "GetProducts", version: "1.0", parametros: { SkuSellerList: JSON.stringify(unicos.slice(i, i + SKU_POR_LLAMADA)) } });
    for (const [sku, url] of leerImagenesProductos(body)) mapa.set(sku, url);
  }
  return mapa;
}

export function leerProducto(body: unknown, sku: string): ProductoFalabella | null {
  const productos = lista((body as { Products?: { Product?: unknown } } | null)?.Products?.Product) as Record<string, unknown>[];
  const p = productos.find((x) => String(x?.SellerSku ?? "") === sku) ?? productos[0];
  if (!p) return null;
  const unidades = lista((p.BusinessUnits as { BusinessUnit?: unknown } | undefined)?.BusinessUnit) as Record<string, unknown>[];
  const u = unidades.find((x) => String(x?.OperatorCode ?? "").toLowerCase() === "faco") ?? unidades[0] ?? {};
  const publicado = u.IsPublished ?? u.isPublished;
  return {
    url: texto(p.Url),
    imagenUrl: urlHttps(p.MainImage),
    qcStatus: texto(p.QCStatus),
    publicado: publicado === undefined ? null : publicado === 1 || publicado === "1" || publicado === true,
    estadoVenta: texto(u.Status),
    stock: numero(u.Stock),
    precio: numero(u.Price),
    precioOferta: numero(u.SalePrice ?? u.SpecialPrice),
  };
}

export async function consultarProducto(cred: Credenciales, sku: string): Promise<ProductoFalabella | null> {
  const body = await llamarFalabella({ ...cred, action: "GetProducts", version: "1.0", parametros: { SkuSellerList: JSON.stringify([sku]) } });
  return leerProducto(body, sku);
}
