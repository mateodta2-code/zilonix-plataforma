import { describe, expect, it } from "vitest";
import { aplicarCorreccion, construirBorrador, construirEan, formatearFechaOferta, formatoImagenNoAceptado, normalizarImagenUrl, xmlImagenes, xmlProductCreate } from "./publicar-reglas";

const base = {
  sku: "FULPun6322",
  titulo: "Esterilizador De Biberones Electrico",
  descripcion: "Descripción larga del producto.",
  modelo: "Philips",
  precioNormal: 125_000,
  precioOferta: 100_000,
  ofertaDesde: "2026-11-28",
  ofertaHasta: "2026-12-28",
  stock: 5,
  categoriaId: 123,
  imagenes: ["https://x.com/1.jpg", "https://x.com/2.jpg"],
};

describe("construirEan", () => {
  it("usa el prefijo + los últimos 4 dígitos del SKU (ejemplo de Mateo)", () => {
    expect(construirEan("FULPun6322")).toBe("90157859356322");
  });
  it("devuelve null si el SKU no termina en 4 dígitos", () => {
    expect(construirEan("ABC")).toBeNull();
    expect(construirEan("FULPunABCD")).toBeNull();
  });
});

describe("construirBorrador", () => {
  it("aplica las reglas de Mateo y no tiene problemas en el caso feliz", () => {
    const b = construirBorrador(base);
    expect(b.problemas).toEqual([]);
    expect(b.marca).toBe("GENERICO");
    expect(b.atributos.Modelo).toBe("Philips");
    expect(b.precioOferta).toBe(100_000);
    expect(b.precioNormal).toBe(125_000);
    expect(b.iva).toBe("19");
    expect(b.medidas).toEqual({ largo: 25, ancho: 15, alto: 25, peso: 1 });
    expect(b.bodega).toBe("Bodega_envio_01");
  });

  it("precio normal 119.000 y oferta 79.000 con las fechas escritas a mano", () => {
    const b = construirBorrador({ ...base, precioNormal: 119_000, precioOferta: 79_000, ofertaDesde: "2026-12-05", ofertaHasta: "2027-01-04" });
    expect(b.problemas).toEqual([]);
    expect(b.precioNormal).toBe(119_000);
    expect(b.precioOferta).toBe(79_000);
    expect(b.ofertaDesde).toBe("2026-12-05 00:00:00");
    expect(b.ofertaHasta).toBe("2027-01-04 23:59:59");
    const xml = xmlProductCreate(b);
    expect(xml).toContain("<Price>119000</Price>");
    expect(xml).toContain("<SpecialPrice>79000</SpecialPrice>");
    expect(xml).toContain("<SpecialFromDate>2026-12-05 00:00:00</SpecialFromDate>");
    expect(xml).toContain("<SpecialToDate>2027-01-04 23:59:59</SpecialToDate>");
  });

  it("sin oferta no se envía SpecialPrice ni fechas", () => {
    const b = construirBorrador({ ...base, precioOferta: undefined, ofertaDesde: "", ofertaHasta: "" });
    expect(b.problemas).toEqual([]);
    const xml = xmlProductCreate(b);
    expect(xml).toContain("<Price>125000</Price>");
    expect(xml).not.toContain("SpecialPrice");
    expect(xml).not.toContain("SpecialFromDate");
  });

  it("bloquea precio normal vacío, oferta ≥ normal, oferta sin fechas y fechas invertidas", () => {
    expect(construirBorrador({ ...base, precioNormal: 0 }).problemas.join(" ")).toMatch(/precio normal/);
    expect(construirBorrador({ ...base, precioOferta: 125_000 }).problemas.join(" ")).toMatch(/menor que el precio normal/);
    expect(construirBorrador({ ...base, ofertaDesde: "", ofertaHasta: "" }).problemas.join(" ")).toMatch(/fechas/);
    expect(construirBorrador({ ...base, ofertaDesde: "2026-12-28", ofertaHasta: "2026-12-28" }).problemas.join(" ")).toMatch(/posterior/);
    expect(construirBorrador({ ...base, ofertaDesde: "2026-12-28", ofertaHasta: "2026-11-28" }).problemas.join(" ")).toMatch(/posterior/);
  });

  it("omite TaxClass y ShipmentType salvo que la categoría los exija", () => {
    const b = construirBorrador({ ...base, atributos: { TaxClass: "x", ShipmentType: "y", Material: "ABS" } });
    expect(b.atributos).toEqual({ Modelo: "Philips", Material: "ABS" });
    const forzado = construirBorrador({ ...base, atributos: { TaxClass: "x" }, atributosForzados: ["TaxClass"] });
    expect(xmlProductCreate(forzado)).toContain("<TaxClass>x</TaxClass>");
    // Borrador viejo guardado con esos atributos: no salen en el XML.
    const viejo = { ...b, atributos: { TaxClass: "x", ShipmentType: "y" } };
    expect(xmlProductCreate(viejo)).not.toMatch(/TaxClass|ShipmentType/);
  });

  it("permite medidas reales cuando el producto no cabe", () => {
    const b = construirBorrador({ ...base, medidas: { largo: 60, peso: 4.5 } });
    expect(b.medidas).toEqual({ largo: 60, ancho: 15, alto: 25, peso: 4.5 });
  });

  it("bloquea un título de más de 60 caracteres, sin recortarlo en silencio", () => {
    const b = construirBorrador({ ...base, titulo: "a".repeat(61) });
    expect(b.problemas.join(" ")).toMatch(/61 caracteres/);
    expect(b.titulo).toHaveLength(61);
  });

  it("bloquea paquetes x2/x3 y suplementos", () => {
    expect(construirBorrador({ ...base, titulo: "Esterilizador x2" }).problemas.join(" ")).toMatch(/x2\/x3/);
    expect(construirBorrador({ ...base, titulo: "Pack 3 biberones" }).problemas.length).toBeGreaterThan(0);
    expect(construirBorrador({ ...base, titulo: "Suplemento de colágeno" }).problemas.length).toBeGreaterThan(0);
    expect(construirBorrador({ ...base, titulo: "Lámpara 3X1 led" }).problemas.length).toBeGreaterThan(0);
  });

  it("no se confunde con palabras normales que contienen x", () => {
    expect(construirBorrador({ ...base, titulo: "Maxi organizador de baño" }).problemas).toEqual([]);
  });

  it("quita imágenes repetidas, limita a 8 y avisa", () => {
    const urls = Array.from({ length: 10 }, (_, i) => `https://x.com/${i}.jpg`);
    const b = construirBorrador({ ...base, imagenes: ["https://x.com/0.jpg", ...urls] });
    expect(b.imagenes).toHaveLength(8);
    expect(b.imagenes[0]).toBe("https://x.com/0.jpg");
    expect(b.avisos.length).toBe(2);
  });

  it("exige imágenes https y al menos una", () => {
    expect(construirBorrador({ ...base, imagenes: [] }).problemas.join(" ")).toMatch(/al menos una imagen/);
    expect(construirBorrador({ ...base, imagenes: ["http://x.com/1.jpg"] }).problemas.join(" ")).toMatch(/https/);
  });

  it("bloquea sin SKU con dígitos, sin precio o sin categoría (Modelo ya no bloquea)", () => {
    const b = construirBorrador({ ...base, sku: "ABC", precioNormal: 0, precioOferta: undefined, categoriaId: 0, modelo: " " });
    expect(b.problemas.length).toBe(3);
  });
});

describe("XML", () => {
  it("Variation va a nivel producto (default Único) y nunca dentro de ProductData", () => {
    const xml = xmlProductCreate(construirBorrador({ ...base, modelo: "" }));
    expect(xml).toContain("</Name><Variation>Único</Variation>");
    expect(xml).not.toContain("<Modelo>");
    const conValor = xmlProductCreate(construirBorrador({ ...base, atributos: { Variation: "Negro" } }));
    expect(conValor.match(/<Variation>/g)?.length).toBe(1);
    expect(conValor).toContain("<Variation>Negro</Variation>");
  });

  it("ProductCreate incluye marca, EAN, precios, oferta, IVA y el atributo Modelo", () => {
    const xml = xmlProductCreate(construirBorrador(base));
    expect(xml).toContain("<Brand>GENERICO</Brand>");
    expect(xml).toContain("<ProductId>90157859356322</ProductId>");
    expect(xml).toContain("<Price>125000</Price>");
    expect(xml).toContain("<SpecialPrice>100000</SpecialPrice>");
    expect(xml).toContain("<OperatorCode>faco</OperatorCode>");
    expect(xml).toContain("<TaxPercentage>19</TaxPercentage>");
    expect(xml).toContain("<Modelo>Philips</Modelo>");
  });

  it("escapa texto y protege el CDATA de la descripción", () => {
    const xml = xmlProductCreate(construirBorrador({ ...base, titulo: "A & B <x>", descripcion: "uno ]]> dos <b>ok</b>" }));
    expect(xml).toContain("<Name>A &amp; B &lt;x&gt;</Name>");
    expect(xml).not.toMatch(/\]\]>[^<]*dos/);
  });

  it("ignora atributos con nombre de tag peligroso", () => {
    const xml = xmlProductCreate(construirBorrador({ ...base, atributos: { "Mal><x": "1", Color: "Rojo" } }));
    expect(xml).toContain("<Color>Rojo</Color>");
    expect(xml).not.toContain("Mal><x");
  });

  it("Image conserva el orden (la primera es la portada)", () => {
    const xml = xmlImagenes("SKU1234", ["https://a/1.jpg", "https://a/2.jpg"]);
    expect(xml.indexOf("1.jpg")).toBeLessThan(xml.indexOf("2.jpg"));
  });
});

describe("formatearFechaOferta", () => {
  it("resta 5 horas (Colombia)", () => {
    expect(formatearFechaOferta(new Date("2026-01-01T03:00:00Z"))).toBe("2025-12-31 22:00:00");
  });
});

describe("imágenes para Falabella", () => {
  it("Cloudinary se pide como jpg", () => {
    expect(normalizarImagenUrl("https://res.cloudinary.com/demo/image/upload/v1/foto.webp")).toBe("https://res.cloudinary.com/demo/image/upload/v1/foto.jpg");
    expect(normalizarImagenUrl("https://x.com/a.png")).toBe("https://x.com/a.png");
  });
  it("detecta formatos no aceptados fuera de Cloudinary", () => {
    expect(formatoImagenNoAceptado("https://x.com/a.webp")).toBe(true);
    expect(formatoImagenNoAceptado("https://x.com/a.JPG?x=1")).toBe(false);
    expect(formatoImagenNoAceptado("https://x.com/a")).toBe(false);
  });
  it("exige al menos 2 imágenes", () => {
    const b = construirBorrador({ ...base, imagenes: ["https://x.com/1.jpg"] });
    expect(b.problemas.join(" ")).toMatch(/al menos 2 imágenes/);
  });
});

describe("atributos de variación (color)", () => {
  it("ColorBasicoVariant y ColorVariant salen a nivel producto, fuera de ProductData", () => {
    const xml = xmlProductCreate(
      construirBorrador({ ...base, atributos: { ColorBasicoVariant: "Azul", ColorVariant: "Azul cielo", Material: "ABS" }, atributosSistema: ["ColorBasicoVariant", "ColorVariant"] })
    );
    const dentro = xml.slice(xml.indexOf("<ProductData>"));
    expect(xml).toContain("<ColorBasicoVariant>Azul</ColorBasicoVariant>");
    expect(xml.indexOf("<ColorVariant>")).toBeLessThan(xml.indexOf("<ProductData>"));
    expect(dentro).not.toContain("Color");
    expect(dentro).toContain("<Material>ABS</Material>");
  });

  it("corregir un rechazo de color guarda el valor y lo manda a nivel producto", () => {
    const b = construirBorrador({ ...base, atributos: { ShipmentTypeX: "1" } });
    const corregido = aplicarCorreccion(b, { ColorBasicoVariant: "Azul" }, ["Falta llenar ColorBasicoVariant"], ["ColorBasicoVariant"]);
    expect(corregido.atributos.ColorBasicoVariant).toBe("Azul");
    expect(corregido.atributosSistema).toContain("ColorBasicoVariant");
    const xml = xmlProductCreate(corregido);
    expect(xml.indexOf("<ColorBasicoVariant>")).toBeLessThan(xml.indexOf("<ProductData>"));
  });

  it("corregir quita lo que Falabella dijo «not applicable»", () => {
    const b = construirBorrador({ ...base, atributos: { Material: "ABS" } });
    const corregido = aplicarCorreccion(b, {}, ["Material is/are not applicable to Mascotas"], []);
    expect(corregido.atributos.Material).toBeUndefined();
  });
});

describe("atributos de tipo system", () => {
  it("van a nivel producto, fuera de ProductData", () => {
    const xml = xmlProductCreate(construirBorrador({ ...base, atributos: { PaisOrigen: "China", Material: "ABS" }, atributosSistema: ["PaisOrigen"] }));
    const dentro = xml.slice(xml.indexOf("<ProductData>"));
    expect(xml).toContain("<PaisOrigen>China</PaisOrigen>");
    expect(dentro).not.toContain("PaisOrigen");
    expect(dentro).toContain("<Material>ABS</Material>");
  });
});
