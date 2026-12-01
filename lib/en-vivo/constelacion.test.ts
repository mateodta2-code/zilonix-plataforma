import { describe, expect, it, vi } from "vitest";

// Reglas puras: sin base de datos (el módulo la importa al cargar).
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));
vi.mock("@/lib/permisos", () => ({ requierePermiso: vi.fn() }));
vi.mock("@/app/panel/en-vivo/actions", () => ({ leerConstelacionAction: vi.fn() }));

import { burbujasQueSubieron, clasificarEnvio, clasificarFalabella, conteosVacios, movimientoFalabella, type NodoCuenta } from "./constelacion-reglas";
import { disposicion, posicionesBurbujas, RADIO_ORBITA } from "@/components/en-vivo/Constelacion";

// Vista «Constelación» de En vivo (1-dic-2026): reglas puras.

describe("clasificarEnvio", () => {
  it("pending/handling y ready_to_ship sin guía impresa van a «Por preparar»", () => {
    expect(clasificarEnvio("pending", null, false)).toBe("preparando");
    expect(clasificarEnvio("handling", null, false)).toBe("preparando");
    expect(clasificarEnvio("ready_to_ship", "ready_to_print", false)).toBe("preparando");
    expect(clasificarEnvio("ready_to_ship", "invoice_pending", false)).toBe("preparando");
    expect(clasificarEnvio("ready_to_ship", null, false)).toBe("preparando");
  });

  it("ready_to_ship con guía impresa o en espera de recogida es «Listo para despachar»", () => {
    expect(clasificarEnvio("ready_to_ship", "printed", false)).toBe("listo");
    expect(clasificarEnvio("ready_to_ship", "ready_for_pickup", false)).toBe("listo");
  });

  it("ya recogido o shipped es «En camino»; con demora o no entregado es «Novedad»", () => {
    expect(clasificarEnvio("ready_to_ship", "picked_up", false)).toBe("en_camino");
    expect(clasificarEnvio("shipped", "in_transit", false)).toBe("en_camino");
    expect(clasificarEnvio("shipped", "delayed", false)).toBe("novedad");
    expect(clasificarEnvio("not_delivered", null, false)).toBe("novedad");
  });

  it("delivered solo cuenta si fue hoy; cancelado o desconocido no se dibuja", () => {
    expect(clasificarEnvio("delivered", null, true)).toBe("entregado");
    expect(clasificarEnvio("delivered", null, false)).toBeNull();
    expect(clasificarEnvio("cancelled", null, true)).toBeNull();
    expect(clasificarEnvio(null, null, false)).toBeNull();
    expect(clasificarEnvio("algo_nuevo", null, false)).toBeNull();
  });
});

describe("Falabella", () => {
  it("clasifica los estados de GetOrders; failed, canceled y desconocidos no se dibujan", () => {
    expect(clasificarFalabella("pending", false)).toBe("preparando");
    expect(clasificarFalabella("ready_to_ship", false)).toBe("listo");
    expect(clasificarFalabella("shipped", false)).toBe("en_camino");
    expect(clasificarFalabella("returned", false)).toBe("novedad");
    expect(clasificarFalabella("delivered", true)).toBe("entregado");
    expect(clasificarFalabella("delivered", false)).toBeNull();
    for (const estado of ["failed", "canceled", "desconocido", "algo_nuevo"]) expect(clasificarFalabella(estado, true)).toBeNull();
  });

  it("cada cambio de estado relevante es un movimiento; pending no", () => {
    expect(movimientoFalabella("ready_to_ship")).toBe("listo");
    expect(movimientoFalabella("shipped")).toBe("en_camino");
    expect(movimientoFalabella("delivered")).toBe("entregado");
    expect(movimientoFalabella("returned")).toBe("novedad");
    expect(movimientoFalabella("pending")).toBeNull();
  });
});

describe("burbujasQueSubieron", () => {
  const nodo = (id: string, cambios: Partial<NodoCuenta["conteos"]> = {}): NodoCuenta => ({
    id,
    nombre: id,
    marketplace: "ml",
    movimientos: 0,
    conteos: { ...conteosVacios(), ...cambios },
  });

  it("la primera carga no dispara partículas", () => {
    expect(burbujasQueSubieron(null, [nodo("a", { ventas: 3 })])).toEqual([]);
  });

  it("solo las burbujas que subieron, en cuentas que ya estaban", () => {
    const antes = [nodo("a", { ventas: 1, en_camino: 4 })];
    const ahora = [nodo("a", { ventas: 2, en_camino: 3, entregado: 1 }), nodo("b", { ventas: 5 })];
    expect(burbujasQueSubieron(antes, ahora)).toEqual([
      { cuentaId: "a", estado: "ventas" },
      { cuentaId: "a", estado: "entregado" },
    ]);
  });
});

describe("geometría", () => {
  it("una cuenta: núcleo a la izquierda y cuenta a la derecha; hasta 4 sin repetirse", () => {
    const una = disposicion(1);
    expect(una.nucleo.x).toBeLessThan(una.nodos[0].x);
    const cuatro = disposicion(4).nodos;
    expect(new Set(cuatro.map((p) => `${Math.round(p.x)}-${Math.round(p.y)}`)).size).toBe(4);
  });

  it("las seis burbujas quedan alrededor del nodo, del lado contrario al núcleo", () => {
    const { nucleo, nodos } = disposicion(1);
    const burbujas = posicionesBurbujas(nodos[0], nucleo);
    expect(burbujas).toHaveLength(6);
    for (const b of burbujas) expect(Math.hypot(b.x - nodos[0].x, b.y - nodos[0].y)).toBeCloseTo(RADIO_ORBITA, 5);
    // Cuenta a la derecha del núcleo: el abanico mira a la derecha.
    expect(burbujas.reduce((s, b) => s + b.x, 0) / 6).toBeGreaterThan(nodos[0].x);
  });
});
