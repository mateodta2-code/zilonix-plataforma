import { describe, expect, it, vi } from "vitest";

// Reglas puras: sin base de datos (el módulo la importa al cargar).
vi.mock("@/db/empresa-context", () => ({ dbComoEmpresa: vi.fn() }));
vi.mock("@/lib/permisos", () => ({ requierePermiso: vi.fn() }));
vi.mock("@/app/panel/en-vivo/actions", () => ({ leerConstelacionAction: vi.fn() }));

import {
  burbujasQueSubieron,
  clasificarEnvio,
  clasificarFalabella,
  conteosVacios,
  MAX_TIENDAS_CONSTELACION,
  movimientoFalabella,
  repartirTiendas,
  type Marketplace,
  type NodoCuenta,
} from "./constelacion-reglas";
import { disposicion, geometriaConstelacion, ORBITA_LIBRE, posicionesBurbujas, RADIO_FLOTANTE, RADIO_ORBITA, trayectoParticula } from "@/components/en-vivo/Constelacion";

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
    vendido: 0,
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

// Más de 4 tiendas (2-dic-2026): 4 grandes y el resto flotando.
function tienda(id: string, marketplace: Marketplace, ventas = 0, movimientos = 0): NodoCuenta {
  return { id, nombre: `Tienda ${id}`, marketplace, movimientos, conteos: { ...conteosVacios(), ventas }, vendido: ventas * 50000 };
}
function tiendas(n: number): NodoCuenta[] {
  return Array.from({ length: n }, (_, i) => tienda(`t${String(i).padStart(2, "0")}`, i % 4 === 3 ? "falabella" : "ml", n - i, n - i));
}
const distancia = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("tiendas flotantes", () => {
  it("las 4 primeras van grandes y el resto flota; con 4 o menos no flota ninguna", () => {
    expect(repartirTiendas(tiendas(4), null).flotantes).toHaveLength(0);
    const r = repartirTiendas(tiendas(7), null);
    expect(r.grandes.map((c) => c.id)).toEqual(["t00", "t01", "t02", "t03"]);
    expect(r.flotantes.map((c) => c.id)).toEqual(["t04", "t05", "t06"]);
    expect(r.elegida).toBeNull();
  });

  it("al tocar una flotante cambia de lugar con la 4.ª grande; las demás no se mueven", () => {
    const r = repartirTiendas(tiendas(7), "t05");
    expect(r.grandes.map((c) => c.id)).toEqual(["t00", "t01", "t02", "t05"]);
    expect(r.flotantes.map((c) => c.id)).toEqual(["t04", "t03", "t06"]);
    expect(r.elegida).toBe("t05");
  });

  it("si la elegida ya no está (o ya es grande), queda el orden normal", () => {
    expect(repartirTiendas(tiendas(7), "no-existe").elegida).toBeNull();
    expect(repartirTiendas(tiendas(7), "t01").grandes.map((c) => c.id)).toEqual(["t00", "t01", "t02", "t03"]);
  });

  it.each([5, 15, 20, MAX_TIENDAS_CONSTELACION])("con %i tiendas caben todas y nada se monta", (n) => {
    const geo = geometriaConstelacion(tiendas(n));
    expect(geo.nodos).toHaveLength(4);
    expect(geo.flotantes).toHaveLength(n - 4);
    const r = RADIO_FLOTANTE;
    for (let i = 0; i < geo.flotantes.length; i++)
      for (let j = i + 1; j < geo.flotantes.length; j++) expect(distancia(geo.flotantes[i].centro, geo.flotantes[j].centro)).toBeGreaterThan(r * 2 + 4);
    for (const { centro } of geo.flotantes) {
      for (const n of geo.nodos) {
        // Fuera de la órbita de cada grande, con aire: no se confunde con una burbuja.
        expect(distancia(centro, n.centro)).toBeGreaterThan(ORBITA_LIBRE + r);
        for (const b of n.burbujas) expect(distancia(centro, b)).toBeGreaterThan(17 + r + 25);
      }
      // Fuera de ZIX y dentro del lienzo de 1000×660.
      expect(Math.abs(centro.x - geo.nucleo.x) > 95 || centro.y < geo.nucleo.y - 125 || centro.y > geo.nucleo.y + 108).toBe(true);
      expect(centro.x).toBeGreaterThan(r);
      expect(centro.x).toBeLessThan(1000 - r);
      expect(centro.y).toBeGreaterThan(r);
      expect(centro.y).toBeLessThan(660 - r);
    }
  });

  it("rodean el dibujo: hay flotantes a la izquierda, a la derecha, arriba y abajo", () => {
    const { flotantes, nucleo } = geometriaConstelacion(tiendas(12));
    expect(flotantes.some((f) => f.centro.x < nucleo.x - 150)).toBe(true);
    expect(flotantes.some((f) => f.centro.x > nucleo.x + 150)).toBe(true);
    expect(flotantes.some((f) => f.centro.y < nucleo.y - 100)).toBe(true);
    expect(flotantes.some((f) => f.centro.y > nucleo.y + 100)).toBe(true);
  });

  it("la venta de una flotante sale de ZIX hacia ella; lo demás no lanza partícula", () => {
    const geo = geometriaConstelacion(tiendas(8));
    const f = geo.flotantes.find((x) => x.cuenta.id === "t06")!;
    const venta = trayectoParticula(geo, "t06", "ventas")!;
    expect(venta.hasta).toEqual(f.centro);
    expect(venta.desde.x).toBeCloseTo(geo.nucleo.x, 5);
    expect(trayectoParticula(geo, "t06", "en_camino")).toBeNull();
    // Grande: igual que siempre, a su burbuja.
    expect(trayectoParticula(geo, "t00", "en_camino")!.hasta).toEqual(geo.nodos[0].burbujas[3]);
  });
});
