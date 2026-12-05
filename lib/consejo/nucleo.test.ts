import { describe, expect, it } from "vitest";
import { correrConsejo, type Deps, type Participante } from "./nucleo";

const stivenson: Participante = { id: "s", nombre: "Stivenson" };
const david: Participante = { id: "d", nombre: "David" };
const vilma: Participante = { id: "v", nombre: "Vilma" };

function armar(falla: Record<string, string> = {}) {
  const guardados: { agenteId: string; ronda: number; contenido: string }[] = [];
  const estados: string[] = [];
  const contextos: { agente: string; ronda: number; contexto: string; instruccion: string }[] = [];
  const deps: Deps = {
    async conversar(agente, contexto, instruccion, ronda) {
      contextos.push({ agente: agente.nombre, ronda, contexto, instruccion });
      if (falla[`${agente.id}${ronda}`] ?? falla[agente.id]) throw new Error(falla[`${agente.id}${ronda}`] ?? falla[agente.id]);
      return { texto: `${agente.nombre} r${ronda}`, tokensEntrada: 10, tokensSalida: 5, costoUsd: 0.001 };
    },
    async guardarMensaje(m) {
      guardados.push({ agenteId: m.agenteId, ronda: m.ronda, contenido: m.contenido });
    },
    async cambiarEstado(e) {
      estados.push(e);
    },
    async trabajando() {},
  };
  return { deps, guardados, estados, contextos };
}

const base = { tema: "Lanzamiento", mensajeActual: "¿Lanzamos?", memoria: [], historial: [] };

describe("núcleo del consejo", () => {
  it("ronda 1, ronda 2 y cierre con los tres agentes", async () => {
    const { deps, guardados, estados } = armar();
    const r = await correrConsejo({ ...base, participantes: [stivenson, david, vilma], cierrePreferidoId: "s", deps });
    expect(estados).toEqual(["ronda_1", "ronda_2", "cierre"]);
    expect(guardados.filter((m) => m.ronda === 1)).toHaveLength(3);
    expect(guardados.filter((m) => m.ronda === 2)).toHaveLength(3);
    expect(guardados.filter((m) => m.ronda === 3)).toEqual([{ agenteId: "s", ronda: 3, contenido: "Stivenson r3" }]);
    expect(r).toEqual({ resumen: "Stivenson r3", fallaron: [], error: null });
  });

  it("en la ronda 1 nadie ve a los otros; en la 2 cada uno ve solo a los otros dos", async () => {
    const { deps, contextos } = armar();
    await correrConsejo({ ...base, participantes: [stivenson, david, vilma], cierrePreferidoId: "s", deps });
    for (const c of contextos.filter((x) => x.ronda === 1)) expect(c.contexto).not.toMatch(/Stivenson r1|David r1|Vilma r1/);
    const r2David = contextos.find((x) => x.ronda === 2 && x.agente === "David")!;
    expect(r2David.contexto).toContain("David r1");
    expect(r2David.contexto).toContain("[Stivenson]\nStivenson r1");
    expect(r2David.contexto).toContain("[Vilma]\nVilma r1");
  });

  it("si una IA falla, la sesión termina igual y marca cuál falló", async () => {
    const { deps, guardados } = armar({ d: "Grok caído" });
    const r = await correrConsejo({ ...base, participantes: [stivenson, david, vilma], cierrePreferidoId: "s", deps });
    expect(r.resumen).toBe("Stivenson r3");
    expect(r.fallaron).toEqual(["David"]);
    expect(guardados.find((m) => m.agenteId === "d" && m.ronda === 1)?.contenido).toContain("No pudo responder: Grok caído");
    // David no participa en la ronda 2 ni ve a los otros en vano.
    expect(guardados.filter((m) => m.ronda === 2).map((m) => m.agenteId).sort()).toEqual(["s", "v"]);
    // En la ronda 2 los vivos no reciben el fallo de David como si fuera una postura.
    expect(guardados.length).toBe(3 + 2 + 1);
  });

  it("si el agente de cierre falla, cierra otro", async () => {
    const { deps } = armar({ s3: "sin saldo" });
    const r = await correrConsejo({ ...base, participantes: [stivenson, david, vilma], cierrePreferidoId: "s", deps });
    expect(r.resumen).not.toBeNull();
    expect(r.resumen).not.toBe("Stivenson r3");
    expect(r.fallaron).toContain("Stivenson");
  });

  it("si fallan todos en la ronda 1, devuelve error y no inventa cierre", async () => {
    const { deps, estados } = armar({ s: "x", d: "x", v: "x" });
    const r = await correrConsejo({ ...base, participantes: [stivenson, david, vilma], cierrePreferidoId: "s", deps });
    expect(r.resumen).toBeNull();
    expect(r.error).toMatch(/Ningún agente pudo responder/);
    expect(r.fallaron).toHaveLength(3);
    expect(estados).toEqual(["ronda_1"]);
  });

  it("sin participantes avisa que faltan los agentes semilla", async () => {
    const { deps } = armar();
    const r = await correrConsejo({ ...base, participantes: [], cierrePreferidoId: null, deps });
    expect(r.error).toMatch(/agentes semilla/);
  });

  it("si Pablo participa, David recibe la instrucción de revisar sus propuestas", async () => {
    const pablo: Participante = { id: "p", nombre: "Pablo" };
    const { deps, contextos } = armar();
    await correrConsejo({ ...base, participantes: [stivenson, david, pablo], cierrePreferidoId: "s", deps });
    expect(contextos.find((x) => x.ronda === 2 && x.agente === "David")!.contexto).toContain("Pablo");
    expect(contextos.find((x) => x.ronda === 2 && x.agente === "Stivenson")!.contexto).not.toContain("revisa y cuestiona sus propuestas");
  });
});
