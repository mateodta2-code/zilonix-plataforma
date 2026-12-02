import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import TerminosPage from "./page";

// Página estática, sin sesión ni Clerk de por medio.
describe("/terminos", () => {
  const html = renderToStaticMarkup(TerminosPage());

  it("carga sin sesión y muestra los Términos reales, ya no 'En preparación'", () => {
    expect(html).toContain("Términos y Condiciones de Uso de Zilonix Seller");
    expect(html).toContain("901578593-5");
    expect(html).not.toContain("En preparación");
  });

  it("la sección 12 es la del rol de Encargado (la Política de privacidad remite a ella)", () => {
    expect(html).toContain("12. Datos personales y rol de Encargado");
  });

  it("incluye la garantía de 14 días y no fija precios (pendientes)", () => {
    expect(html).toContain("Garantía de 14 días");
    expect(html).not.toMatch(/\$\s?\d/);
  });

  it("no deja Markdown crudo", () => {
    expect(html).not.toContain("**");
    expect(html).not.toContain("## ");
  });
});
