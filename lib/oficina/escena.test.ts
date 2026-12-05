import { describe, expect, it } from "vitest";
import { asientoReunion, centroZona, COLOR_ESTADO, distancia, escritorio, estadoDeEjecucion, ETIQUETA_ESTADO, posicionesObjetivo, AREAS_OFICINA } from "./escena";

describe("escena de la oficina", () => {
  it("cada zona tiene un centro distinto y la sala de juntas está en el medio", () => {
    const centros = AREAS_OFICINA.map((a) => JSON.stringify(centroZona(a)));
    expect(new Set(centros).size).toBe(AREAS_OFICINA.length);
    expect(centroZona("consejo")).toEqual({ x: 0, z: 0 });
  });

  it("los escritorios de una misma zona no se pisan", () => {
    const puntos = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => escritorio("bodega", i));
    for (let i = 0; i < puntos.length; i++) for (let j = i + 1; j < puntos.length; j++) expect(distancia(puntos[i], puntos[j])).toBeGreaterThan(0.5);
  });

  it("los asientos de la reunión quedan alrededor de la mesa, sin repetirse", () => {
    const sillas = [0, 1, 2].map((i) => asientoReunion(i, 3));
    for (const s of sillas) expect(distancia(s, centroZona("consejo"))).toBeGreaterThan(1);
    expect(new Set(sillas.map((s) => `${s.x.toFixed(2)},${s.z.toFixed(2)}`)).size).toBe(3);
  });

  it("al abrirse una sesión, los del consejo van a la sala de juntas y los demás se quedan en su escritorio", () => {
    const antes = posicionesObjetivo([
      { id: "a", area: "consejo", estado: "terminado" },
      { id: "b", area: "consejo", estado: "terminado" },
      { id: "c", area: "seguridad", estado: "trabajando" },
    ]);
    const durante = posicionesObjetivo([
      { id: "a", area: "consejo", estado: "en_reunion" },
      { id: "b", area: "consejo", estado: "en_reunion" },
      { id: "c", area: "seguridad", estado: "trabajando" },
    ]);
    expect(durante.get("c")).toEqual(antes.get("c"));
    for (const id of ["a", "b"]) expect(distancia(durante.get(id)!, centroZona("consejo"))).toBeLessThan(2.5);
    expect(durante.get("a")).not.toEqual(durante.get("b"));
  });

  it("un área desconocida cae en Plataforma sin romper", () => {
    const p = posicionesObjetivo([{ id: "x", area: "marte", estado: "trabajando" }]);
    expect(distancia(p.get("x")!, centroZona("plataforma"))).toBeLessThan(4);
  });

  it("el orden en la zona es estable aunque cambie el orden de entrada", () => {
    const a = [{ id: "1", area: "bodega", estado: "trabajando" as const }, { id: "2", area: "bodega", estado: "trabajando" as const }];
    expect(posicionesObjetivo(a)).toEqual(posicionesObjetivo([...a].reverse()));
  });
});

describe("estado visible de un agente", () => {
  const ahora = new Date("2026-12-05T18:00:00Z");
  const hace = (min: number) => new Date(ahora.getTime() - min * 60_000);

  it("apagado, sin ejecución, error, abierto y terminado", () => {
    expect(estadoDeEjecucion({ estado: "trabajando", inicioTs: hace(1), finTs: null }, false, ahora)).toBe("apagado");
    expect(estadoDeEjecucion(undefined, true, ahora)).toBe("terminado");
    expect(estadoDeEjecucion({ estado: "error", inicioTs: hace(1), finTs: hace(0) }, true, ahora)).toBe("error");
    expect(estadoDeEjecucion({ estado: "en_reunion", inicioTs: hace(2), finTs: null }, true, ahora)).toBe("en_reunion");
    expect(estadoDeEjecucion({ estado: "trabajando", inicioTs: hace(5), finTs: hace(4) }, true, ahora)).toBe("terminado");
  });

  it("una ejecución abierta hace más de 15 minutos se da por cortada", () => {
    expect(estadoDeEjecucion({ estado: "en_reunion", inicioTs: hace(40), finTs: null }, true, ahora)).toBe("terminado");
  });

  it("todos los estados tienen etiqueta y color", () => {
    for (const e of Object.keys(ETIQUETA_ESTADO)) expect(COLOR_ESTADO[e as keyof typeof COLOR_ESTADO]).toMatch(/^#/);
  });
});
