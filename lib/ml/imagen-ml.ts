// Issue "zoom de despachos" (fix-zoom-tamano) — pedido_items.imagen_url
// solo guarda la MINIATURA de Mercado Libre (secure_thumbnail/thumbnail
// de /items, ver publicacionesDesdeItemsMl en lib/finanzas/venta-ml.ts
// — nunca pictures, que hoy no se pide). El modal de zoom necesita la
// versión grande SIN pedirle nada nuevo a Mercado Libre: mlstatic
// repite cada foto con el MISMO nombre de archivo, cambiando solo el
// sufijo de tamaño antes de la extensión (-I/-V/-S/... = chica, -O =
// grande/Original) — mismo patrón YA confirmado real y probado en este
// mismo repo (extension/lectores/mercadolibre.js, urlFotoGrande/
// deduplicarFotosMl), nunca adivinado de nuevo acá. No se importa ese
// archivo (es JS plano del content script de la extensión, build/
// runtime aparte) — se reusa el mismo regex exacto.
//
// Issue #280 — la foto propia del producto (skus.foto_url) puede ser de
// Cloudinary u otro host del CSP: ahí el sufijo «-x.jpg» es parte del
// nombre real y cambiarlo rompería la ampliada. Solo se toca mlstatic.
export function urlFotoGrandeMl(url: string): string {
  if (!esUrlMlstatic(url)) return url;
  return url.replace(/-[A-Za-z]\.(jpg|jpeg|png|webp)(\?.*)?$/i, "-O.$1");
}

function esUrlMlstatic(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "mlstatic.com" || host.endsWith(".mlstatic.com");
  } catch {
    return false;
  }
}
