// Fase 2 de "Publicar en Falabella": reglas de negocio de Mateo (28/11/2026)
// aplicadas como funciones PURAS (sin red, sin base), para poder probarlas
// y para mostrar el borrador ANTES de crear nada en Falabella.
//
// Reglas: marca GENERICO (la marca real va en Modelo), IVA 19%, 1 kg,
// paquete 25×15×25 cm salvo que no quepa, EAN = 9015785935 + últimos 4
// dígitos del SKU, SKU = el de Zilonix, precio normal y promo (oferta + fechas)
// escritos a mano por la persona (nada se calcula solo), título ≤ 60 caracteres sin marcas, máximo 8 imágenes
// sin repetidas, no se montan suplementos ni paquetes x2/x3.

export const MARCA_GENERICA = "GENERICO";
export const PREFIJO_EAN = "9015785935";
export const IVA_PORCENTAJE = "19";
// TaxClass y ShipmentType: Falabella los rechaza en categorías como Mascotas
// («not applicable»). Solo se envían si la categoría los marca obligatorios.
export const ATRIBUTOS_OPCIONALES_RECHAZADOS = ["TaxClass", "ShipmentType"];
export const MAX_TITULO = 60;
export const MAX_IMAGENES = 8;
export const MIN_IMAGENES = 2;
export const BODEGA_ENVIO = "Bodega_envio_01";
// CÓDIGO de operador de Colombia en BusinessUnit (docs/products/productcreate).
export const OPERADOR_COLOMBIA = "faco";
export const VARIACION_UNICA = "Único";
const MEDIDAS_POR_DEFECTO = { largo: 25, ancho: 15, alto: 25, peso: 1 };

export type EntradaBorradorFalabella = {
  sku: string;
  titulo: string;
  descripcion: string;
  // Marca real del producto: va en el atributo Modelo, nunca en Brand.
  modelo: string;
  // Lo escribe la persona en la tarjeta de Falabella (no se calcula).
  precioNormal: number;
  // Promo opcional: precio de oferta y fechas (YYYY-MM-DD) desde/hasta.
  precioOferta?: number;
  ofertaDesde?: string;
  ofertaHasta?: string;
  stock: number;
  categoriaId: number;
  imagenes: string[];
  medidas?: Partial<typeof MEDIDAS_POR_DEFECTO>;
  // Atributos propios de la categoría (FeedName → valor), ver catalogo.ts.
  atributos?: Record<string, string>;
  // Nombres de atributos que Falabella marca como «system»: van a nivel producto.
  // Atributos que van a nivel <Product>: los «system» y los de variación no globales.
  atributosSistema?: string[];
  // TaxClass/ShipmentType que la categoría marca obligatorios (si no, se omiten).
  atributosForzados?: string[];
};

export type EstadoPublicacionFalabella = "borrador" | "creando" | "imagenes" | "publicado" | "rechazado";

export type BorradorFalabella = {
  sku: string;
  titulo: string;
  descripcion: string;
  marca: string;
  ean: string;
  categoriaId: number;
  precioNormal: number;
  precioOferta: number;
  ofertaDesde: string;
  ofertaHasta: string;
  stock: number;
  bodega: string;
  iva: string;
  medidas: typeof MEDIDAS_POR_DEFECTO;
  imagenes: string[];
  atributos: Record<string, string>;
  // Nombres que van a nivel <Product> (system + variación no global).
  atributosSistema?: string[];
  atributosForzados?: string[];
  // Impiden crear el producto. Sin esto el borrador no se puede aprobar.
  problemas: string[];
  // Se muestran pero no bloquean (ej. se recortaron imágenes).
  avisos: string[];
};

export function construirEan(sku: string): string | null {
  const ultimos = sku.trim().slice(-4);
  return /^\d{4}$/.test(ultimos) ? `${PREFIJO_EAN}${ultimos}` : null;
}

// "YYYY-MM-DD HH:MM:SS" en hora de Colombia (UTC-5, sin horario de verano) —
// formato que exige SpecialFromDate/SpecialToDate.
export function formatearFechaOferta(fecha: Date): string {
  const colombia = new Date(fecha.getTime() - 5 * 60 * 60 * 1000);
  return colombia.toISOString().slice(0, 19).replace("T", " ");
}

// Falabella solo acepta png, jpg y jpeg (hasta 5 MB). Las URLs de Cloudinary se
// piden siempre como .jpg (Cloudinary convierte el formato al vuelo); con otro
// servidor no se puede convertir, así que se avisa.
export function normalizarImagenUrl(url: string): string {
  const limpia = url.trim();
  if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(limpia)) {
    const [sinQuery, query] = limpia.split("?");
    const convertida = sinQuery.replace(/\.[A-Za-z0-9]{2,5}$/, "") + ".jpg";
    return query ? `${convertida}?${query}` : convertida;
  }
  return limpia;
}

export function formatoImagenNoAceptado(url: string): boolean {
  const ext = url.split("?")[0].match(/\.([A-Za-z0-9]{2,5})$/)?.[1]?.toLowerCase();
  return !!ext && !["png", "jpg", "jpeg"].includes(ext);
}

const PATRON_EXCLUIDO = /\bx\s?[23]\b|\b[23]\s?x\s?1\b|\bpack\b|\bcombo\b|\bpaquete\b|suplement/i;

const PATRON_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const NOMBRE_TAG_SEGURO = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;

export function construirBorrador(entrada: EntradaBorradorFalabella): BorradorFalabella {
  const problemas: string[] = [];
  const avisos: string[] = [];
  const sku = entrada.sku.trim();
  const titulo = entrada.titulo.trim();

  if (!sku) problemas.push("Falta el SKU.");
  const ean = construirEan(sku);
  if (sku && !ean) problemas.push(`El SKU "${sku}" no termina en 4 dígitos, no se puede armar el EAN.`);

  if (!titulo) problemas.push("Falta el título.");
  if (titulo.length > MAX_TITULO) problemas.push(`El título tiene ${titulo.length} caracteres; Falabella acepta máximo ${MAX_TITULO}.`);
  if (PATRON_EXCLUIDO.test(titulo)) problemas.push("Por regla no se montan suplementos ni paquetes x2/x3 en Falabella.");

  const descripcion = entrada.descripcion.trim();
  if (descripcion.length < 6) problemas.push("La descripción debe tener al menos 6 caracteres.");
  if (descripcion.length > 25_000) problemas.push("La descripción supera los 25.000 caracteres.");

  const precioNormal = Math.round(Number(entrada.precioNormal));
  if (!Number.isFinite(precioNormal) || precioNormal <= 0) problemas.push("Falta el precio normal de Falabella.");
  const oferta = Math.round(Number(entrada.precioOferta ?? 0));
  const desde = (entrada.ofertaDesde ?? "").trim();
  const hasta = (entrada.ofertaHasta ?? "").trim();
  const hayOferta = Number.isFinite(oferta) && oferta > 0;
  if (hayOferta) {
    if (precioNormal > 0 && oferta >= precioNormal) problemas.push("El precio de oferta debe ser menor que el precio normal.");
    if (!PATRON_FECHA.test(desde) || !PATRON_FECHA.test(hasta)) problemas.push("Con precio de oferta hay que poner las fechas «Oferta desde» y «Oferta hasta».");
    else if (hasta <= desde) problemas.push("«Oferta hasta» debe ser posterior a «Oferta desde».");
  }
  if (!Number.isInteger(entrada.categoriaId) || entrada.categoriaId <= 0) problemas.push("Falta elegir la categoría de Falabella.");
  // Modelo NO se exige aquí: no todas las categorías lo tienen (Falabella rechaza
  // «Modelo is/are not applicable»). El formulario lo pide solo si la categoría lo trae.
  if (!Number.isInteger(entrada.stock) || entrada.stock < 0) problemas.push("El stock debe ser un entero de 0 o más.");

  // Sin repetidas, en el orden dado: la primera es la portada.
  const vistas = new Set<string>();
  const unicas = entrada.imagenes.map((u) => normalizarImagenUrl(u)).filter((u) => u && !vistas.has(u) && vistas.add(u));
  if (unicas.length !== entrada.imagenes.filter((u) => u.trim()).length) avisos.push("Se quitaron imágenes repetidas.");
  if (unicas.length === 0) problemas.push("Falta al menos una imagen (la primera es la portada).");
  const imagenes = unicas.slice(0, MAX_IMAGENES);
  if (unicas.length > MAX_IMAGENES) avisos.push(`Falabella acepta ${MAX_IMAGENES} imágenes; se usaron las primeras ${MAX_IMAGENES}.`);
  for (const url of imagenes) {
    if (!/^https:\/\//i.test(url)) problemas.push("Las imágenes deben ser URLs https públicas.");
    else if (formatoImagenNoAceptado(url)) problemas.push("Falabella solo acepta imágenes png, jpg o jpeg; hay una en otro formato.");
  }
  if (unicas.length > 0 && imagenes.length < MIN_IMAGENES) problemas.push(`Falabella exige al menos ${MIN_IMAGENES} imágenes (la primera es la portada); hay ${imagenes.length}.`);

  const medidas = { ...MEDIDAS_POR_DEFECTO, ...entrada.medidas };
  const fechasOk = hayOferta && PATRON_FECHA.test(desde) && PATRON_FECHA.test(hasta);
  const forzados = (entrada.atributosForzados ?? []).filter((n) => ATRIBUTOS_OPCIONALES_RECHAZADOS.includes(n));
  const atributosLimpios = Object.fromEntries(Object.entries(entrada.atributos ?? {}).filter(([n]) => !ATRIBUTOS_OPCIONALES_RECHAZADOS.includes(n) || forzados.includes(n)));

  return {
    sku,
    titulo,
    descripcion,
    marca: MARCA_GENERICA,
    ean: ean ?? "",
    categoriaId: entrada.categoriaId,
    precioNormal: Number.isFinite(precioNormal) ? precioNormal : 0,
    precioOferta: hayOferta ? oferta : 0,
    ofertaDesde: fechasOk ? `${desde} 00:00:00` : "",
    ofertaHasta: fechasOk ? `${hasta} 23:59:59` : "",
    stock: entrada.stock,
    bodega: BODEGA_ENVIO,
    iva: IVA_PORCENTAJE,
    medidas,
    imagenes: [...new Set(imagenes)],
    atributos: { ...(entrada.modelo.trim() && { Modelo: entrada.modelo.trim() }), ...atributosLimpios },
    atributosSistema: (entrada.atributosSistema ?? []).filter((n) => NOMBRE_TAG_SEGURO.test(n)),
    atributosForzados: forzados,
    problemas: [...new Set(problemas)],
    avisos,
  };
}

// ---- XML ------------------------------------------------------------------

function esc(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// El nombre de un atributo viene de Falabella (GetCategoryAttributes), pero
// por defensa solo se acepta un nombre de tag XML seguro.

export function xmlProductCreate(b: BorradorFalabella): string {
  // Variation va al nivel del producto, junto a SellerSku (no dentro de
  // ProductData). Sin variantes reales, Falabella igual la exige: «Único».
  const variacion = b.atributos.Variation?.trim() || VARIACION_UNICA;
  const sistema = new Set(b.atributosSistema ?? []);
  const forzados = new Set(b.atributosForzados ?? []);
  const validos = Object.entries(b.atributos).filter(
    ([nombre, valor]) => nombre !== "Variation" && NOMBRE_TAG_SEGURO.test(nombre) && valor.trim() && (!ATRIBUTOS_OPCIONALES_RECHAZADOS.includes(nombre) || forzados.has(nombre))
  );
  const aTag = ([nombre, valor]: [string, string]) => `<${nombre}>${esc(valor)}</${nombre}>`;
  // Los «system» y los de variación (GroupName=Variation, no globales, p. ej.
  // ColorBasicoVariant) van a nivel <Product>, fuera de ProductData.
  const atributos = validos.filter(([n]) => !sistema.has(n)).map(aTag).join("");
  const atributosProducto = validos.filter(([n]) => sistema.has(n)).map(aTag).join("");
  const descripcionSegura = b.descripcion.replace(/]]>/g, "]]]]><![CDATA[>");
  // Sin oferta no se mandan SpecialPrice ni fechas.
  const promo =
    b.precioOferta > 0 && b.ofertaDesde && b.ofertaHasta
      ? `<SpecialPrice>${b.precioOferta}</SpecialPrice><SpecialFromDate>${b.ofertaDesde}</SpecialFromDate><SpecialToDate>${b.ofertaHasta}</SpecialToDate>`
      : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" ?><Request><Product>` +
    `<SellerSku>${esc(b.sku)}</SellerSku>` +
    `<Name>${esc(b.titulo)}</Name>` +
    `<Variation>${esc(variacion)}</Variation>` +
    `<PrimaryCategory>${b.categoriaId}</PrimaryCategory>` +
    `<Description><![CDATA[${descripcionSegura}]]></Description>` +
    `<Brand>${esc(b.marca)}</Brand>` +
    `<ProductId>${esc(b.ean)}</ProductId>` +
    atributosProducto +
    `<BusinessUnits><BusinessUnit>` +
    `<OperatorCode>${OPERADOR_COLOMBIA}</OperatorCode>` +
    `<Price>${b.precioNormal}</Price>` +
    promo +
    `<Stock>${b.stock}</Stock>` +
    `<Status>active</Status>` +
    `</BusinessUnit></BusinessUnits>` +
    `<ProductData>` +
    `<ConditionType>Nuevo</ConditionType>` +
    `<PackageHeight>${b.medidas.alto}</PackageHeight>` +
    `<PackageWidth>${b.medidas.ancho}</PackageWidth>` +
    `<PackageLength>${b.medidas.largo}</PackageLength>` +
    `<PackageWeight>${b.medidas.peso}</PackageWeight>` +
    `<TaxPercentage>${b.iva}</TaxPercentage>` +
    atributos +
    `</ProductData>` +
    `</Product></Request>`
  );
}

export function xmlImagenes(sku: string, imagenes: string[]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" ?><Request><ProductImage>` +
    `<SellerSku>${esc(sku)}</SellerSku><Images>${imagenes.map((u) => `<Image>${esc(u)}</Image>`).join("")}</Images>` +
    `</ProductImage></Request>`
  );
}

// Corrección de un rechazo: suma los atributos pedidos, quita los que Falabella
// dijo «not applicable» y marca a nivel producto los que sean de variación/system
// (`nivelProducto` sale de la categoría, ver nivelProductoDe en catalogo.ts).
export function aplicarCorreccion(b: BorradorFalabella, atributos: Record<string, string>, errores: string[], nivelProducto: string[]): BorradorFalabella {
  const nuevos = { ...b.atributos, ...atributos };
  for (const e of errores) {
    const m = String(e).match(/^(\w+) is\/are not applicable to /i);
    if (m) delete nuevos[m[1]];
  }
  const sistema = new Set([...(b.atributosSistema ?? []), ...nivelProducto.filter((n) => n in nuevos)]);
  return { ...b, atributos: nuevos, atributosSistema: [...sistema].filter((n) => NOMBRE_TAG_SEGURO.test(n)) };
}
