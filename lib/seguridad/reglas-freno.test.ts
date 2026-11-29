import { describe, expect, it } from "vitest";
import { detalleFrenado, esReglaFreno, REGLAS_FRENO, superaLimite } from "./reglas-freno";

describe("reglas del freno de seguridad (28-nov)", () => {
  it("frena al llegar al límite, no antes", () => {
    expect(superaLimite("rafaga", REGLAS_FRENO.rafaga.limite - 1)).toBe(false);
    expect(superaLimite("rafaga", REGLAS_FRENO.rafaga.limite)).toBe(true);
    expect(superaLimite("quitar_accesos", 3)).toBe(true);
    expect(superaLimite("quitar_accesos", 2)).toBe(false);
  });

  it("solo la ráfaga cuenta cualquier acción; las demás, las suyas", () => {
    expect(REGLAS_FRENO.rafaga.acciones).toBeNull();
    expect(REGLAS_FRENO.precios.acciones).toEqual(["cambiar_precio_publicacion"]);
    expect(REGLAS_FRENO.roles.acciones).toEqual(["cambiar_rol", "cambiar_permisos"]);
  });

  it("el detalle de la auditoría solo lleva números (sin datos de negocio)", () => {
    expect(detalleFrenado("precios", 12)).toBe("Precios en masa: 12 acciones en 60 min (límite 10). Frenado 15 min.");
  });

  it("reconoce solo reglas que existen", () => {
    expect(esReglaFreno("rafaga")).toBe(true);
    expect(esReglaFreno("otra")).toBe(false);
    expect(esReglaFreno(null)).toBe(false);
  });
});
