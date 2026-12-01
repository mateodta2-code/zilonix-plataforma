import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import CookiesPage from "./page";

describe("/cookies", () => {
  const html = renderToStaticMarkup(CookiesPage());

  it("carga sin sesión y muestra la política real, ya no 'En preparación'", () => {
    expect(html).toContain("Política de Cookies de Zilonix Seller");
    expect(html).not.toContain("En preparación");
  });

  it("lista las cookies que la app pone de verdad", () => {
    for (const cookie of ["empresa_actual", "bodega_actual", "ml_oauth_state", "ml_transferencia_pendiente"]) {
      expect(html).toContain(cookie);
    }
  });

  it("dice que no hay publicidad ni analítica de terceros y no deja Markdown crudo", () => {
    expect(html).toContain("No usamos cookies de publicidad");
    expect(html).not.toContain("**");
    expect(html).not.toContain("## ");
  });
});
