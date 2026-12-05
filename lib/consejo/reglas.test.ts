import { describe, expect, it } from "vitest";
import { contextoCierre, contextoRonda1, contextoRonda2, esFallo, extraerTareas, mensajeFallo, validarTema } from "./reglas";

describe("reglas del consejo", () => {
  it("valida el tema", () => {
    expect(validarTema("  ")).toMatch(/Escribe/);
    expect(validarTema("x".repeat(2001))).toMatch(/largo/);
    expect(validarTema("¿Lanzamos el 21?")).toBeNull();
  });

  it("marca y reconoce un fallo", () => {
    expect(esFallo(mensajeFallo("sin clave"))).toBe(true);
    expect(esFallo("Respuesta normal")).toBe(false);
  });

  it("la ronda 2 trae la propia respuesta y las de los otros; sin los otros, lo avisa", () => {
    const c = contextoRonda2({ propia: "Mi postura", otras: [{ autorNombre: "David", contenido: "Objeción" }] });
    expect(c).toContain("Mi postura");
    expect(c).toContain("[David]\nObjeción");
    expect(contextoRonda2({ propia: "x", otras: [] })).toContain("no pudieron responder");
  });

  it("la ronda 1 incluye memoria e historial solo si existen", () => {
    const sin = contextoRonda1({ tema: "T", mensajeActual: "M", memoria: [], historial: [] });
    expect(sin).not.toContain("Memoria");
    const con = contextoRonda1({ tema: "T", mensajeActual: "M", memoria: ["decidimos X"], historial: [{ autorNombre: "Vilma", ronda: 1, contenido: "hola" }] });
    expect(con).toContain("- decidimos X");
    expect(con).toContain("[Vilma] hola");
  });

  it("el cierre deja fuera los fallos y avisa quién no respondió", () => {
    const c = contextoCierre({
      tema: "T",
      mensajeActual: "M",
      ronda1: [
        { autorNombre: "Stivenson", ronda: 1, contenido: "A" },
        { autorNombre: "David", ronda: 1, contenido: mensajeFallo("caído"), fallo: true },
      ],
      ronda2: [],
    });
    expect(c).toContain("[Stivenson]\nA");
    expect(c).not.toContain("caído");
    expect(c).toContain("no pudieron responder en alguna ronda: David");
    expect(c).toContain("**Tareas propuestas**");
  });

  it("extrae la tabla de tareas del cierre", () => {
    const cierre = "**Acuerdo** ok\n**Tareas propuestas**\n| Tarea | Responsable | Fecha | Terminado cuando |\n|---|---|---|---|\n| Subir PR | Mateo | 6 dic | En staging |\n\nFin";
    expect(extraerTareas(cierre)).toBe("| Tarea | Responsable | Fecha | Terminado cuando |\n|---|---|---|---|\n| Subir PR | Mateo | 6 dic | En staging |");
    expect(extraerTareas("sin tareas")).toBeNull();
  });
});
