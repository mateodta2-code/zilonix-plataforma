import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { armarTablaPublicidad } from "@/lib/finanzas/tabla-publicidad";
import { TablaPublicidad } from "./TablaPublicidad";

// Inicio (Refs #143, #255) — la tabla solo pinta. Sin DOM de navegador
// en el repo: se renderiza a HTML y se mira el texto.

const TRAMO = { desde: "2026-11-01", hasta: "2026-11-30" };

function texto(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

const SUMAS = [
  { cuentaMlId: "a", nickname: "Juliana", filas: 3, costo: "41987.00", ventas: "13", valor: "1725840.00" },
  { cuentaMlId: "b", nickname: "Otra", filas: 5, costo: "375814.00", ventas: "30", valor: "4132005.00" },
  { cuentaMlId: "c", nickname: "Vacia", filas: 0, costo: null, ventas: null, valor: null },
];

describe("TablaPublicidad", () => {
  it("fila de Juliana y Σ TOTAL del ejemplo, con IVA 19 %", () => {
    const html = renderToStaticMarkup(<TablaPublicidad datos={armarTablaPublicidad(SUMAS, "19.00", TRAMO)} />);
    const t = texto(html);
    expect(t).toContain("PUBLICIDAD · INVERSIÓN POR CUENTA");
    expect(t).toContain("2026-11-01 a 2026-11-30");
    expect(t).toMatch(/Juliana \$41\.987 \$49\.965 13 \$1\.725\.840 2\.4 % \(ACOS bajo\) 34\.5x/);
    expect(t).toMatch(/Σ TOTAL \$417\.801 \$497\.183 43 \$5\.857\.845 7\.1 % \(ACOS bajo\) 11\.8x/);
    expect(t).toMatch(/Vacia \$0 \$0 0 \$0 0\.0 % \(ACOS bajo\) 0\.0x/);
    expect(html).toContain('aria-label="Publicidad: inversión por cuenta del 2026-11-01 al 2026-11-30"');
    expect(t).toContain("IVA aplicado: 19 %");
    expect(t).not.toContain("Configura el IVA");
  });

  it("sin IVA configurado: «—» en con IVA y ROI, y el aviso", () => {
    const t = texto(renderToStaticMarkup(<TablaPublicidad datos={armarTablaPublicidad(SUMAS, null, TRAMO)} />));
    expect(t).toMatch(/Juliana \$41\.987 — 13 \$1\.725\.840 2\.4 % \(ACOS bajo\) —/);
    expect(t).toContain("Configura el IVA de publicidad en Finanzas → Configuración");
  });

  it("sin cuentas: estado vacío con enlace a Publicidad", () => {
    const html = renderToStaticMarkup(<TablaPublicidad datos={armarTablaPublicidad([], "19.00", TRAMO)} />);
    expect(html).toContain('href="/panel/publicidad"');
    expect(html).not.toContain("<table");
  });
});
