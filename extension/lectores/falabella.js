// Issue #884 — lector de Falabella Colombia (falabella.com.co), SOLO
// listados de búsqueda. Lee el JSON que el propio sitio ya incrusta en
// la página (<script id="__NEXT_DATA__">, props.pageProps.results) — nada
// se pide a un servidor ni se evade. Distinto de la integración de
// vendedor (lib/falabella/*, API de Falabella Seller): no se mezclan.
//
// El sitio NO trae unidades vendidas (ni acumulado ni mensual): `vendidos`
// siempre es null -> «Sin dato» en facturación, nunca se multiplica nada
// por el precio. Campo sin dato real -> null, nunca inventado.
(function () {
  "use strict";

  function tipoDePagina(url) {
    if (/\/search\?/i.test(url)) return "listado";
    if (/\/product\/\d+/i.test(url)) return "producto";
    return null;
  }

  // La forma exacta de `prices` varía (lista de {price:[...] | número | texto,
  // type}); se acepta cualquiera y se toma el precio más bajo POSITIVO
  // (el que paga la persona: internet/evento antes que el de lista).
  // Los precios en COP vienen con puntos de miles ("1.299.900"): solo dígitos.
  function numeroPrecio(valor) {
    if (typeof valor === "number") return Number.isFinite(valor) && valor > 0 ? valor : null;
    if (typeof valor === "string") {
      const soloDigitos = valor.replace(/[^\d]/g, "");
      const n = soloDigitos ? parseInt(soloDigitos, 10) : NaN;
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    if (Array.isArray(valor)) {
      const nums = valor.map(numeroPrecio).filter((n) => n != null);
      return nums.length ? Math.min.apply(null, nums) : null;
    }
    return null;
  }

  function precioDeProducto(prices) {
    const lista = Array.isArray(prices) ? prices : prices && typeof prices === "object" ? [prices] : [];
    const nums = lista.map((p) => (p && typeof p === "object" ? numeroPrecio(p.price != null ? p.price : p.originalPrice) : numeroPrecio(p))).filter((n) => n != null);
    return nums.length ? Math.min.apply(null, nums) : null;
  }

  function fotoDe(r) {
    const lista = Array.isArray(r.mediaUrls) ? r.mediaUrls : Array.isArray(r.media) ? r.media : [];
    const primero = lista[0];
    if (typeof primero === "string") return primero;
    if (primero && typeof primero === "object") return primero.url || primero.src || null;
    return null;
  }

  // Función pura sobre el JSON ya parseado (se prueba sin DOM).
  function leerListadoDesdeJson(datos) {
    const resultados = datos && datos.props && datos.props.pageProps && Array.isArray(datos.props.pageProps.results) ? datos.props.pageProps.results : [];
    const productos = [];
    resultados.forEach((r) => {
      if (!r || typeof r !== "object") return;
      const titulo = typeof r.displayName === "string" ? r.displayName.trim() : "";
      const precio = precioDeProducto(r.prices);
      if (!titulo || precio == null) return;
      const rating = parseFloat(r.rating);
      // Insignias en el campo vendedor (el panel no tiene columna aparte):
      // «Más vendido» (isBestSeller) y «Patrocinado» (isSponsored).
      const insignias = [r.isBestSeller === true ? "Más vendido" : null, r.isSponsored === true ? "Patrocinado" : null].filter(Boolean);
      const vendedorBase = typeof r.sellerName === "string" && r.sellerName.trim() ? r.sellerName.trim() : null;
      const vendedor = [vendedorBase, ...insignias].filter(Boolean).join(" · ") || null;
      productos.push({
        titulo,
        precio,
        vendidos: null, // Falabella no publica unidades vendidas
        foto: fotoDe(r),
        calificacion: Number.isFinite(rating) && rating > 0 ? rating : null,
        numeroOpiniones: typeof r.totalReviews === "number" ? r.totalReviews : parseInt(r.totalReviews, 10) || null,
        vendedor,
        esMasVendido: r.isBestSeller === true,
        esPatrocinado: r.isSponsored === true,
        link: typeof r.url === "string" && r.url ? r.url : null,
      });
    });
    return { productos };
  }

  function leerListado(doc) {
    const script = doc.getElementById ? doc.getElementById("__NEXT_DATA__") : null;
    if (!script) return { productos: [] };
    try {
      return leerListadoDesdeJson(JSON.parse(script.textContent || ""));
    } catch {
      return { productos: [] };
    }
  }

  function leerProducto() {
    return { titulo: null, precio: null, moneda: null, precioAnterior: null, descuentoPorcentaje: null, vendidos: null, vendedor: null, calificacion: null, numeroOpiniones: null };
  }

  if (typeof window !== "undefined") {
    window.ZilonixLectorActivo = { sitio: "Falabella", tipoDePagina, leerProducto, leerListado };
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { leerListadoDesdeJson, leerListado, precioDeProducto, tipoDePagina };
  }
})();
