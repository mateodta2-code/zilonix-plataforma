import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  CATEGORIAS_PRODUCTO,
  etiquetaCategoria,
  HOSTS_FOTO_CON_SUBDOMINIO,
  HOSTS_FOTO_EXACTOS,
  MENSAJE_FOTO_NO_PERMITIDA,
  motivoFotoUrlInvalida,
  ProductoInvalidoError,
  validarCategoria,
  validarFotoUrl,
} from "./categorias-foto-producto";

const raiz = path.resolve(__dirname, "..", "..");

// Issue #280 — categoría y foto propia del producto, sin base.
describe("categoría del producto", () => {
  it("son las 14 decididas, en orden", () => {
    expect(CATEGORIAS_PRODUCTO.map((c) => c.valor)).toEqual([
      "hogar", "salud", "belleza", "mascotas", "moda", "tecnologia", "cocina",
      "deportes", "vehiculos", "juguetes", "herramientas", "bienestar", "calzado", "otros",
    ]);
  });

  it("acepta valor o etiqueta, sin importar tildes ni mayúsculas", () => {
    expect(validarCategoria("Tecnología")).toBe("tecnologia");
    expect(validarCategoria("  TECNOLOGIA ")).toBe("tecnologia");
    expect(validarCategoria("vehículos")).toBe("vehiculos");
    expect(validarCategoria("hogar")).toBe("hogar");
  });

  it("vacío = sin categoría", () => {
    expect(validarCategoria("")).toBeNull();
    expect(validarCategoria("   ")).toBeNull();
    expect(validarCategoria(null)).toBeNull();
    expect(validarCategoria(undefined)).toBeNull();
  });

  it("una que no existe da un mensaje con la lista", () => {
    expect(() => validarCategoria("xyz")).toThrow(ProductoInvalidoError);
    expect(() => validarCategoria("xyz")).toThrow(/La categoría "xyz" no existe\. Usa: hogar, salud/);
  });

  it("etiqueta para pintar", () => {
    expect(etiquetaCategoria("tecnologia")).toBe("Tecnología");
    expect(etiquetaCategoria(null)).toBeNull();
  });

  it("la lista del CHECK de db/schema.ts es la misma del código", () => {
    const schema = readFileSync(path.join(raiz, "db", "schema.ts"), "utf8");
    const linea = schema.split("\n").find((l) => l.includes("${t.categoria} is null or ${t.categoria} in ("));
    expect(linea).toBeDefined();
    const valores = [...linea!.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
    expect(valores).toEqual(CATEGORIAS_PRODUCTO.map((c) => c.valor));
  });
});

describe("foto del producto (link)", () => {
  it("vacío = sin foto", () => {
    expect(validarFotoUrl("")).toBeNull();
    expect(validarFotoUrl("  ")).toBeNull();
    expect(validarFotoUrl(null)).toBeNull();
  });

  it("acepta Mercado Libre y Cloudinary", () => {
    expect(validarFotoUrl(" https://http2.mlstatic.com/D_NQ_NP_123-O.jpg ")).toBe("https://http2.mlstatic.com/D_NQ_NP_123-O.jpg");
    expect(validarFotoUrl("https://res.cloudinary.com/demo/image/upload/v1/zilonix/foto.jpg")).toBe(
      "https://res.cloudinary.com/demo/image/upload/v1/zilonix/foto.jpg"
    );
    expect(validarFotoUrl("https://ae01.alicdn.com/kf/abc.webp")).not.toBeNull();
    // Foto principal de Falabella (MainImage de GetProducts).
    expect(validarFotoUrl("https://sellercenter-static.falabella.com/x/a.jpeg")).not.toBeNull();
  });

  it("rechaza http, otro sitio y hosts que solo se parecen", () => {
    expect(() => validarFotoUrl("http://http2.mlstatic.com/a.jpg")).toThrow(/https:\/\//);
    expect(() => validarFotoUrl("https://otro-sitio.com/a.jpg")).toThrow(MENSAJE_FOTO_NO_PERMITIDA);
    expect(() => validarFotoUrl("https://evil-mlstatic.com/a.jpg")).toThrow(MENSAJE_FOTO_NO_PERMITIDA);
    expect(() => validarFotoUrl("https://mlstatic.com.evil.com/a.jpg")).toThrow(MENSAJE_FOTO_NO_PERMITIDA);
    expect(() => validarFotoUrl("https://cloudinary.com/a.jpg")).toThrow(MENSAJE_FOTO_NO_PERMITIDA);
    expect(() => validarFotoUrl("https://drive.google.com/file/d/1/view")).toThrow(MENSAJE_FOTO_NO_PERMITIDA);
    // El CSP «*.mlstatic.com» no deja pasar el dominio pelado.
    expect(() => validarFotoUrl("https://mlstatic.com/a.jpg")).toThrow(MENSAJE_FOTO_NO_PERMITIDA);
    expect(() => validarFotoUrl("https://falabella.com.evil.com/a.jpg")).toThrow(MENSAJE_FOTO_NO_PERMITIDA);
    expect(() => validarFotoUrl("https://res.cloudinary.com:8443/a.jpg")).toThrow(MENSAJE_FOTO_NO_PERMITIDA);
  });

  it("rechaza espacios, usuario:clave y links muy largos", () => {
    expect(() => validarFotoUrl("https://http2.mlstatic.com/a b.jpg")).toThrow(/espacios/);
    expect(() => validarFotoUrl("https://yo:clave@http2.mlstatic.com/a.jpg")).toThrow(/usuario ni clave/);
    expect(() => validarFotoUrl(`https://http2.mlstatic.com/${"a".repeat(2000)}.jpg`)).toThrow(/2000/);
    expect(() => validarFotoUrl("javascript:alert(1)")).toThrow(ProductoInvalidoError);
  });

  it("motivo para el navegador", () => {
    expect(motivoFotoUrlInvalida("https://http2.mlstatic.com/a.jpg")).toBeNull();
    expect(motivoFotoUrlInvalida("")).toBeNull();
    expect(motivoFotoUrlInvalida("https://otro-sitio.com/a.jpg")).toBe(MENSAJE_FOTO_NO_PERMITIDA);
  });

  it("cada host permitido sigue en el CSP img-src de next.config.mjs", () => {
    const config = readFileSync(path.join(raiz, "next.config.mjs"), "utf8");
    const inicio = config.indexOf("const IMG_SRC_CSP");
    expect(inicio).toBeGreaterThan(-1);
    const csp = config.slice(inicio, config.indexOf(";", inicio));
    for (const host of HOSTS_FOTO_CON_SUBDOMINIO) expect(csp).toContain(`https://*.${host}`);
    // res.cloudinary.com entra por la constante CLOUDINARY_HOST.
    expect(csp).toContain("${CLOUDINARY_HOST}");
    for (const host of HOSTS_FOTO_EXACTOS) expect(config).toContain(`const CLOUDINARY_HOST = "https://${host}"`);
  });
});
