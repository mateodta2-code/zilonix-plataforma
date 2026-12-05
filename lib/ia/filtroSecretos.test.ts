import { describe, expect, it } from "vitest";
import { enmascararEnObjeto, enmascararSecretos, MARCA_ENMASCARADO } from "./filtroSecretos";

describe("filtro de secretos", () => {
  it("enmascara claves de los tres proveedores, GitHub, Bearer y cadenas de conexión", () => {
    const secretos = [
      "sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
      "sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      "xai-abcdefghijklmnopqrstuvwxyz123456",
      "ghp_abcdefghijklmnopqrstuvwxyz1234567890",
      "github_pat_11ABCDEFG0abcdefghijklmnop_qrstuvwxyz",
      "Bearer abcdefghijklmnopqrstuvwxyz0123456789",
      "postgresql://user:pass@host:5432/railway",
      "APP_USR-1234567890123456-120512-abcdefghijklmnopqrstuvwxyz012345-123456789",
    ];
    for (const s of secretos) {
      const salida = enmascararSecretos(`antes ${s} después`);
      expect(salida, s).toContain(MARCA_ENMASCARADO);
      expect(salida, s).not.toContain(s.slice(10, 30));
    }
  });

  it("deja el texto normal intacto", () => {
    const texto = "Ventas de hoy: 12 pedidos. PR #950 abierto. Versión 0.5.27.";
    expect(enmascararSecretos(texto)).toBe(texto);
  });

  it("enmascara dentro de un objeto sin romper su forma", () => {
    const r = enmascararEnObjeto({ ok: true, nota: "clave sk-ant-api03-abcdefghijklmnopqrstuvwxyz", n: 3 });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(3);
    expect(r.nota).toContain(MARCA_ENMASCARADO);
  });
});
